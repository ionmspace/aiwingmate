import {
  apiGet,
  apiMcp,
  apiPost,
  clearAuthSession,
  getAuthToken,
  setActiveUserId,
  setAuthSession,
} from './api.js';
import { renderAuthScreen } from './components/auth.js';
import { drawBowlingCanvas } from './components/bowling.js';
import { renderConnections } from './components/connections.js';
import { renderDiscover } from './components/discover.js';
import { renderHome } from './components/home.js';
import { PROFILE_REVIEW_FIELDS, renderDraftPoint, renderMyAi } from './components/my_ai.js';
import { renderHeader } from './components/navbar.js';
import { readProfileForm, renderProfile, renderProfileSetup } from './components/profile.js';
import { bindKayak } from './components/kayak.js';
import { bindTypingRace } from './components/typing_race.js';
import { renderVirtualWorld } from './components/world_map.js';
import { getPartnerUserId, showToast, state } from './state.js';

let bowlingAnimFrame = null;
let pollTimer = null;
let quayWalk = null;
let lakeside = null;
let gameRequestPending = null;
let wingmateRequestPending = false;
const QUICK_GAME_SELECTOR = '.typing-race, .kayak-game';

const observeServerClock = (seconds) => typeof seconds === 'number'
  ? { serverTime: seconds * 1000, observedAt: performance.now() }
  : null;

async function refreshBootstrap(silent = false) {
  const quickGameVisit = document.querySelector(QUICK_GAME_SELECTOR) ? state.bootstrap?.world_session : null;
  const visit = state.bootstrap?.world_session;
  try {
    const next = await apiGet('/api/bootstrap');
    const previous = state.bootstrap;
    if (silent && (wingmateRequestPending || visit?.date_wingmate !== previous?.world_session?.date_wingmate)) return;
    if (quickGameVisit && (gameRequestPending || quickGameVisit !== previous.world_session)) return;
    next.gameClock = observeServerClock(next.server_time);
    state.bootstrap = next;
    if (
      silent && (quayWalk || lakeside || quickGameVisit || document.querySelector('.workshop'))
      && previous?.authenticated === next.authenticated
      && previous.active_user_id === next.active_user_id
      && JSON.stringify(previous.world_session) === JSON.stringify(next.world_session)
    ) return;
    render();
  } catch (err) {
    if (!silent) showToast(err.message);
  }
}

function navigate(route) {
  if (route !== 'my-ai') state.profileImportFromProfile = false;
  state.route = route;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function triggerWorldTransition() {
  const overlay = document.getElementById('world-transition');
  if (overlay) {
    overlay.classList.add('visible');
    setTimeout(() => {
      state.route = 'world';
      render();
      overlay.classList.remove('visible');
    }, 650);
  } else {
    navigate('world');
  }
}

function render() {
  const root = document.getElementById('app');
  if (!root || !state.bootstrap) return;
  const boot = state.bootstrap;

  if (!boot.authenticated) {
    quayWalk?.dispose();
    quayWalk = null;
    lakeside?.dispose();
    lakeside = null;
    root.innerHTML = renderAuthScreen(boot);
    bindAuthEvents();
    return;
  }

  let bodyHtml = '';
  if (state.route === 'my-ai') bodyHtml = renderMyAi(boot);
  else if (state.route === 'discover') bodyHtml = renderDiscover(boot);
  else if (state.route === 'world') bodyHtml = renderVirtualWorld(boot);
  else if (state.route === 'connections') bodyHtml = renderConnections(boot);
  else if (state.route === 'profile') bodyHtml = renderProfile(boot);
  else if (state.route === 'profile-setup') {
    if (state.profileSetup?.userId !== boot.active_user_id) {
      state.profileSetup = {
        userId: boot.active_user_id, step: 0, answers: {},
        live: Boolean(boot.ai_configured), messages: [], draft: {}, warnings: [],
        pending: false, error: '', input: '', review: false,
      };
    }
    bodyHtml = renderProfileSetup(boot, state.profileSetup);
  }
  else bodyHtml = renderHome(boot);

  const existingWalk = root.querySelector('#quay-walk');
  const existingLakeside = root.querySelector('#hth-visual');
  const existingWorkshop = root.querySelector('.workshop');
  const existingRace = root.querySelector('.typing-race');
  const existingKayak = root.querySelector('.kayak-game');
  const existingWingmate = root.querySelector('.date-wingmate');
  if (existingWingmate?.contains(document.activeElement) && document.activeElement.matches('textarea')) {
    document.activeElement.dataset.wasFocused = 'true';
  }
  const wasPaddling = existingKayak?.contains(document.activeElement);
  const typingInput = existingRace?.querySelector('input');
  const typingDraft = typingInput ? {
    race: { visit: existingRace.dataset.visit, player: existingRace.dataset.player, round: existingRace.dataset.round },
    text: typingInput.value, focused: document.activeElement === typingInput,
    start: typingInput.selectionStart, end: typingInput.selectionEnd,
  } : null;
  const previousSocial = root.querySelector('.social-page');
  const heartDrafts = ['hth-reply-input', 'hth-contact-input']
    .map((id) => [id, root.querySelector('#' + id)?.value]);
  const questionsOpen = root.querySelector('.hth-more')?.open;
  root.innerHTML = `
    ${renderHeader(boot, state.route === 'profile-setup' ? 'profile' : state.route)}
    <main class="main-container">${bodyHtml}</main>
    <footer class="footer-note">
      Wingmate Hackathon MVP · Inspired by cooperative play research (Depping &amp; Mandryk 2017; Robinson et al. 2020; Fraley &amp; Aron 2004; Aron et al. 2000). Not clinically validated; never claims AI predicts romantic love.
    </footer>
  `;

  syncQuayWalk(root, boot, existingWalk);
  const heartStage = root.querySelector('#hth-visual');
  if (heartStage && existingLakeside && heartStage.dataset.visit === existingLakeside.dataset.visit
      && heartStage.dataset.person === existingLakeside.dataset.person) {
    for (const [id, draft] of heartDrafts) {
      const input = root.querySelector('#' + id);
      if (input && draft !== undefined) input.value = draft;
    }
    root.querySelector('.hth-more').open = questionsOpen;
  }
  syncLakeside(heartStage, existingLakeside);
  bindDateWingmate(root.querySelector('.date-wingmate'), existingWingmate);
  restoreWorkshopDraft(root.querySelector('.workshop'), existingWorkshop);
  restoreSocialDraft(root.querySelector('.social-page'), previousSocial);
  const typingRace = root.querySelector('.typing-race');
  if (typingRace) {
    bindTypingRace(typingRace, typingDraft, (action, fields) =>
      sendSharedGameAction(typingRace, 'typing', action, { round: Number(typingRace.dataset.round), ...fields }));
  }
  const kayak = root.querySelector('.kayak-game');
  if (kayak) {
    bindKayak(kayak, existingKayak, wasPaddling, boot.gameClock,
      (action, fields) => sendSharedGameAction(kayak, 'kayak', action, fields));
    if (kayak.dataset.visit !== existingKayak?.dataset.visit) {
      requestAnimationFrame(() => {
        if (kayak.isConnected) (root.querySelector('.date-wingmate') || kayak).scrollIntoView({ block: 'start' });
      });
    }
  }
  bindEvents();
  syncBowlingCanvas();
}

async function sendSharedGameAction(panel, gameId, action, fields) {
  const { visit, player } = panel.dataset;
  const request = Symbol();
  gameRequestPending = request;
  try {
    const response = await apiPost('/api/world/minigame', { session_id: visit, game_id: gameId, action, ...fields });
    if (!panel.isConnected || state.bootstrap.active_user_id !== player) return;
    state.bootstrap.world_session = response.world_session;
    state.bootstrap.gameClock = observeServerClock(response.server_time);
    render();
  } finally {
    if (gameRequestPending === request) gameRequestPending = null;
  }
}

function bindDateWingmate(panel, previous) {
  if (!panel) return;
  const { viewer, visit, round } = panel.dataset;
  const form = panel.querySelector('form');
  const input = form?.querySelector('textarea');
  const priorInput = previous?.querySelector('textarea');
  if (input && priorInput && previous.dataset.viewer === viewer && previous.dataset.visit === visit
      && previous.dataset.round === round && priorInput.value !== priorInput.defaultValue) {
    input.value = priorInput.value;
    if (priorInput.dataset.wasFocused === 'true') {
      input.focus({ preventScroll: true });
      input.setSelectionRange(priorInput.selectionStart, priorInput.selectionEnd);
    }
  }
  const share = panel.querySelector('[data-date-wingmate-action="share"]');

  async function send(action, button) {
    if (wingmateRequestPending) return;
    wingmateRequestPending = true;
    button.disabled = true;
    const text = action === 'share' ? input.defaultValue : input?.value;
    try {
      const { date_wingmate: updated } = await apiPost('/api/world/wingmate', {
        session_id: visit, round_id: round, action, text,
      });
      const current = state.bootstrap.world_session;
      if (state.bootstrap.active_user_id !== viewer || current?.session_id !== visit
          || current.date_wingmate?.round_id !== round || !updated) return;
      if (action === 'reply' && input.value === text) input.value = input.defaultValue = updated.reply;
      state.bootstrap.world_session = { ...current, date_wingmate: updated };
      render();
    } catch (err) {
      showToast(err.message);
    } finally {
      button.disabled = false;
      wingmateRequestPending = false;
    }
  }

  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    send('reply', form.querySelector('button[type="submit"]'));
  });
  panel.querySelectorAll('[data-date-wingmate-action]').forEach((button) => {
    button.addEventListener('click', () => send(button.dataset.dateWingmateAction, button));
  });
  if (share) {
    const syncShare = () => { share.disabled = input.value !== input.defaultValue; };
    input.addEventListener('input', syncShare);
    syncShare();
  }
}

