import { apiGet, apiMcp, apiPost, setActiveUserId } from './api.js';
import { drawBowlingCanvas } from './components/bowling.js';
import { renderConnections } from './components/connections.js';
import { renderDiscover } from './components/discover.js';
import { renderHome } from './components/home.js';
import { renderMyAi } from './components/my_ai.js';
import { renderHeader } from './components/navbar.js';
import { renderProfile } from './components/profile.js';
import { renderVirtualWorld } from './components/world_map.js';
import { getPartnerUserId, showToast, state } from './state.js';

let bowlingAnimFrame = null;
let pollTimer = null;

async function refreshBootstrap(silent = false) {
  try {
    state.bootstrap = await apiGet('/api/bootstrap');
    render();
  } catch (err) {
    if (!silent) showToast(err.message);
  }
}

function navigate(route) {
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

  let bodyHtml = '';
  if (state.route === 'my-ai') bodyHtml = renderMyAi(boot);
  else if (state.route === 'discover') bodyHtml = renderDiscover(boot);
  else if (state.route === 'world') bodyHtml = renderVirtualWorld(boot);
  else if (state.route === 'connections') bodyHtml = renderConnections(boot);
  else if (state.route === 'profile') bodyHtml = renderProfile(boot);
  else bodyHtml = renderHome(boot);

  root.innerHTML = `
    ${renderHeader(boot, state.route)}
    <main class="main-container">${bodyHtml}</main>
    <footer class="footer-note">
      Wingmate Hackathon MVP · Inspired by cooperative play research (Depping &amp; Mandryk 2017; Robinson et al. 2020; Fraley &amp; Aron 2004; Aron et al. 2000). Not clinically validated; never claims AI predicts romantic love.
    </footer>
  `;

  bindEvents();
  syncBowlingCanvas();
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

function bindEvents() {
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.dataset.nav));
  });

  document.querySelectorAll('[data-switch-user]').forEach((el) => {
    el.addEventListener('click', async () => {
      setActiveUserId(el.dataset.switchUser);
      await refreshBootstrap();
      showToast(`Switched active view to ${el.textContent.trim()}`);
    });
  });

  document.getElementById('btn-reset-demo')?.addEventListener('click', async () => {
    await apiPost('/api/demo/reset');
    state.swipedIds = [];
    state.activeConvId = null;
    state.runningChats = {};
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
  document.getElementById('btn-copy-prompt')?.addEventListener('click', async () => {
    const text = state.bootstrap.portable_prompt;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Intro question copied! Paste it into ChatGPT, Gemini, or Claude.');
    } catch {
      showToast('Open "Peek at the question" to copy it directly.');
    }
  });

  document.getElementById('btn-load-sample-reply')?.addEventListener('click', () => {
    const box = document.getElementById('import-reply-input');
    const p = state.bootstrap.demo_profiles?.[state.bootstrap.active_user_id];
    if (box && p) {
      box.value =
        `Name: ${p.display_name}\n` +
        `Looking for: ${p.relationship_intentions}\n` +
        `Interests: ${(p.interests || []).join(', ')}\n` +
        `Hobbies: ${(p.hobbies || []).join(', ')}\n` +
        `Favourite activities: ${(p.preferred_shared_activities || []).join(', ')}\n` +
        `Values: ${(p.personal_values || []).join(', ')}`;
      showToast('Filled demo example—click "Turn Reply into My Profile" to test!');
    }
  });

  document.getElementById('btn-parse-reply')?.addEventListener('click', async () => {
    const rawText = document.getElementById('import-reply-input')?.value || '';
    const ageOk = Boolean(document.getElementById('myai-age-18')?.checked ?? true);
    try {
      showToast('Reading and organizing your AI reply...');
      const res = await apiPost('/api/profile/parse', {
        raw_text: rawText,
        age_eligibility_confirmed: ageOk,
      });
      await refreshBootstrap();
      const warnBox = document.getElementById('import-warnings');
      if (warnBox && res.warnings?.length) {
        warnBox.innerHTML = `<div class="pill-badge badge-peach">${res.warnings.join(' ')}</div>`;
      }
      showToast('Profile filled below! Review anything you want and click Approve.');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.querySelectorAll('[data-pick-avatar]').forEach((el) => {
    el.addEventListener('click', () => {
      const hidden = document.getElementById('myai-avatar-emoji');
      if (hidden) hidden.value = el.dataset.pickAvatar;
      document.querySelectorAll('[data-pick-avatar]').forEach((btn) => {
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-outline');
      });
      el.classList.remove('btn-outline');
      el.classList.add('btn-primary');
    });
  });

  document.getElementById('friendly-profile-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = structuredClone(state.bootstrap.profile || {});
    cur.display_name = document.getElementById('myai-display-name')?.value || '';
    cur.avatar_emoji = document.getElementById('myai-avatar-emoji')?.value || '🦊';
    cur.relationship_intentions = document.getElementById('myai-intentions')?.value || '';
    cur.age_eligibility_confirmed = Boolean(document.getElementById('myai-age-18')?.checked);

    const splitCsv = (id) =>
      (document.getElementById(id)?.value || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

    cur.interests = splitCsv('myai-interests');
    cur.hobbies = splitCsv('myai-hobbies');
    cur.preferred_shared_activities = splitCsv('myai-activities');
    cur.personal_values = splitCsv('myai-values');
    cur.user_defined_boundaries = splitCsv('myai-boundaries');
    cur.dealbreakers = splitCsv('myai-dealbreakers');

    cur.information_provenance = cur.information_provenance || {};
    cur.sharing_permissions = cur.sharing_permissions || {
      allow_matchmaking: true,
      allow_agent_conversations: true,
      allow_virtual_world: true,
      fields: {},
    };

    for (const k of [
      'display_name',
      'relationship_intentions',
      'interests',
      'hobbies',
      'preferred_shared_activities',
      'personal_values',
      'user_defined_boundaries',
      'dealbreakers',
    ]) {
      const hasVal = Array.isArray(cur[k]) ? cur[k].length > 0 : Boolean(cur[k]);
      cur.information_provenance[k] = hasVal ? 'approved' : 'unknown';
      cur.sharing_permissions.fields[k] = hasVal;
    }

    try {
      await apiPost('/api/profile/import', { profile: cur });
      await refreshBootstrap();
      showToast('Approved profile saved! Ready to let your AI chat.');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.querySelectorAll('[data-myai-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      state.myAiTab = el.dataset.myaiTab;
      render();
    });
  });

  document.querySelectorAll('[data-connect-mcp]').forEach((el) => {
    el.addEventListener('click', async () => {
      await runMcpProbe(el.dataset.connectMcp);
    });
  });

  document.getElementById('btn-run-mcp-probe')?.addEventListener('click', async () => {
    await runMcpProbe('claude');
  });

  // Discover handlers (Swipe Deck + Separate AI Chats Section)
  document.querySelectorAll('[data-discover-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      state.discoverTab = el.dataset.discoverTab;
      render();
    });
  });

  document.querySelectorAll('[data-open-conv]').forEach((el) => {
    el.addEventListener('click', () => {
      state.activeConvId = el.dataset.openConv;
      render();
    });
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
          showToast(`Saved choice: ${el.dataset.introDecide}`);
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

  document.querySelectorAll('[data-map-loc]').forEach((el) => {
    el.addEventListener('click', async () => {
      if (el.dataset.playable !== 'true') {
        showToast(`${el.textContent.trim()} — coming soon in Priority 1!`);
        return;
      }
      const sid = state.bootstrap?.world_session?.session_id;
      if (!sid) return;
      const res = await apiPost('/api/world/navigate', {
        session_id: sid,
        location: el.dataset.mapLoc,
      });
      state.bootstrap.world_session = res.world_session;
      render();
    });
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
  document.querySelectorAll('[data-hth-question]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = state.bootstrap.world_session.session_id;
      const res = await apiPost('/api/world/heart-to-heart', {
        session_id: sid,
        action: 'initiate',
        question: el.dataset.hthQuestion,
      });
      state.bootstrap.world_session = res.world_session;
      render();
    });
  });

  document.querySelectorAll('[data-hth-suggest]').forEach((el) => {
    el.addEventListener('click', () => {
      const box = document.getElementById('hth-reply-input');
      if (box) box.value = el.dataset.hthSuggest;
    });
  });

  document.getElementById('btn-hth-send')?.addEventListener('click', async () => {
    const sid = state.bootstrap.world_session.session_id;
    const text = document.getElementById('hth-reply-input')?.value || '';
    try {
      const res = await apiPost('/api/world/heart-to-heart', {
        session_id: sid,
        action: 'respond',
        text,
      });
      state.bootstrap.world_session = res.world_session;
      render();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-hth-postpone')?.addEventListener('click', async () => {
    const sid = state.bootstrap.world_session.session_id;
    await apiPost('/api/world/heart-to-heart', { session_id: sid, action: 'postpone' });
    showToast("No rush at all—you can answer whenever you're ready.");
  });

  document.getElementById('btn-hth-decline')?.addEventListener('click', async () => {
    const sid = state.bootstrap.world_session.session_id;
    await apiPost('/api/world/heart-to-heart', { session_id: sid, action: 'decline' });
    navigate('connections');
  });

  // Connections & safety handlers
  document.querySelectorAll('[data-consent-choice]').forEach((el) => {
    el.addEventListener('click', async () => {
      const sid = state.bootstrap.world_session.session_id;
      const note = document.getElementById('contact-card-input')?.value || '';
      try {
        const res = await apiPost('/api/world/consent', {
          session_id: sid,
          choice: el.dataset.consentChoice,
          contact_note: note,
        });
        state.bootstrap.world_session = res.world_session;
        await refreshBootstrap();
        showToast('Consent decision saved.');
      } catch (err) {
        showToast(err.message);
      }
    });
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

  // Profile editor handlers
  document.getElementById('profile-editor-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = structuredClone(state.bootstrap.profile || {});
    cur.display_name = document.getElementById('prof-display-name')?.value || '';
    cur.relationship_intentions = document.getElementById('prof-intentions')?.value || '';
    cur.age_eligibility_confirmed = true;
    cur.sharing_permissions = cur.sharing_permissions || { fields: {} };
    cur.sharing_permissions.allow_matchmaking = Boolean(
      document.getElementById('prof-allow-matchmaking')?.checked
    );
    cur.sharing_permissions.allow_agent_conversations = Boolean(
      document.getElementById('prof-allow-agents')?.checked
    );
    cur.information_provenance = cur.information_provenance || {};

    document.querySelectorAll('[data-profile-field]').forEach((input) => {
      const k = input.dataset.profileField;
      cur[k] = input.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    });

    document.querySelectorAll('[data-share-field]').forEach((chk) => {
      const k = chk.dataset.shareField;
      cur.sharing_permissions.fields[k] = chk.checked;
      cur.information_provenance[k] = chk.checked ? 'approved' : 'explicit';
    });
    cur.information_provenance.display_name = 'approved';
    cur.sharing_permissions.fields.display_name = true;
    cur.information_provenance.relationship_intentions = 'approved';
    cur.sharing_permissions.fields.relationship_intentions = true;

    try {
      await apiPost('/api/profile/import', { profile: cur });
      await refreshBootstrap();
      showToast('Profile and sharing permissions updated.');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-revoke-perms')?.addEventListener('click', async () => {
    await apiPost('/api/profile/revoke');
    await refreshBootstrap();
    showToast('All sharing permissions revoked.');
  });

  document.getElementById('btn-delete-profile')?.addEventListener('click', async () => {
    await apiPost('/api/profile/delete');
    await refreshBootstrap();
    showToast('Profile data deleted (demo seed restored for demo users).');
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
  showToast('💘 Wingmate AI started chatting behind the scenes! Keep browsing or check AI Chats.');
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
      if (state.route === 'discover' && state.discoverTab === 'chats') render();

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
      if (state.route === 'discover' && state.discoverTab === 'chats') render();
      if (lastRes.completed) break;
    }
    showToast(
      lastRes?.mode === 'gemini'
        ? '✨ A Wingmate AI chat finished! Open Wingmate AI Chats to review.'
        : '✨ A Wingmate AI chat finished (Simulated Fallback).'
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

async function runMcpProbe(provider) {
  const outEl = document.getElementById('mcp-probe-output');
  try {
    const reg = await apiMcp('tools/call', {
      name: 'register_wingmate',
      arguments: {
        user_id: state.bootstrap.active_user_id,
        provider,
        client_name: `${provider.toUpperCase()} MCP Client`,
      },
    });
    const token = reg.result?.structuredContent?.session?.token;
    const tools = await apiMcp('tools/list', {}, token);
    const cands = await apiMcp(
      'tools/call',
      { name: 'find_candidates', arguments: {} },
      token
    );
    if (outEl) {
      outEl.style.display = 'block';
      outEl.textContent = JSON.stringify(
        {
          step1_register_wingmate: reg.result?.structuredContent,
          step2_tools_count: tools.result?.tools?.length,
          step3_find_candidates: cands.result?.structuredContent,
        },
        null,
        2
      );
    }
    await refreshBootstrap(true);
    showToast(`MCP handshake succeeded for ${provider}!`);
  } catch (err) {
    showToast(`MCP probe failed: ${err.message}`);
  }
}

async function init() {
  await refreshBootstrap();
  pollTimer = setInterval(() => {
    const activeEl = document.activeElement?.tagName;
    if (activeEl === 'INPUT' || activeEl === 'TEXTAREA') return;
    if (state.route === 'world' || state.route === 'discover' || state.route === 'connections') {
      if (Object.keys(state.runningChats).length > 0) return;
      if (state.route === 'discover' && state.discoverTab === 'browse') return;
      if (state.bootstrap?.world_session?.bowling_state?.phase === 'rolling') return;
      refreshBootstrap(true);
    }
  }, 4000);
}

init();