function restoreSocialDraft(current, previous) {
  if (!current || !previous
      || current.dataset.viewer !== previous.dataset.viewer
      || current.dataset.visit !== previous.dataset.visit) return;
  for (const detail of previous.querySelectorAll('details[id][open]')) {
    const replacement = current.querySelector('#' + detail.id);
    if (replacement) replacement.open = true;
  }
  const previousContact = previous.querySelector('#contact-card-input');
  const contact = current.querySelector('#contact-card-input');
  if (contact && previousContact && previousContact.value !== previousContact.defaultValue) {
    contact.value = previousContact.value;
  }
}

function restoreWorkshopDraft(current, previous) {
  if (!current || !previous) return;
  const keys = ['workshopVersion', 'visit', 'actor'];
  if (keys.some((key) => current.dataset[key] !== previous.dataset[key])) return;
  const oldForm = previous.querySelector('form');
  const newForm = current.querySelector('form');
  if (!oldForm || oldForm.id !== newForm?.id) return;
  const draft = new FormData(oldForm);
  for (const input of newForm.querySelectorAll('input[name]')) {
    if (input.type === 'radio') input.checked = draft.get(input.name) === input.value;
    else input.value = draft.get(input.name) || '';
  }
}

function syncLakeside(stage, existing) {
  if (stage && existing && stage.dataset.visit === existing.dataset.visit && lakeside) {
    existing.dataset.person = stage.dataset.person;
    stage.replaceWith(existing);
    return;
  }
  lakeside?.dispose();
  lakeside = null;
  if (!stage) return;
  import('./components/lakeside_scene.js').then(({ mountLakeside }) => {
    if (stage.isConnected) lakeside = mountLakeside(stage);
  }).catch(() => {
    // The illustrated lakeside backdrop remains available when WebGL cannot render.
  });
}

function syncQuayWalk(root, boot, existing) {
  const stage = root.querySelector('#quay-walk');
  if (stage && existing && stage.dataset.visit === existing.dataset.visit
      && stage.dataset.person === existing.dataset.person && quayWalk) {
    stage.replaceWith(existing);
    return;
  }
  quayWalk?.dispose();
  quayWalk = null;
  if (!stage) return;
  import('./components/quay_walk.js').then(({ mountQuayWalk }) => {
    if (!stage.isConnected) return;
    const session = boot.world_session;
    quayWalk = mountQuayWalk(stage, boot, sendGameInvite, (position) =>
      apiPost('/api/world/presence', { session_id: session.session_id, ...position })
    );
  }).catch(() => {
    if (!stage.isConnected) return;
    stage.querySelector('[role="status"]').textContent =
      'The 3D walk is unavailable in this browser. Choose Illustrated map to explore.';
  });
}

async function sendGameInvite(locationId) {
  const sid = state.bootstrap?.world_session?.session_id;
  if (!sid) return;
  try {
    const res = await apiPost('/api/world/invite', {
      session_id: sid,
      action: 'send',
      location_id: locationId,
    });
    state.bootstrap.world_session = res.world_session;
    render();
    const invite = res.world_session.extra_state?.pending_invite;
    showToast(`Invite sent for ${invite?.location_name || locationId}.`);
  } catch (err) {
    showToast(err.message);
  }
}

function syncBowlingCanvas() {
  const canvas = document.getElementById('bowling-canvas');
  const b = state.bootstrap?.world_session?.bowling_state;
  if (!canvas || !b) return;
  if (b.phase !== 'rolling') {
    if (bowlingAnimFrame) {
      cancelAnimationFrame(bowlingAnimFrame);
      bowlingAnimFrame = null;
    }
    drawBowlingCanvas(canvas, b, null);
    return;
  }
  if (bowlingAnimFrame) return; // animation already running

  const start = performance.now();
  const durationMs = 2400;
  const step = (now) => {
    const progress = Math.min(1, (now - start) / durationMs);
    const liveB = state.bootstrap?.world_session?.bowling_state;
    const liveCanvas = document.getElementById('bowling-canvas');
    if (!liveB || !liveCanvas || liveB.phase !== 'rolling') {
      bowlingAnimFrame = null;
      return;
    }
    drawBowlingCanvas(liveCanvas, liveB, progress);
    if (progress < 1) {
      bowlingAnimFrame = requestAnimationFrame(step);
    } else {
      bowlingAnimFrame = null;
      apiPost('/api/world/bowling', {
        session_id: state.bootstrap.world_session.session_id,
        action: 'resolve_roll',
      })
        .then((res) => {
          state.bootstrap.world_session = res.world_session;
          render();
        })
        .catch((err) => showToast(err.message));
    }
  };
  bowlingAnimFrame = requestAnimationFrame(step);
}

function bindAuthEvents() {
  async function enterAccount(response, route = 'home') {
    setAuthSession(response.token, response.user.user_id);
    state.profileSetup = null;
    resetMyAiLocalState();
    state.swipedIds = [];
    state.activeConvId = null;
    state.activeHoomanSessionId = null;
    state.route = route;
    if (window.location.pathname === '/sign-in') history.replaceState(null, '', '/');
    await refreshBootstrap();
    window.scrollTo(0, 0);
  }

  document.querySelectorAll('[data-auth-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      state.authTab = el.dataset.authTab;
      render();
      document.querySelector('[data-auth-tab][aria-pressed="true"]')?.focus();
    });
  });

  document.querySelectorAll('[data-reg-avatar]').forEach((el) => {
    el.addEventListener('click', () => {
      const hidden = document.getElementById('reg-avatar-input');
      if (hidden) hidden.value = el.dataset.regAvatar;
      document.querySelectorAll('[data-reg-avatar]').forEach((btn) => {
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-outline');
        btn.setAttribute('aria-pressed', 'false');
      });
      el.classList.remove('btn-outline');
      el.classList.add('btn-primary');
      el.setAttribute('aria-pressed', 'true');
    });
  });

  document.querySelectorAll('[data-demo-login]').forEach((el) => {
    el.addEventListener('click', async () => {
      try {
        const res = await apiPost('/api/auth/demo-login', {
          user_id: el.dataset.demoLogin,
        });
        await enterAccount(res);
        showToast(`Signed in as ${res.user.display_name}!`);
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  document.getElementById('auth-login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email')?.value || '';
    const password = document.getElementById('login-password')?.value || '';
    const errBox = document.getElementById('auth-error-box');
    try {
      const res = await apiPost('/api/auth/login', { email, password });
      await enterAccount(res);
      showToast(`Welcome back, ${res.user.display_name}!`);
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message;
      }
    }
  });

  document.getElementById('auth-register-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const display_name = document.getElementById('reg-name')?.value || '';
    const email = document.getElementById('reg-email')?.value || '';
    const password = document.getElementById('reg-password')?.value || '';
    const avatar_emoji = document.getElementById('reg-avatar-input')?.value || '🦋';
    const age_confirmed = Boolean(document.getElementById('reg-age-18')?.checked);
    const errBox = document.getElementById('auth-error-box');
    try {
      const res = await apiPost('/api/auth/register', {
        display_name,
        email,
        password,
        avatar_emoji,
        age_confirmed,
      });
      await enterAccount(res, 'profile-setup');
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message;
      }
    }
  });

  document.getElementById('auth-social-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const response = await apiPost('/api/auth/social/complete', {
        display_name: document.getElementById('social-name').value,
        age_confirmed: document.getElementById('social-age').checked,
      });
      await enterAccount(response, 'profile-setup');
    } catch (err) {
      document.getElementById('auth-error-box').textContent = err.message;
    } finally {
      button.disabled = false;
    }
  });
}

function bindEvents() {
  document.querySelectorAll('[data-link-signin]').forEach((link) => {
    link.addEventListener('click', async () => {
      link.disabled = true;
      try {
        const { url } = await apiPost('/api/auth/social/link', { provider: link.dataset.linkSignin });
        window.location.assign(url);
      } catch (err) {
        showToast(err.message);
      } finally {
        link.disabled = false;
      }
    });
  });
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.dataset.nav));
  });

  document.querySelectorAll('[data-switch-user]').forEach((el) => {
    el.addEventListener('click', async () => {
      const targetId = el.dataset.switchUser;
      try {
        const res = await apiPost('/api/auth/demo-login', { user_id: targetId });
        setAuthSession(res.token, res.user.user_id);
      } catch {
        setActiveUserId(targetId);
      }
      state.swipedIds = [];
      state.activeConvId = null;
      state.activeHoomanSessionId = null;
      resetMyAiLocalState();
      await refreshBootstrap();
      showToast(`Switched active session to ${el.textContent.trim()}`);
    });
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    try {
      await apiPost('/api/auth/logout');
    } catch {
      // ignore if session already cleared
    }
    clearAuthSession();
    state.profileSetup = null;
    state.swipedIds = [];
    state.activeConvId = null;
    state.activeHoomanSessionId = null;
    resetMyAiLocalState();
    state.route = 'home';
    await refreshBootstrap();
    showToast('Signed out.');
  });

  document.getElementById('btn-reset-demo')?.addEventListener('click', async () => {
    await apiPost('/api/demo/reset');
    state.swipedIds = [];
    state.activeConvId = null;
    state.activeHoomanSessionId = null;
    resetMyAiLocalState();
    state.runningChats = {};
    state.matchedFilter = 'all';
    state.discoverTab = 'browse';
    state.route = 'home';
    await refreshBootstrap();
    showToast('Demo state reset to initial profiles.');
  });

  document.querySelector('[data-action="go-find-wingmate"]')?.addEventListener('click', () => {
    navigate('discover');
  });

  document.querySelectorAll('[data-action="enter-world"]').forEach((el) => {
    el.addEventListener('click', triggerWorldTransition);
  });

  // My AI handlers
  async function reviewIncomingProfileDraft(button) {
    const userId = state.bootstrap.active_user_id;
    button.disabled = true;
    try {
      const { draft } = await apiGet('/api/profile/draft');
      if (state.bootstrap.active_user_id !== userId || state.route !== 'my-ai') return;
      if (!draft) {
        state.bootstrap.profile_draft = null;
        render();
        showToast('No draft has arrived yet.');
        return;
      }
      const existing = state.bootstrap.profile || {};
      const approvedFields = {};
      for (const { key } of PROFILE_REVIEW_FIELDS) {
        approvedFields[key] = !Object.hasOwn(draft.fields, key)
          && existing.information_provenance?.[key] === 'approved'
          && Boolean(existing.sharing_permissions?.fields?.[key]);
      }
      state.myAiProvider = 'chatgpt';
      state.myAiStep = 'mcp_review';
      state.myAiDraft = {
        draftId: draft.draft_id,
        profile: { ...existing, ...draft.fields },
        warnings: draft.warnings,
        approvedFields,
      };
      render();
    } catch (err) {
      showToast(err.message);
    } finally {
      button.disabled = false;
    }
  }

  document.getElementById('btn-review-mcp-draft')?.addEventListener('click', (event) => {
    reviewIncomingProfileDraft(event.currentTarget);
  });

  document.getElementById('btn-exit-mcp-review')?.addEventListener('click', () => {
    state.myAiDraft = null;
    state.myAiStep = 'start';
    refreshBootstrap();
  });

  document.getElementById('btn-discard-mcp-draft')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const userId = state.bootstrap.active_user_id;
    button.disabled = true;
    try {
      await apiPost('/api/profile/draft/discard', { draft_id: state.myAiDraft.draftId });
      if (state.bootstrap.active_user_id !== userId) return;
      state.myAiDraft = null;
      state.myAiStep = 'start';
      await refreshBootstrap();
      showToast('Private draft discarded.');
    } catch (err) {
      showToast(err.message);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('btn-copy-chatgpt-draft-prompt')?.addEventListener('click', async () => {
    const prompt = document.getElementById('chatgpt-draft-prompt');
    try {
      await navigator.clipboard.writeText(prompt.textContent.trim());
      showToast('Draft prompt copied.');
    } catch {
      const range = document.createRange();
      range.selectNodeContents(prompt);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    }
  });

  document.getElementById('btn-bring-my-ai')?.addEventListener('click', () => {
    state.myAiStep = 'choose_ai';
    render();
  });

  document.querySelectorAll('[data-myai-step]').forEach((el) => {
    el.addEventListener('click', () => {
      state.myAiStep = el.dataset.myaiStep;
      render();
    });
  });

  document.querySelectorAll('[data-pick-ai]').forEach((el) => {
    el.addEventListener('click', () => {
      if (state.myAiProvider !== el.dataset.pickAi) state.myAiDraft = null;
      state.myAiProvider = el.dataset.pickAi;
      state.myAiStep = 'import';
      render();
      document.getElementById('btn-copy-prompt')?.focus({ preventScroll: true });
    });
  });

  document.getElementById('btn-copy-prompt')?.addEventListener('click', async () => {
    const prompt = document.getElementById('portable-prompt-box');
    const status = document.getElementById('myai-copy-status');
    const provider = (state.bootstrap.providers || []).find((p) => p.id === state.myAiProvider);
    const name = provider?.id === 'other' ? 'your assistant' : provider?.name || 'your AI';
    try {
      await navigator.clipboard.writeText(prompt.textContent);
      status.textContent = `Copied. Paste it into ${name}, then bring the reply back here.`;
    } catch {
      prompt.closest('details').open = true;
      const range = document.createRange();
      range.selectNodeContents(prompt);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      status.textContent = 'Prompt selected. Press Ctrl+C or Command+C to copy.';
    }
  });

  document.getElementById('import-reply-input')?.addEventListener('input', (e) => {
    state.myAiRawPaste = e.target.value;
  });

  document.getElementById('btn-load-sample-reply')?.addEventListener('click', () => {
    const box = document.getElementById('import-reply-input');
    const p = state.bootstrap.demo_profiles?.[state.bootstrap.active_user_id] || state.bootstrap.profile;
    if (box && p) {
      const sample =
        `Interests:\n- ${(p.interests || ['astronomy', 'nature walks', 'indie films']).join('\n- ')}\n\n` +
        `Values:\n- ${(p.personal_values || ['empathy', 'curiosity', 'kindness']).join('\n- ')}\n\n` +
        `Activities I enjoy:\n- ${(p.preferred_shared_activities || ['cooperative games', 'coffee walks']).join('\n- ')}\n\n` +
        `Looking for: ${p.relationship_intentions || 'A genuine, low-pressure connection.'}\n\n` +
        `Deal-breakers: (left blank)`;
      box.value = sample;
      state.myAiRawPaste = sample;
      box.focus();
    }
  });

  document.getElementById('myai-paste-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = document.getElementById('btn-parse-reply');
    const error = document.getElementById('myai-paste-error');
    const rawText = document.getElementById('import-reply-input').value.trim();
    const userId = state.bootstrap.active_user_id;
    const provider = state.myAiProvider;
    if (!rawText || button.disabled) return;
    state.myAiRawPaste = rawText;
    const ageOk = Boolean(document.getElementById('myai-age-18')?.checked ?? true);
    button.disabled = true;
    button.textContent = 'Preparing your draft…';
    error.hidden = true;
    try {
      const res = await apiPost('/api/profile/parse', {
        raw_text: rawText,
        age_eligibility_confirmed: ageOk,
      });
      if (state.bootstrap.active_user_id !== userId || state.route !== 'my-ai'
          || state.myAiStep !== 'import' || state.myAiProvider !== provider || !button.isConnected) return;
      const existing = state.bootstrap.profile || {};
      const approvedFields = {};
      for (const { key } of PROFILE_REVIEW_FIELDS) {
        if (res.profile[key]?.length || !existing[key]?.length) continue;
        res.profile[key] = existing[key];
        approvedFields[key] = existing.information_provenance?.[key] === 'approved'
          && Boolean(existing.sharing_permissions?.fields?.[key]);
      }
      state.myAiDraft = {
        profile: res.profile,
        warnings: res.warnings || [],
        approvedFields,
        isFreshImport: true,
      };
      render();
      const review = document.getElementById('draft-chat-review');
      review?.focus();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = 'Review my draft';
    }
  });

  const draftForm = document.getElementById('friendly-profile-form');
  const readDraftField = (field) => {
    const card = draftForm.querySelector(`[data-field-card="${field.key}"]`);
    const values = Array.from(card.querySelectorAll('[data-myai-value]'), (input) => input.value.trim()).filter(Boolean);
    return field.type === 'list' ? values : (values[0] || '');
  };

  const syncMyAiFieldVisuals = () => {
    if (!state.myAiDraft) return;
    let filledCount = 0;
    let approvedCount = 0;
    for (const f of PROFILE_REVIEW_FIELDS) {
      const chkEl = document.querySelector(`[data-myai-approve="${f.key}"]`);
      const badgeEl = document.querySelector(`[data-field-badge="${f.key}"]`);
      const cardEl = document.querySelector(`[data-field-card="${f.key}"]`);
      const value = readDraftField(f);
      state.myAiDraft.profile[f.key] = value;
      const hasVal = value.length > 0;
      if (chkEl) {
        chkEl.disabled = !hasVal;
        if (!hasVal) {
          chkEl.checked = false;
          state.myAiDraft.approvedFields[f.key] = false;
        }
      }
      const isApproved = hasVal && Boolean(chkEl?.checked);
      if (hasVal) filledCount += 1;
      if (isApproved) approvedCount += 1;
      if (cardEl) cardEl.classList.toggle('is-approved', isApproved);
      if (badgeEl) {
        badgeEl.className = `pill-badge ${isApproved ? 'badge-sage' : hasVal ? 'badge-peach' : 'badge-lavender'}`;
        badgeEl.textContent = isApproved ? 'Approved to share' : hasVal ? 'Not shared yet' : 'Blank';
      }
    }
    const summaryEl = document.getElementById('myai-approval-summary');
    if (summaryEl) {
      summaryEl.className = `pill-badge ${approvedCount > 0 ? 'badge-sage' : 'badge-peach'}`;
      summaryEl.textContent = `${approvedCount} of ${filledCount} filled ${filledCount === 1 ? 'field' : 'fields'} approved`;
    }
  };

  draftForm?.addEventListener('input', (event) => {
    const input = event.target;
    if (!input.matches('[data-myai-value]')) return;
    const point = input.closest('[data-myai-point]');
    if (point) point.querySelector('.myai-point-text').textContent = input.value.trim();
    syncMyAiFieldVisuals();
  });

  draftForm?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-myai-add], [data-myai-edit], [data-myai-remove]');
    if (!button) return;
    const card = button.closest('[data-field-card]');
    const addButton = card.querySelector('[data-myai-add]');
    if (button === addButton) {
      const field = PROFILE_REVIEW_FIELDS.find(({ key }) => key === card.dataset.fieldCard);
      const list = card.querySelector('.myai-draft-points');
      list.insertAdjacentHTML('beforeend', renderDraftPoint(field.label));
      if (field.type === 'text') addButton.hidden = true;
      list.lastElementChild.querySelector('[data-myai-edit]').click();
      return;
    }

    const point = button.closest('[data-myai-point]');
    const editor = point.querySelector('[data-myai-value]');
    if (button.matches('[data-myai-remove]')) {
      const next = point.nextElementSibling || point.previousElementSibling;
      point.remove();
      addButton.hidden = false;
      syncMyAiFieldVisuals();
      (next?.querySelector('[data-myai-edit]') || addButton).focus();
      return;
    }

    const editing = editor.hidden;
    if (!editing && !editor.value.trim()) {
      point.querySelector('[data-myai-remove]').click();
      return;
    }
    editor.hidden = !editing;
    point.querySelector('.myai-point-text').hidden = editing;
    const label = editing ? 'Done editing point' : 'Edit point';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.firstElementChild.textContent = editing ? '✓' : '✎';
    (editing ? editor : button).focus();
  });

  draftForm?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    const point = event.target.closest('[data-myai-point]');
    if (!point || !event.target.matches('[data-myai-value]')) return;
    event.preventDefault();
    point.querySelector('[data-myai-edit]').click();
  });

  document.querySelectorAll('[data-myai-approve]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!state.myAiDraft) return;
      state.myAiDraft.approvedFields[el.dataset.myaiApprove] = el.checked;
      syncMyAiFieldVisuals();
    });
  });

  document.querySelectorAll('[data-pick-avatar]').forEach((el) => {
    el.addEventListener('click', () => {
      const hidden = document.getElementById('myai-avatar-emoji');
      if (hidden) hidden.value = el.dataset.pickAvatar;
      if (state.myAiDraft?.profile) {
        state.myAiDraft.profile.avatar_emoji = el.dataset.pickAvatar;
      }
      document.querySelectorAll('[data-pick-avatar]').forEach((btn) => {
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-outline');
      });
      el.classList.remove('btn-outline');
      el.classList.add('btn-primary');
    });
  });

  draftForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const draftId = state.myAiDraft?.draftId;
    const userId = state.bootstrap.active_user_id;
    const cur = structuredClone(state.bootstrap.profile || {});
    cur.avatar_emoji = document.getElementById('myai-avatar-emoji')?.value || '🦊';
    cur.age_eligibility_confirmed = Boolean(document.getElementById('myai-age-18')?.checked);
    cur.source_provider = draftId ? 'chatgpt_mcp_draft' : `${state.myAiProvider || 'other'}_profile_import`;

    cur.information_provenance = cur.information_provenance || {};
    cur.sharing_permissions = {
      allow_matchmaking: cur.sharing_permissions?.allow_matchmaking ?? true,
      allow_agent_conversations: cur.sharing_permissions?.allow_agent_conversations ?? true,
      allow_virtual_world: cur.sharing_permissions?.allow_virtual_world ?? true,
      fields: { ...(cur.sharing_permissions?.fields || {}) },
    };
    const savedApprovedMap = {};

    for (const field of PROFILE_REVIEW_FIELDS) {
      const chkEl = draftForm.querySelector(`[data-myai-approve="${field.key}"]`);
      cur[field.key] = readDraftField(field);
      const hasVal = cur[field.key].length > 0;
      const isApproved = hasVal && Boolean(chkEl?.checked);
      savedApprovedMap[field.key] = isApproved;
      if (isApproved) {
        cur.information_provenance[field.key] = 'approved';
        cur.sharing_permissions.fields[field.key] = true;
      } else if (hasVal) {
        cur.information_provenance[field.key] = 'explicit';
        cur.sharing_permissions.fields[field.key] = false;
      } else {
        cur.information_provenance[field.key] = 'unknown';
        cur.sharing_permissions.fields[field.key] = false;
      }
    }

    try {
      const res = await apiPost('/api/profile/import', { profile: cur, draft_id: draftId });
      if (state.bootstrap.active_user_id !== userId) return;
      if (state.profileImportFromProfile) {
        state.profileImportFromProfile = false;
        state.profileSetup = null;
        state.route = 'profile';
      }
      if (draftId) state.myAiStep = 'start';
      state.myAiDraft = draftId ? null : {
        profile: res.profile,
        warnings: res.warnings || [],
        approvedFields: savedApprovedMap,
        isFreshImport: false,
      };
      await refreshBootstrap();
      showToast(
        cur.sharing_permissions.allow_matchmaking && cur.sharing_permissions.allow_agent_conversations
          ? 'Profile saved with your sharing choices.'
          : 'Profile saved. You can turn on introductions in Profile whenever you’re ready.'
      );
    } catch (err) {
      showToast(err.message);
    }
  });

  // Direct connection handlers
  document.getElementById('btn-copy-setup-link')?.addEventListener('click', async () => {
    const endpoint =
      state.bootstrap.direct_connect_env?.mcp_endpoint || `${window.location.origin}/mcp`;
    try {
      await navigator.clipboard.writeText(endpoint);
      showToast('Setup link copied! Paste it into your AI’s connector settings.');
    } catch {
      showToast(`Setup link: ${endpoint}`);
    }
  });

  document.getElementById('btn-verify-connection')?.addEventListener('click', async (e) => {
    const provider = e.currentTarget.dataset.verifyProvider || state.myAiProvider;
    if (!provider) return;
    state.myAiVerifyStatus[provider] = {
      status: 'checking',
      message: 'Checking sign-in and connection…',
    };
    render();
    try {
      const res = await apiPost('/api/ai/verify-connection', { provider });
      if (res.connected && res.verified) {
        state.myAiVerifyStatus[provider] = {
          status: 'connected',
          message: res.message || 'Connected and verified.',
        };
        await refreshBootstrap();
        showToast(res.message || 'Connection verified!');
      } else {
        state.myAiVerifyStatus[provider] = {
          status: res.reason || 'not_signed_in',
          message: res.message || 'Connection not verified yet.',
        };
        await refreshBootstrap();
        showToast(res.message || 'Connection not verified yet.');
      }
    } catch (err) {
      state.myAiVerifyStatus[provider] = {
        status: 'error',
        message: err.message,
      };
      render();
      showToast(err.message);
    }
  });

  document.getElementById('btn-open-advanced-local')?.addEventListener('click', () => {
    state.myAiAdvancedOpen = true;
    render();
    document.getElementById('btn-toggle-advanced')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Advanced section & token masking / revocation handlers
  document.getElementById('btn-toggle-advanced')?.addEventListener('click', () => {
    state.myAiAdvancedOpen = !state.myAiAdvancedOpen;
    render();
  });

  document.getElementById('btn-copy-endpoint')?.addEventListener('click', async () => {
    const endpoint =
      state.bootstrap.direct_connect_env?.mcp_endpoint || `${window.location.origin}/mcp`;
    try {
      await navigator.clipboard.writeText(endpoint);
      showToast('Endpoint URL copied.');
    } catch {
      showToast(endpoint);
    }
  });

  document.getElementById('mcp-local-provider')?.addEventListener('change', (e) => {
    state.mcpLocalProvider = e.target.value;
  });

  document.getElementById('btn-mint-local-token')?.addEventListener('click', async () => {
    const provider =
      document.getElementById('mcp-local-provider')?.value || state.mcpLocalProvider || 'claude';
    state.mcpLocalProvider = provider;
    try {
      const res = await apiPost('/api/mcp/token', {
        provider,
        client_name: `${provider.toUpperCase()} Local MCP`,
      });
      state.mcpFreshToken = res.session;
      state.mcpRevealFreshToken = false; // Always masked by default
      await refreshBootstrap();
      showToast('Local token generated (masked by default). Use Reveal or Copy when needed.');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-toggle-fresh-token')?.addEventListener('click', () => {
    state.mcpRevealFreshToken = !state.mcpRevealFreshToken;
    render();
  });

  document.getElementById('btn-copy-fresh-token')?.addEventListener('click', async () => {
    const tok = state.mcpFreshToken?.token;
    if (!tok) return;
    try {
      await navigator.clipboard.writeText(tok);
      showToast('Token copied to clipboard.');
    } catch {
      showToast('Click Reveal to select and copy the token.');
    }
  });

  const handleRevokeClick = async (el) => {
    const tokenId = el.dataset.revokeTokenId || '';
    const prefix = el.dataset.revokeMcp || '';
    try {
      await apiPost('/api/mcp/revoke-token', tokenId ? { token_id: tokenId } : { token_prefix: prefix });
      if (
        state.mcpFreshToken &&
        ((tokenId && state.mcpFreshToken.token_id === tokenId) ||
          (prefix && state.mcpFreshToken.token?.startsWith(prefix)))
      ) {
        state.mcpFreshToken = null;
        state.mcpRevealFreshToken = false;
      }
      state.myAiVerifyStatus = {};
      await refreshBootstrap();
      showToast('Access revoked.');
    } catch (err) {
      showToast(err.message);
    }
  };

  document.querySelectorAll('[data-revoke-token-id], [data-revoke-mcp]').forEach((el) => {
    el.addEventListener('click', () => handleRevokeClick(el));
  });

  document.getElementById('btn-copy-mcp-config')?.addEventListener('click', async () => {
    const stdioPath = state.bootstrap.mcp_stdio_path || 'C:/Users/USER/wingmate/mcp_stdio.py';
    const tokenForCopy = state.mcpFreshToken?.token || 'YOUR_WINGMATE_TOKEN';
    const realConfig = JSON.stringify(
      {
        mcpServers: {
          wingmate: {
            command: 'python',
            args: [stdioPath],
            env: {
              WINGMATE_MCP_TOKEN: tokenForCopy,
            },
          },
        },
      },
      null,
      2
    );
    try {
      await navigator.clipboard.writeText(realConfig);
      showToast(
        state.mcpFreshToken
          ? 'Local stdio config copied (with your generated token).'
          : 'Local stdio config copied. Generate a token first to fill in WINGMATE_MCP_TOKEN.'
      );
    } catch {
      showToast('Select and copy the config block directly.');
    }
  });

  document.getElementById('mcp-tool-select')?.addEventListener('change', (e) => {
    const name = e.target.value;
    state.mcpSelectedTool = name;
    state.mcpToolArgs = getDefaultMcpArgs(name, state.bootstrap);
    render();
  });

  document.getElementById('mcp-tool-args')?.addEventListener('input', (e) => {
    state.mcpToolArgs = e.target.value;
  });

  document.getElementById('btn-call-mcp-tool')?.addEventListener('click', async () => {
    const name = state.mcpSelectedTool || 'find_candidates';
    let args = {};
    try {
      args = JSON.parse(state.mcpToolArgs || '{}');
    } catch {
      showToast('Tool arguments must be valid JSON.');
      return;
    }
    const token = state.mcpFreshToken?.token || getAuthToken();
    try {
      const res = await apiMcp('tools/call', { name, arguments: args }, token);
      state.mcpLastResponse = JSON.stringify(res, null, 2);
      await refreshBootstrap(true);
      render();
      showToast(res.error ? `MCP error: ${res.error.message}` : `✅ MCP tool '${name}' succeeded!`);
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-run-mcp-probe')?.addEventListener('click', async () => {
    await runMcpProbe(state.mcpLocalProvider || 'claude');
  });

  // Discover sections
  document.querySelectorAll('[data-discover-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      state.discoverTab = el.dataset.discoverTab;
      render();
      document.querySelector('.discover-tab.active')?.focus({ preventScroll: true });
    });
  });

  document.querySelectorAll('[data-open-conv]').forEach((el) => {
    el.addEventListener('click', () => {
      state.activeConvId = el.dataset.openConv;
      render();
    });
  });

  document.querySelectorAll('[data-open-hooman]').forEach((el) => {
    el.addEventListener('click', () => {
      state.activeHoomanSessionId = el.dataset.openHooman;
      render();
    });
  });

  document.querySelectorAll('[data-jump-hooman]').forEach((el) => {
    el.addEventListener('click', () => {
      state.activeHoomanSessionId = el.dataset.jumpHooman;
      state.discoverTab = 'hooman_chats';
      render();
    });
  });

  document.querySelectorAll('[data-matched-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      state.matchedFilter = el.dataset.matchedFilter;
      render();
    });
  });

  document.querySelectorAll('[data-enter-session]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = el.dataset.enterSession;
      try {
        await apiPost('/api/world/navigate', { session_id: sid, location: 'quay' });
        await refreshBootstrap(true);
        triggerWorldTransition();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  document.querySelectorAll('[data-hooman-request-msg]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = el.dataset.hoomanRequestMsg;
      try {
        await apiPost('/api/world/consent', {
          session_id: sid,
          choice: 'request_messaging',
        });
        await refreshBootstrap();
        showToast('Messaging consent saved! Unlocks once both humans consent.');
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  const sendHoomanMsg = async () => {
    const btn = document.getElementById('btn-send-hooman-msg');
    const input = document.getElementById('hooman-msg-input');
    const sid = btn?.dataset.sessionId;
    const text = input?.value || '';
    if (!sid || !text.trim()) return;
    try {
      await apiPost('/api/world/consent', {
        session_id: sid,
        choice: 'send_private_message',
        message_text: text,
      });
      if (input) input.value = '';
      await refreshBootstrap();
      const feed = document.getElementById('hooman-chat-feed');
      if (feed) feed.scrollTop = feed.scrollHeight;
    } catch (err) {
      showToast(err.message);
    }
  };

  document.getElementById('btn-send-hooman-msg')?.addEventListener('click', sendHoomanMsg);
  document.getElementById('hooman-msg-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendHoomanMsg();
    }
  });

  document.getElementById('btn-reset-deck')?.addEventListener('click', () => {
    state.swipedIds = [];
    render();
  });

  document.getElementById('btn-swipe-left')?.addEventListener('click', (e) => {
    handleSwipe(e.currentTarget.dataset.candidateId, 'left');
  });

  document.getElementById('btn-swipe-right')?.addEventListener('click', (e) => {
    handleSwipe(e.currentTarget.dataset.candidateId, 'right');
  });

  bindSwipeCardGesture();

  document.getElementById('ai-focus-input')?.addEventListener('input', (e) => {
    state.matchmakingFocus = e.target.value;
  });

  document.getElementById('ai-nudge-input')?.addEventListener('input', (e) => {
    state.matchmakingNudge = e.target.value;
  });

  document.querySelectorAll('[data-focus-preset]').forEach((el) => {
    el.addEventListener('click', () => {
      state.matchmakingFocus = el.dataset.focusPreset;
      const input = document.getElementById('ai-focus-input');
      if (input) input.value = state.matchmakingFocus;
    });
  });

  document.getElementById('btn-step-turn')?.addEventListener('click', async () => {
    await stepSingleAiTurn();
  });

  document.getElementById('btn-finish-now')?.addEventListener('click', async () => {
    const convs = state.bootstrap?.conversations || [];
    const activeConv = convs.find((c) => c.conv_id === state.activeConvId) || convs[0];
    const convId = activeConv?.conv_id;
    if (!convId) return;
    try {
      const res = await apiPost('/api/matchmaking/finish', { conv_id: convId });
      state.matchmakingFallbackReason = res.fallback_reason || '';
      await refreshBootstrap();
      showToast('Introduction recommendation ready!');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.querySelectorAll('[data-intro-decide]').forEach((el) => {
    el.addEventListener('click', async () => {
      try {
        const res = await apiPost('/api/introduction/decide', {
          intro_id: el.dataset.introId,
          decision: el.dataset.introDecide,
        });
        await refreshBootstrap();
        if (res.introduction?.mutual_approved) {
          showToast('Mutual approval! Lantern Quay is unlocked!');
        } else {
          showToast('Introduction choice saved.');
        }
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  // Virtual World navigation
  document.querySelectorAll('[data-world-nav]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = state.bootstrap?.world_session?.session_id;
      if (!sid) return;
      try {
        const res = await apiPost('/api/world/navigate', {
          session_id: sid,
          location: el.dataset.worldNav,
        });
        state.bootstrap.world_session = res.world_session;
        render();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  document.querySelectorAll('[data-invite-send]').forEach((el) => {
    el.addEventListener('click', () => sendGameInvite(el.dataset.inviteSend));
  });

  document.querySelectorAll('[data-quay-view]').forEach((el) => {
    el.addEventListener('click', () => {
      state.quayView = el.dataset.quayView;
      render();
      document.querySelector('[data-quay-view]')?.focus();
    });
  });

  document.querySelectorAll('[data-invite-action]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = state.bootstrap?.world_session?.session_id;
      if (!sid) return;
      const action = el.dataset.inviteAction;
      try {
        const res = await apiPost('/api/world/invite', {
          session_id: sid,
          action,
          location_id: el.dataset.locId || '',
        });
        state.bootstrap.world_session = res.world_session;
        render();
        if (action === 'accept' || action === 'demo_join') {
          showToast('🎉 Both joined the game together!');
        } else if (action === 'decline') {
          showToast('Invite declined—pick another spot on Lantern Quay!');
        } else {
          showToast('Invite cancelled.');
        }
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  document.querySelectorAll('[data-mg-action]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = state.bootstrap?.world_session?.session_id;
      if (!sid) return;
      const gameId = el.dataset.mgGame;
      const action = el.dataset.mgAction;
      const val = el.dataset.mgValue || '';
      const payload = {
        session_id: sid,
        game_id: gameId,
        action,
      };
      if (el.dataset.actor) payload.actor_user_id = el.dataset.actor;
      if (gameId === 'stargazer' && val) payload.star = val;
      if (gameId === 'puzzle' && val) payload.answer = val;

      try {
        const res = await apiPost('/api/world/minigame', payload);
        state.bootstrap.world_session = res.world_session;
        render();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  const workshop = document.querySelector('.workshop');
  if (workshop) {
    const designForm = workshop.querySelector('#workshop-design');
    const behaviorForm = workshop.querySelector('#workshop-behavior');
    const updatePreview = () => {
      if (!designForm) return;
      const fields = new FormData(designForm);
      workshop.querySelector('#workshop-preview-name').textContent = fields.get('name').trim() || 'Your mini app';
      workshop.querySelector('.workshop-phone').dataset.workshopTheme = fields.get('theme');
    };
    updatePreview();
    designForm?.addEventListener('input', updatePreview);

    const submitWorkshop = async (action, button, fields = {}) => {
      const { visit, actor, workshopVersion } = workshop.dataset;
      button.disabled = true;
      try {
        const res = await apiPost('/api/world/minigame', {
          session_id: visit, game_id: 'workshop', action, version: Number(workshopVersion), ...fields,
        });
        if (state.bootstrap.active_user_id !== actor || state.bootstrap.world_session?.session_id !== visit) return;
        state.bootstrap.world_session = res.world_session;
        render();
        document.querySelector(`[data-workshop-action="${action}"]:enabled`)?.focus({ preventScroll: true });
      } catch (err) {
        showToast(err.message);
      } finally {
        button.disabled = false;
      }
    };

    for (const [form, action] of [[designForm, 'save_design'], [behaviorForm, 'save_behavior']]) {
      form?.addEventListener('submit', (event) => {
        event.preventDefault();
        submitWorkshop(action, form.querySelector('button[type="submit"]'), Object.fromEntries(new FormData(form)));
      });
    }
    workshop.querySelectorAll('[data-workshop-action]').forEach((button) => {
      button.addEventListener('click', () => submitWorkshop(button.dataset.workshopAction, button));
    });
  }

  document.getElementById('btn-springs-float')?.addEventListener('click', async (e) => {
    const sid = state.bootstrap?.world_session?.session_id;
    const wish = document.getElementById('springs-wish-input')?.value || '';
    if (!sid) return;
    try {
      const res = await apiPost('/api/world/minigame', {
        session_id: sid,
        game_id: 'springs',
        action: 'float_lantern',
        actor_user_id: e.currentTarget.dataset.actor,
        wish,
      });
      state.bootstrap.world_session = res.world_session;
      render();
      showToast('🏮 Lantern floated gently across Serenity Springs.');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-exit-world')?.addEventListener('click', () => {
    navigate('connections');
  });

  // Bowling handlers
  document.getElementById('toggle-local-coop')?.addEventListener('change', (e) => {
    state.localCoopDemo = e.target.checked;
    render();
  });

  const aimSlider = document.getElementById('bowling-aim');
  const powerSlider = document.getElementById('bowling-power');
  aimSlider?.addEventListener('input', () => {
    const b = state.bootstrap?.world_session?.bowling_state;
    if (!b) return;
    b.aim = parseFloat(aimSlider.value);
    const valEl = document.getElementById('bowling-aim-val');
    if (valEl) valEl.textContent = b.aim.toFixed(2);
    drawBowlingCanvas(document.getElementById('bowling-canvas'), b, null);
  });
  powerSlider?.addEventListener('input', () => {
    const b = state.bootstrap?.world_session?.bowling_state;
    if (!b) return;
    b.power = parseFloat(powerSlider.value);
    const valEl = document.getElementById('bowling-power-val');
    if (valEl) valEl.textContent = `${Math.round(b.power * 100)}%`;
  });

  document.getElementById('btn-bowling-throw')?.addEventListener('click', async (e) => {
    const sid = state.bootstrap.world_session.session_id;
    const b = state.bootstrap.world_session.bowling_state;
    try {
      const res = await apiPost('/api/world/bowling', {
        session_id: sid,
        action: 'throw',
        actor_user_id: e.currentTarget.dataset.actor,
        aim: b.aim,
        power: b.power,
      });
      state.bootstrap.world_session = res.world_session;
      render();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.querySelectorAll('[data-steer]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = state.bootstrap.world_session.session_id;
      try {
        const res = await apiPost('/api/world/bowling', {
          session_id: sid,
          action: 'steer',
          actor_user_id: el.dataset.actor,
          direction: el.dataset.steer,
        });
        state.bootstrap.world_session = res.world_session;
        // Keep current canvas animation going, just update energy & buttons cleanly
        const energyBadge = el.closest('.role-panel')?.querySelector('.pill-badge');
        if (energyBadge) {
          energyBadge.textContent = `Energy: ${res.world_session.bowling_state.steering_energy}%`;
        }
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  document.getElementById('btn-bowling-next')?.addEventListener('click', async () => {
    const sid = state.bootstrap.world_session.session_id;
    const res = await apiPost('/api/world/bowling', { session_id: sid, action: 'next_round' });
    state.bootstrap.world_session = res.world_session;
    render();
  });

  document.getElementById('btn-bowling-swap')?.addEventListener('click', async () => {
    const sid = state.bootstrap.world_session.session_id;
    const res = await apiPost('/api/world/bowling', { session_id: sid, action: 'swap_roles' });
    state.bootstrap.world_session = res.world_session;
    render();
  });

  ['btn-bowling-reset', 'btn-bowling-reset-2'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', async () => {
      const sid = state.bootstrap.world_session.session_id;
      const res = await apiPost('/api/world/bowling', { session_id: sid, action: 'reset_game' });
      state.bootstrap.world_session = res.world_session;
      render();
    });
  });

  // Cinema handlers
  document.querySelectorAll('[data-cinema-pick]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = state.bootstrap.world_session.session_id;
      try {
        const res = await apiPost('/api/world/cinema', {
          session_id: sid,
          action: 'lock_pick',
          actor_user_id: el.dataset.actor,
          movie_id: el.dataset.cinemaPick,
        });
        state.bootstrap.world_session = res.world_session;
        render();
        if (res.world_session.cinema_state.revealed) {
          showToast(res.world_session.cinema_state.match_result);
        } else {
          showToast('Pick locked & hidden on the server!');
        }
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  document.getElementById('btn-cinema-next')?.addEventListener('click', async () => {
    const sid = state.bootstrap.world_session.session_id;
    const res = await apiPost('/api/world/cinema', { session_id: sid, action: 'next_round' });
    state.bootstrap.world_session = res.world_session;
    render();
  });

  // Heart-to-Heart handlers
  async function submitCheckIn(action, fields = {}, input = null) {
    const sid = state.bootstrap.world_session.session_id;
    try {
      const res = await apiPost('/api/world/heart-to-heart', { session_id: sid, action, ...fields });
      if (input) input.value = '';
      state.bootstrap.world_session = res.world_session;
      render();
    } catch (err) {
      showToast(err.message);
    }
  }

  document.querySelectorAll('[data-hth-question]').forEach((el) => {
    el.addEventListener('click', () => submitCheckIn('initiate', { question: el.dataset.hthQuestion }));
  });

  document.querySelectorAll('[data-hth-suggest]').forEach((el) => {
    el.addEventListener('click', () => {
      const box = document.getElementById('hth-reply-input');
      if (box) box.value = el.dataset.hthSuggest;
    });
  });

  document.getElementById('btn-hth-send')?.addEventListener('click', () => {
    const input = document.getElementById('hth-reply-input');
    submitCheckIn('respond', { text: input.value }, input);
  });

  document.getElementById('btn-hth-postpone')?.addEventListener('click', () => {
    submitCheckIn('postpone');
  });

  document.getElementById('btn-hth-decline')?.addEventListener('click', () => {
    submitCheckIn('decline');
  });

  async function saveLakesideContact(choice, button) {
    const session = state.bootstrap.world_session;
    const note = document.getElementById('hth-contact-input').value;
    button.disabled = true;
    try {
      const response = await apiPost('/api/world/consent', {
        session_id: session.session_id, choice, contact_note: note,
      });
      state.bootstrap.world_session = response.world_session;
      render();
      if (choice === 'continue_playing') showToast('Your contacts are private.');
    } catch (err) {
      showToast(err.message);
    } finally {
      button.disabled = false;
    }
  }

  document.getElementById('hth-contact-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    saveLakesideContact('request_contact_exchange', event.submitter || event.currentTarget.querySelector('button[type="submit"]'));
  });
  document.getElementById('btn-hth-contact-private')?.addEventListener('click', (event) => {
    saveLakesideContact('continue_playing', event.currentTarget);
  });

  // Connections & safety handlers
  document.querySelectorAll('[data-jump-hooman-global]').forEach((el) => {
    el.addEventListener('click', () => {
      state.activeHoomanSessionId = el.dataset.jumpHoomanGlobal;
      state.discoverTab = 'hooman_chats';
      state.route = 'discover';
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.querySelectorAll('[data-consent-choice]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = state.bootstrap.world_session.session_id;
      const noteInput = document.getElementById('contact-card-input');
      const note = noteInput?.value || '';
      const choice = el.dataset.consentChoice;
      const wasUnlocked = Boolean(
        state.bootstrap.world_session?.connection_consent?.messaging_unlocked
      );
      try {
        el.disabled = true;
        const res = await apiPost('/api/world/consent', {
          session_id: sid,
          choice,
          contact_note: note,
        });
        state.bootstrap.world_session = res.world_session;
        if (choice === 'request_contact_exchange' && noteInput?.value === note) {
          noteInput.defaultValue = note;
        }
        const nowUnlocked = Boolean(res.world_session?.connection_consent?.messaging_unlocked);
        if (
          nowUnlocked &&
          !wasUnlocked &&
          (choice === 'request_messaging' || choice === 'request_contact_exchange')
        ) {
          state.activeHoomanSessionId = sid;
          state.discoverTab = 'hooman_chats';
          state.route = 'discover';
          await refreshBootstrap();
          showToast('🎉 Both consented! Opening Discover → Hooman Chats!');
        } else {
          await refreshBootstrap();
          showToast('Consent decision saved.');
        }
      } catch (err) {
        showToast(err.message);
      } finally {
        el.disabled = false;
      }
    });
  });

  // Hooman Call & Shy AI Wingmate Pickup handlers
  document.getElementById('btn-toggle-call-voice')?.addEventListener('click', () => {
    state.callVoiceEnabled = !state.callVoiceEnabled;
    if (!state.callVoiceEnabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    render();
  });

  document.querySelectorAll('[data-call-action]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = el.dataset.sessionId || state.bootstrap?.world_session?.session_id;
      const action = el.dataset.callAction;
      if (!sid) return;
      const payload = { session_id: sid, action };
      if (el.dataset.actor) payload.actor_user_id = el.dataset.actor;
      try {
        if (action === 'ai_pickup') {
          showToast('🤖 AI Wingmate picking up on speaker to break the ice...');
        }
        const res = await apiPost('/api/world/call', payload);
        await refreshBootstrap(true);
        const call = res.world_session?.extra_state?.hooman_call;
        if (action === 'ai_pickup' && call?.transcript?.length) {
          const latest = call.transcript[call.transcript.length - 1];
          if (latest?.is_ai) speakAiLine(latest.text);
        }
        if (action === 'end' || action === 'cancel' || action === 'decline') {
          if ('speechSynthesis' in window) window.speechSynthesis.cancel();
          showToast('Call ended.');
        }
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  const sendCallLine = async () => {
    const btn = document.getElementById('btn-call-talk');
    const input = document.getElementById('call-talk-input');
    const sid = btn?.dataset.sessionId;
    const text = input?.value || '';
    if (!sid || !text.trim()) return;
    try {
      const res = await apiPost('/api/world/call', {
        session_id: sid,
        action: 'talk',
        text,
      });
      if (input) input.value = '';
      await refreshBootstrap(true);
      const call = res.world_session?.extra_state?.hooman_call;
      const latest = call?.transcript?.[call.transcript.length - 1];
      if (latest?.is_ai) speakAiLine(latest.text);
    } catch (err) {
      showToast(err.message);
    }
  };

  document.getElementById('btn-call-talk')?.addEventListener('click', sendCallLine);
  document.getElementById('call-talk-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendCallLine();
    }
  });

  document.getElementById('btn-send-private-msg')?.addEventListener('click', async () => {
    const sid = state.bootstrap.world_session.session_id;
    const text = document.getElementById('private-msg-input')?.value || '';
    try {
      const res = await apiPost('/api/world/consent', {
        session_id: sid,
        choice: 'send_private_message',
        message_text: text,
      });
      state.bootstrap.world_session = res.world_session;
      render();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.querySelectorAll('[data-safety]').forEach((el) => {
    el.addEventListener('click', async () => {
      const partnerId = getPartnerUserId(state.bootstrap);
      await apiPost('/api/safety/report', {
        target_user_id: partnerId,
        action: el.dataset.safety,
        reason: `User triggered ${el.dataset.safety} from Connections`,
      });
      await refreshBootstrap();
      showToast(el.dataset.safety === 'block' ? 'User blocked and session closed.' : 'Safety report logged.');
    });
  });

  document.querySelector('[data-profile-import]')?.addEventListener('click', () => {
    resetMyAiLocalState();
    state.profileImportFromProfile = true;
    state.myAiStep = 'choose_ai';
    navigate('my-ai');
  });

  document.querySelector('[data-profile-draft-review]')?.addEventListener('click', (event) => {
    resetMyAiLocalState();
    state.profileImportFromProfile = true;
    navigate('my-ai');
    reviewIncomingProfileDraft(event.currentTarget);
  });

  const showNextProfileQuestion = (direction) => {
    state.profileSetup.step += direction;
    render();
    const next = document.getElementById('profile-chat-answer') || document.getElementById('profile-setup-review');
    next?.focus({ preventScroll: true });
  };
  document.getElementById('profile-chat-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const answer = document.getElementById('profile-chat-answer').value.trim();
    if (!answer) return;
    state.profileSetup.answers[event.currentTarget.dataset.field] = answer;
    showNextProfileQuestion(1);
  });
  document.querySelector('[data-profile-skip]')?.addEventListener('click', (event) => {
    delete state.profileSetup.answers[event.currentTarget.dataset.profileSkip];
    showNextProfileQuestion(1);
  });
  document.querySelector('[data-profile-back]')?.addEventListener('click', () => {
    if (state.profileSetup.live) {
      state.profileSetup.review = false;
      render();
      return;
    }
    showNextProfileQuestion(-1);
  });

  document.getElementById('profile-live-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const setup = state.profileSetup;
    const answer = document.getElementById('profile-chat-answer').value.trim();
    if (setup.pending || !answer) return;
    setup.pending = true;
    setup.error = '';
    setup.input = answer;
    const messages = [...setup.messages, { role: 'user', text: answer }];
    render();
    try {
      const result = await apiPost('/api/profile/chat', { messages });
      setup.messages = [...messages, { role: 'assistant', text: result.reply }];
      setup.draft = result.draft;
      setup.warnings = [...new Set([...setup.warnings, ...result.warnings])];
      setup.input = '';
    } catch (err) {
      setup.error = err.message;
    } finally {
      setup.pending = false;
      if (state.profileSetup === setup && state.route === 'profile-setup') {
        render();
        const input = document.getElementById('profile-chat-answer');
        if (input) input.focus();
        else document.querySelector('[data-profile-review]')?.focus();
      }
    }
  });

  document.querySelector('[data-profile-review]')?.addEventListener('click', () => {
    state.profileSetup.review = true;
    render();
    document.getElementById('profile-setup-review')?.focus();
  });

  document.querySelector('[data-profile-use-guided]')?.addEventListener('click', () => {
    const setup = state.profileSetup;
    const answer = document.getElementById('profile-chat-answer')?.value.trim() || setup.input;
    for (const [key, field] of Object.entries(setup.draft)) {
      setup.answers[key] = Array.isArray(field) ? field.join(', ') : field;
    }
    if (answer && !setup.messages.length) {
      // The opening live question is also the first guided question.
      setup.answers.preferred_shared_activities = answer;
    } else if (answer) {
      // A free-form follow-up may belong under a different profile field.
      setup.guidedNote = answer;
    }
    setup.live = false;
    render();
    document.getElementById('profile-chat-answer')?.focus();
  });

  document.getElementById('profile-editor-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) return;
    const userId = state.bootstrap.active_user_id;
    button.disabled = true;
    try {
      const { warnings } = await apiPost('/api/profile/import', { profile: readProfileForm(form, state.bootstrap) });
      if (state.bootstrap.active_user_id !== userId) return;
      state.profileSetup = null;
      state.route = 'profile';
      await refreshBootstrap();
      window.scrollTo(0, 0);
      showToast(warnings?.length ? warnings.join(' ') : 'Profile saved.');
    } catch (err) {
      showToast(err.message);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('btn-revoke-perms')?.addEventListener('click', async () => {
    await apiPost('/api/profile/revoke');
    await refreshBootstrap();
    showToast('All sharing permissions revoked.');
  });

  document.getElementById('btn-delete-profile')?.addEventListener('click', async () => {
    const isDemo = Boolean(state.bootstrap?.auth_user?.is_demo);
    await apiPost('/api/profile/delete');
    state.profileSetup = null;
    if (!isDemo) {
      clearAuthSession();
    }
    await refreshBootstrap();
    showToast(
      isDemo
        ? 'Demo profile reset cleanly.'
        : 'Account and profile data deleted.'
    );
  });
}

function bindSwipeCardGesture() {
  const card = document.getElementById('active-swipe-card');
  if (!card) return;
  const candidateId = card.dataset.candidateId;
  const nopeStamp = document.getElementById('stamp-nope');
  const yesStamp = document.getElementById('stamp-yes');

  let startX = 0;
  let deltaX = 0;
  let dragging = false;

  card.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dragging = true;
    startX = e.clientX;
    deltaX = 0;
    card.classList.add('dragging');
    card.setPointerCapture?.(e.pointerId);
  });

  card.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    deltaX = e.clientX - startX;
    const rot = Math.max(-16, Math.min(16, deltaX * 0.06));
    card.style.transform = `translateX(${deltaX}px) rotate(${rot}deg)`;
    const ratio = Math.min(1, Math.abs(deltaX) / 95);
    if (deltaX < -15 && nopeStamp) {
      nopeStamp.style.opacity = String(ratio);
      if (yesStamp) yesStamp.style.opacity = '0';
    } else if (deltaX > 15 && yesStamp) {
      yesStamp.style.opacity = String(ratio);
      if (nopeStamp) nopeStamp.style.opacity = '0';
    } else {
      if (nopeStamp) nopeStamp.style.opacity = '0';
      if (yesStamp) yesStamp.style.opacity = '0';
    }
  });

  const finishDrag = () => {
    if (!dragging) return;
    dragging = false;
    card.classList.remove('dragging');
    if (deltaX <= -90) {
      handleSwipe(candidateId, 'left');
    } else if (deltaX >= 90) {
      handleSwipe(candidateId, 'right');
    } else {
      card.style.transform = '';
      if (nopeStamp) nopeStamp.style.opacity = '0';
      if (yesStamp) yesStamp.style.opacity = '0';
    }
  };

  card.addEventListener('pointerup', finishDrag);
  card.addEventListener('pointercancel', finishDrag);
}

function handleSwipe(candidateId, direction) {
  if (!candidateId) return;
  const card = document.getElementById('active-swipe-card');
  const finishSwipe = () => {
    if (!state.swipedIds.includes(candidateId)) {
      state.swipedIds.push(candidateId);
    }
    if (direction === 'left') {
      showToast('Passed—on to the next profile!');
      render();
    } else {
      launchBackgroundAiChat(candidateId);
    }
  };

  if (card) {
    card.style.transform =
      direction === 'left' ? 'translateX(-340px) rotate(-14deg)' : 'translateX(340px) rotate(14deg)';
    card.style.opacity = '0';
    setTimeout(finishSwipe, 190);
  } else {
    finishSwipe();
  }
}

async function launchBackgroundAiChat(partnerId) {
  const boot = state.bootstrap;
  const activeId = boot.active_user_id;
  const total = state.matchmakingTurns || 6;

  state.runningChats[partnerId] = {
    convId: '',
    turnsDone: 0,
    totalTurns: total,
    speakingId: activeId,
  };
  showToast('Your Wingmate is starting the icebreaker.');
  render();

  let convId = '';
  let lastRes = null;

  try {
    for (let idx = 0; idx < total; idx++) {
      state.runningChats[partnerId] = {
        convId,
        turnsDone: idx,
        totalTurns: total,
        speakingId: idx % 2 === 0 ? activeId : partnerId,
      };
      if (state.route === 'discover' && state.discoverTab === 'ai_chats') render();

      lastRes = await apiPost('/api/matchmaking/step', {
        candidate_user_id: partnerId,
        conv_id: convId,
        max_turns: total,
        focus_topic: state.matchmakingFocus,
      });
      convId = lastRes.conversation.conv_id;
      if (!state.activeConvId) state.activeConvId = convId;

      if (lastRes.fallback_reason) {
        state.matchmakingFallbackReason = lastRes.fallback_reason;
      }

      // Sync latest bootstrap lists quietly so Chats tab stays live
      const fresh = await apiGet('/api/bootstrap');
      state.bootstrap = fresh;
      if (state.route === 'discover' && state.discoverTab === 'ai_chats') render();
      if (lastRes.completed) break;
    }
    showToast(
      lastRes?.mode && lastRes.mode !== 'simulated_fallback'
        ? 'Your icebreaker is ready to review.'
        : 'Your simulated icebreaker is ready to review.'
    );
  } catch (err) {
    showToast(err.message);
  } finally {
    delete state.runningChats[partnerId];
    await refreshBootstrap(true);
  }
}

async function stepSingleAiTurn() {
  const boot = state.bootstrap;
  const activeId = boot.active_user_id;
  const convs = boot.conversations || [];
  const existing = convs.find((c) => c.conv_id === state.activeConvId) || convs[0];
  if (!existing) return;
  const partnerId = existing.user_a_id === activeId ? existing.user_b_id : existing.user_a_id;
  const msgCount = existing.messages.filter((m) => m.speaker_user_id !== 'orchestrator').length;
  const nextSpeaker = msgCount % 2 === 0 ? existing.user_a_id : existing.user_b_id;

  state.runningChats[partnerId] = {
    convId: existing.conv_id,
    turnsDone: msgCount,
    totalTurns: state.matchmakingTurns,
    speakingId: nextSpeaker,
  };
  render();

  try {
    const res = await apiPost('/api/matchmaking/step', {
      candidate_user_id: partnerId,
      conv_id: existing.conv_id,
      max_turns: state.matchmakingTurns,
      focus_topic: state.matchmakingFocus,
      user_nudge: state.matchmakingNudge,
    });
    state.matchmakingNudge = '';
    state.matchmakingFallbackReason = res.fallback_reason || '';
    await refreshBootstrap(true);
    if (res.completed) {
      showToast('✨ Introduction recommendation ready!');
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    delete state.runningChats[partnerId];
    render();
  }
}

function speakAiLine(text) {
  if (!state.callVoiceEnabled || !text || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.02;
    u.pitch = 1.05;
    window.speechSynthesis.speak(u);
  } catch {
    // ignore speech errors on unsupported browsers
  }
}

function resetMyAiLocalState() {
  state.profileImportFromProfile = false;
  state.myAiStep = 'start';
  state.myAiProvider = null;
  state.myAiRawPaste = '';
  state.myAiDraft = null;
  state.myAiVerifyStatus = {};
  state.mcpFreshToken = null;
  state.mcpRevealFreshToken = false;
  state.mcpLastResponse = '';
}

function getDefaultMcpArgs(toolName, boot) {
  const uid = boot?.active_user_id || 'user_a';
  const cand = boot?.candidates?.[0]?.user_id || (uid === 'user_a' ? 'user_b' : 'user_a');
  const convId = boot?.conversations?.[0]?.conv_id || '';
  const introId = boot?.introductions?.[0]?.intro_id || '';
  const samples = {
    register_wingmate: { user_id: uid, provider: 'claude', client_name: 'Claude Desktop' },
    get_sharing_permissions: {},
    publish_approved_profile: { profile: boot?.profile || {} },
    update_approved_profile: { profile: boot?.profile || {} },
    find_candidates: {},
    start_agent_conversation: { candidate_user_id: cand, max_turns: 4 },
    send_agent_message: { conv_id: convId, text: 'Would your human like to try Little Café together?' },
    get_agent_messages: { conv_id: convId },
    get_introduction_recommendation: introId ? { intro_id: introId } : {},
    approve_introduction: { intro_id: introId },
    decline_introduction: { intro_id: introId, decision: 'not_now' },
    revoke_permissions: {},
    join_virtual_world: { intro_id: introId },
  };
  return JSON.stringify(samples[toolName] ?? {}, null, 2);
}

async function runMcpProbe(provider) {
  try {
    const resourceMeta = await fetch('/.well-known/oauth-protected-resource').then((r) => r.json());
    const authMeta = await fetch('/.well-known/oauth-authorization-server').then((r) => r.json());
    const unauthCheck = await fetch('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize' }),
    });
    const wwwAuth = unauthCheck.headers.get('WWW-Authenticate');

    const minted = await apiPost('/api/mcp/token', {
      provider,
      client_name: `${provider.toUpperCase()} MCP Client`,
    });
    const token = minted.session?.token || getAuthToken();
    if (minted.session) {
      state.mcpFreshToken = minted.session;
      state.mcpRevealFreshToken = false;
    }

    const initRes = await apiMcp(
      'initialize',
      {
        protocolVersion: '2024-11-05',
        clientInfo: { name: 'Wingmate-Web-Probe', version: '0.2.0' },
      },
      token
    );
    const tools = await apiMcp('tools/list', {}, token);
    const cands = await apiMcp(
      'tools/call',
      { name: 'find_candidates', arguments: {} },
      token
    );
    state.mcpLastResponse = JSON.stringify(
      {
        step1_unauth_mcp_status: unauthCheck.status,
        step1_www_authenticate: wwwAuth,
        step2_oauth_protected_resource: resourceMeta,
        step3_oauth_authorization_server: authMeta,
        step4_mcp_initialize: initRes.result,
        step5_tools_count: tools.result?.tools?.length,
        step6_find_candidates_count: cands.result?.structuredContent?.candidates?.length,
      },
      null,
      2
    );
    await refreshBootstrap();
    showToast('✅ OAuth 2.1 discovery & protected MCP handshake succeeded!');
  } catch (err) {
    showToast(`MCP probe failed: ${err.message}`);
  }
}

async function init() {
  const signIn = new URLSearchParams(location.search).get('social');
  if (location.pathname === '/' && ['connected', 'linked', 'link-failed', 'link-cancelled'].includes(signIn)) {
    if (signIn !== 'connected') state.route = 'profile';
    history.replaceState(null, '', '/');
  }
  await refreshBootstrap();
  if (signIn === 'link-failed') showToast('Couldn’t link that provider. Choose the account with your Wingmate email.');
  if (signIn === 'link-cancelled') showToast('Account linking cancelled.');
  let pollTick = 0;
  pollTimer = setInterval(() => {
    pollTick = (pollTick + 1) % 4;
    if (!state.bootstrap?.authenticated) return;
    if (state.route === 'world' && document.querySelector(QUICK_GAME_SELECTOR)) {
      if (!gameRequestPending) refreshBootstrap(true);
      return;
    }
    if (pollTick !== 0) return;
    const activeEl = document.activeElement?.tagName;
    if (activeEl === 'INPUT' || activeEl === 'TEXTAREA') return;
    if (state.route === 'world' || state.route === 'discover' || state.route === 'connections') {
      if (Object.keys(state.runningChats).length > 0) return;
      if (state.route === 'discover' && state.discoverTab === 'browse') return;
      if (state.bootstrap?.world_session?.bowling_state?.phase === 'rolling') return;
      if (state.route === 'world' && document.querySelector('.quay-spot:hover, .quay-spot:focus, .quay-activity:focus-within')) return;
      refreshBootstrap(true);
    }
  }, 1000);
}

init();
