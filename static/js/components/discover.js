import { aiProviderLabel, escapeHtml, getFirstName, getUserLabel, state } from '../state.js';

const FOCUS_PRESETS = [
  'Shared curiosity & hobbies',
  'Weekend pace & lifestyle',
  'Cooperative activities at Lantern Quay',
  'Communication & personal values',
];

const MATCHED_FILTERS = [
  { id: 'all', label: 'All matches' },
  { id: 'virtual_only', label: 'Lantern Quay' },
  { id: 'contact_exchanged', label: 'Shared contacts' },
  { id: 'heart_to_heart', label: 'Heart-to-Heart' },
  { id: 'messaging', label: 'Open chats' },
  { id: 'friends', label: 'Friends or ended' },
];

const DISCOVER_TABS = [
  { id: 'browse', title: 'Profiles', summary: 'Choose someone you’d like your Wingmate to introduce you to.' },
  { id: 'ai_chats', title: 'AI icebreakers', summary: 'Read the conversation and decide whether you’d like to meet.' },
  { id: 'hooman_chats', title: 'Hooman Chats', summary: 'Message or call after you both choose to open the chat.' },
  { id: 'matched', title: 'Matches', summary: 'Revisit people you’ve met and the time you’ve shared at Lantern Quay.' },
];

export function renderDiscover(boot) {
  const activeId = boot.active_user_id;
  const candidates = boot.candidates || [];
  const convs = boot.conversations || [];
  const intros = boot.introductions || [];
  const worldSessions = boot.world_sessions || (boot.world_session ? [boot.world_session] : []);
  const activeSessions = worldSessions.filter((world) => world.status === 'active');
  const active = DISCOVER_TABS.find(({ id }) => id === state.discoverTab) || DISCOVER_TABS[0];

  return `
    <section class="social-page discover-page" data-viewer="${escapeHtml(activeId)}" aria-labelledby="discover-title">
      <header class="social-heading">
        <h1 id="discover-title">Discover</h1>
        <p>${active.summary}</p>
      </header>
      <nav class="discover-tabs" aria-label="Discover sections">
        ${DISCOVER_TABS.map(({ id, title }) => `
          <button type="button" class="discover-tab ${active.id === id ? 'active' : ''}" data-discover-tab="${id}"
                  ${active.id === id ? 'aria-current="page"' : ''}>${title}</button>
        `).join('')}
      </nav>
      <div class="discover-content">
        ${active.id === 'browse'
          ? renderSwipeDeck(boot, activeId, candidates, convs)
          : active.id === 'ai_chats'
          ? renderAiChatsSection(boot, activeId, candidates, convs, intros)
          : active.id === 'hooman_chats'
          ? renderHoomanChatsSection(boot, activeId, candidates, activeSessions)
          : renderMatchedSection(boot, activeId, candidates, worldSessions)}
      </div>
    </section>
  `;
}

function renderSwipeDeck(boot, activeId, candidates, convs) {
  const remaining = candidates.filter(
    (candidate) => !state.swipedIds.includes(candidate.user_id) && !state.runningChats[candidate.user_id]
  );
  const current = remaining[0];
  const running = Object.entries(state.runningChats);
  const inProgress = running.length ? `
    <div class="social-inline-status">
      <span>${running.map(([id, info]) => `${escapeHtml(getFirstName(getUserLabel(boot, id)))} · ${info.turnsDone} / ${info.totalTurns} turns`).join(' · ')}</span>
      <button type="button" class="btn btn-sm btn-outline" data-discover-tab="ai_chats">View icebreakers</button>
    </div>` : '';

  if (!current) {
    return `${inProgress}
      <section class="social-empty">
        <h2>${candidates.length ? 'You’ve seen every profile' : 'No profiles to browse yet'}</h2>
        <p>${candidates.length ? 'Review your icebreakers or look through the profiles again.' : 'New profiles will appear here when they’re ready to share.'}</p>
        <div class="social-actions">
          <button class="btn btn-primary" data-discover-tab="ai_chats">View icebreakers</button>
          ${candidates.length ? '<button class="btn btn-outline" id="btn-reset-deck">Browse again</button>' : ''}
        </div>
      </section>`;
  }

  const candidateId = escapeHtml(current.user_id);
  const alreadyChatted = convs.some((c) =>
    (c.user_a_id === activeId ? c.user_b_id : c.user_a_id) === current.user_id
  );
  const groups = [
    ['Interests', current.interests],
    ['Things to do together', current.preferred_shared_activities],
    ['Values', current.personal_values],
  ].filter(([, values]) => values?.length);

  return `${inProgress}
    <section class="swipe-stage" aria-label="Browse profiles">
      <div class="swipe-deck-wrap">
        <article class="swipe-card" id="active-swipe-card" data-candidate-id="${candidateId}">
          <div class="swipe-stamp swipe-stamp-nope" id="stamp-nope">PASS</div>
          <div class="swipe-stamp swipe-stamp-yes" id="stamp-yes">SAY HELLO</div>
          <div class="swipe-avatar-banner">
            <span aria-hidden="true">${escapeHtml(current.avatar_emoji || '✨')}</span>
            <p>${candidates.length - remaining.length + 1} of ${candidates.length} profiles</p>
          </div>
          <div class="discover-profile">
            <h2>${escapeHtml(current.display_name)}</h2>
            ${current.relationship_intentions ? `<p>${escapeHtml(current.relationship_intentions)}</p>` : ''}
            ${groups.map(([label, values]) => `
              <section class="discover-profile-field">
                <h3>${label}</h3>
                <ul>${values.map((value) => `<li>${escapeHtml(value)}</li>`).join('')}</ul>
              </section>`
            ).join('')}
            ${alreadyChatted ? '<p class="discover-profile-note">You already have an icebreaker with this person.</p>' : ''}
          </div>
        </article>
        <div class="swipe-actions">
          <p>Swipe the card or choose an action.</p>
          <div class="social-actions">
            <button type="button" class="btn btn-outline" id="btn-swipe-left" data-candidate-id="${candidateId}">Pass</button>
            <button type="button" class="btn btn-primary" id="btn-swipe-right" data-candidate-id="${candidateId}">Ask my Wingmate to say hi</button>
          </div>
        </div>
      </div>
    </section>`;
}

function renderAiChatsSection(boot, activeId, candidates, convs, intros) {
  const runningEntries = Object.entries(state.runningChats);
  const introByConv = Object.fromEntries(intros.map((i) => [i.conv_id, i]));

  if (!convs.length && !runningEntries.length) {
    return `
      <section class="social-empty">
        <h2>No icebreakers yet</h2>
        <p>Choose a profile and ask your Wingmate to say hi.</p>
        <button class="btn btn-primary" data-discover-tab="browse">Browse profiles</button>
      </section>
    `;
  }

  const activeConv =
    convs.find((c) => c.conv_id === state.activeConvId) || convs[0] || null;
  const partnerId = activeConv
    ? activeConv.user_a_id === activeId
      ? activeConv.user_b_id
      : activeConv.user_a_id
    : runningEntries[0]?.[0];

  const ownApproved = boot.approved_preview || {};
  const partnerApproved =
    candidates.find((c) => c.user_id === partnerId) ||
    boot.demo_profiles?.[partnerId] ||
    {};

  const activeIntro = activeConv ? introByConv[activeConv.conv_id] || null : null;
  const bgInfo = partnerId ? state.runningChats[partnerId] : null;
  const speakingId = bgInfo?.speakingId || null;
  const inProgress = Boolean(activeConv && activeConv.status === 'in_progress') || Boolean(bgInfo);
  const agentTurnCount = activeConv
    ? activeConv.messages.filter((m) => m.speaker_user_id !== 'orchestrator').length
    : 0;

  const myDecision =
    activeIntro && activeId === activeIntro.user_a_id
      ? activeIntro.approval_a
      : activeIntro && activeId === activeIntro.user_b_id
      ? activeIntro.approval_b
      : 'pending';
  const partnerDecision =
    activeIntro && activeId === activeIntro.user_a_id
      ? activeIntro.approval_b
      : activeIntro && activeId === activeIntro.user_b_id
      ? activeIntro.approval_a
      : 'pending';

  return `
    <div class="chat-thread-strip" role="list" aria-label="AI Chat Threads">
      ${convs
        .map((c) => {
          const pid = c.user_a_id === activeId ? c.user_b_id : c.user_a_id;
          const pInfo = candidates.find((x) => x.user_id === pid) || boot.demo_profiles?.[pid] || {};
          const introForThread = introByConv[c.conv_id];
          const isSelected = activeConv && c.conv_id === activeConv.conv_id;
          const isBg = Boolean(state.runningChats[pid]);
          const statusLabel = introForThread?.mutual_approved
            ? 'Matched'
            : isBg
            ? `Chatting · ${state.runningChats[pid].turnsDone}/${state.runningChats[pid].totalTurns}`
            : introForThread
            ? 'Ready to review'
            : 'In progress';

          return `
            <button
              type="button"
              class="chat-thread-pill ${isSelected ? 'active' : ''}"
              data-open-conv="${escapeHtml(c.conv_id)}"
              aria-pressed="${Boolean(isSelected)}"
            >
              <span style="font-size:1.5rem;">${escapeHtml(pInfo.avatar_emoji || '✨')}</span>
              <div>
                <div style="font-weight:700;font-size:0.92rem;">${escapeHtml(getFirstName(getUserLabel(boot, pid)))}</div>
                <div class="muted" style="font-size:0.78rem;">${escapeHtml(statusLabel)}</div>
              </div>
            </button>
          `;
        })
        .join('')}
    </div>

    ${inProgress ? `
    <section class="ai-stage" aria-label="AI-to-AI Live Stage">
      <div class="ai-actor-card ${speakingId === activeId ? 'speaking' : ''}">
        <div class="ai-actor-orb" style="background:var(--wm-coral-soft);">
          ${escapeHtml(ownApproved.avatar_emoji || '🦊')}
        </div>
        <div>
          <strong>${escapeHtml(getUserLabel(boot, activeId))}'s AI</strong>
          <div class="muted" style="font-size:0.82rem;">
            ${
              speakingId === activeId
                ? '<span class="typing-dots">Chatting with approved context</span>'
                : 'Isolated context · Your representative'
            }
          </div>
        </div>
      </div>

      <div class="ai-bridge">
        <div class="ai-bridge-orb ${bgInfo || speakingId === 'orchestrator' ? 'pulsing' : ''}">🌟</div>
        <span>${
          speakingId === 'orchestrator'
            ? 'Synthesizing...'
            : activeConv
            ? `${agentTurnCount} turns`
            : 'Wingmate Orchestrator'
        }</span>
      </div>

      <div class="ai-actor-card ${speakingId === partnerId ? 'speaking' : ''}">
        <div class="ai-actor-orb" style="background:var(--wm-sage-soft);">
          ${escapeHtml(partnerApproved.avatar_emoji || '🦦')}
        </div>
        <div>
          <strong>${escapeHtml(getUserLabel(boot, partnerId))}'s AI</strong>
          <div class="muted" style="font-size:0.82rem;">
            ${
              speakingId === partnerId
                ? '<span class="typing-dots">Chatting with approved context</span>'
                : 'Isolated context · Candidate AI'
            }
          </div>
        </div>
      </div>
    </section>
    ` : ''}

    <section class="grid-2 discover-review-grid">
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
          <h3>Suggested introduction</h3>
        </div>
        ${
          activeIntro
            ? renderIntroCard(boot, activeIntro, activeId, partnerId, myDecision, partnerDecision)
            : `<p class="muted">
                 ${
                   inProgress
                     ? 'Your Wingmate AIs are still chatting behind the scenes—an explainable recommendation will appear right here as soon as they finish!'
                     : 'Select a completed chat thread to review its recommendation.'
                 }
               </p>`
        }
      </div>
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
          <h3>Icebreaker conversation</h3>
          ${
            activeConv
              ? `<span class="pill-badge ${aiProviderLabel(activeConv.mode) ? 'badge-live' : 'badge-simulated'}">
                   ${aiProviderLabel(activeConv.mode) ? `Live ${aiProviderLabel(activeConv.mode)}` : 'Simulated Fallback'}
                 </span>`
              : `<span class="pill-badge badge-lavender">Starting...</span>`
          }
        </div>
        ${
          activeConv && activeConv.messages?.length
            ? `<div class="agent-chat-list">
                ${activeConv.messages
                  .map((m) => {
                    const isOrch = m.speaker_user_id === 'orchestrator';
                    const isA = m.speaker_user_id === activeId;
                    const bg = isOrch ? '#F1ECFB' : isA ? '#FFE7E3' : '#E8F4ED';
                    return `
                      <div class="agent-turn">
                        <div class="agent-avatar" style="background:${bg};">
                          ${escapeHtml(m.avatar_emoji || '✨')}
                        </div>
                        <div class="agent-turn-body" style="${isOrch ? 'background:#FAF7FF;border-color:#C8B6E8;' : ''}">
                          <div class="agent-turn-meta">
                            <span>${escapeHtml(m.speaker_label)}</span>
                            <div style="display:flex;gap:6px;align-items:center;">
                              ${m.nudge_applied ? '<span class="provenance-chip prov-tentative">steered</span>' : ''}
                              <span class="provenance-chip prov-explicit">${escapeHtml(m.topic || 'turn')}</span>
                            </div>
                          </div>
                          <div>${escapeHtml(m.text)}</div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
               </div>`
            : `<p class="muted">Starting AI-to-AI conversation behind the scenes...</p>`
        }
      </div>

    </section>
    <details class="social-disclosure discover-chat-controls" id="discover-chat-controls">
      <summary>Guide the icebreaker</summary>
      <div class="grid-2" style="gap:14px;align-items:end;">
        <div class="field-group" style="margin-bottom:0;">
          <label class="field-label" for="ai-focus-input" style="font-size:0.85rem;">
            <span>Optional Focus Topic</span>
          </label>
          <input
            id="ai-focus-input"
            class="input"
            value="${escapeHtml(state.matchmakingFocus)}"
            placeholder="e.g. Weekend pace, cooperative games, or values"
          />
          <div class="tag-list" style="margin-top:8px;">
            ${FOCUS_PRESETS.map(
              (p) =>
                `<button type="button" class="btn btn-sm btn-outline" data-focus-preset="${escapeHtml(p)}">${escapeHtml(p)}</button>`
            ).join('')}
          </div>
        </div>

        <div class="field-group" style="margin-bottom:0;">
          <label class="field-label" for="ai-nudge-input" style="font-size:0.85rem;">
            <span>Nudge Your AI (optional)</span>
          </label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input
              id="ai-nudge-input"
              class="input"
              style="flex:1;min-width:170px;"
              value="${escapeHtml(state.matchmakingNudge)}"
              placeholder="e.g. Ask about rainy-day sci-fi movies"
            />
            <button
              class="btn btn-sm btn-secondary"
              id="btn-step-turn"
              ${bgInfo || (activeConv && activeConv.status === 'completed') ? 'disabled' : ''}
            >
              ▶ Next Turn
            </button>
            ${
              activeConv && activeConv.status === 'in_progress' && !bgInfo
                ? `<button class="btn btn-sm btn-sage" id="btn-finish-now">🌟 Synthesize Now</button>`
                : ''
            }
          </div>
        </div>
      </div>

      ${
        state.matchmakingFallbackReason
          ? `<div style="margin-top:10px;padding:10px 14px;border-radius:12px;background:var(--wm-peach-soft);border:1px solid var(--wm-border);font-size:0.85rem;">
               <strong>Fallback Notice:</strong> ${escapeHtml(state.matchmakingFallbackReason)}
             </div>`
          : ''
      }
    </details>

    <details class="isolation-box" id="discover-context">
      <summary>What your Wingmates can see</summary>
      <p class="muted" style="font-size:0.86rem;margin-top:8px;">
        Agent A never reads Agent B's private context (and vice versa). Only approved fields are sent, and cross-agent replies are wrapped as untrusted data.
      </p>
      <div class="grid-2" style="margin-top:10px;">
        <div>
          <strong>${escapeHtml(getUserLabel(boot, activeId))}'s Approved Context</strong>
          <pre class="code-box" style="margin-top:6px;">${escapeHtml(JSON.stringify(ownApproved, null, 2))}</pre>
        </div>
        <div>
          <strong>${escapeHtml(getUserLabel(boot, partnerId))}'s Approved Context</strong>
          <pre class="code-box" style="margin-top:6px;">${escapeHtml(JSON.stringify(partnerApproved, null, 2))}</pre>
        </div>
      </div>
    </details>

  `;
}

function renderHoomanChatsSection(boot, activeId, candidates, sessions) {
  if (!sessions.length) {
    return `
      <section class="social-empty">
        <h2>No Hooman Chats yet</h2>
        <p>When you both agree to meet, your conversation will appear here.</p>
        <button class="btn btn-primary" data-discover-tab="ai_chats">View icebreakers</button>
      </section>
    `;
  }

  const activeSession =
    sessions.find((s) => s.session_id === state.activeHoomanSessionId) || sessions[0];
  const partnerId =
    activeSession.user_a_id === activeId ? activeSession.user_b_id : activeSession.user_a_id;
  const partnerInfo =
    candidates.find((c) => c.user_id === partnerId) || boot.demo_profiles?.[partnerId] || {};
  const consent = activeSession.connection_consent || {};
  const askedToChat = ['request_messaging', 'request_contact_exchange'].includes(consent.choices?.[activeId]);
  const partnerAskedToChat = consent.choices?.[partnerId] === 'request_messaging';
  const hthMessages = activeSession.heart_to_heart?.messages || [];
  const privMessages = consent.private_messages || [];

  return `
    <div class="chat-thread-strip" role="list" aria-label="Hooman Chat Threads">
      ${sessions
        .map((s) => {
          const pid = s.user_a_id === activeId ? s.user_b_id : s.user_a_id;
          const pInfo = candidates.find((c) => c.user_id === pid) || boot.demo_profiles?.[pid] || {};
          const sc = s.connection_consent || {};
          const msgCount = (sc.private_messages || []).length + (s.heart_to_heart?.messages || []).length;
          const isSelected = s.session_id === activeSession.session_id;
          const statusText = sc.contact_exchange_unlocked
            ? 'Contacts shared'
            : sc.messaging_unlocked
            ? `${msgCount} message${msgCount === 1 ? '' : 's'}`
            : 'Chat private';

          return `
            <button
              type="button"
              class="chat-thread-pill ${isSelected ? 'active' : ''}"
              data-open-hooman="${escapeHtml(s.session_id)}"
              aria-pressed="${isSelected}"
            >
              <span style="font-size:1.5rem;">${escapeHtml(pInfo.avatar_emoji || '✨')}</span>
              <div>
                <div style="font-weight:700;font-size:0.92rem;">${escapeHtml(getFirstName(getUserLabel(boot, pid)))}</div>
                <div class="muted" style="font-size:0.78rem;">${escapeHtml(statusText)}</div>
              </div>
            </button>
          `;
        })
        .join('')}
    </div>

    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="agent-avatar" style="background:var(--wm-sage-soft);font-size:1.5rem;">
            ${escapeHtml(partnerInfo.avatar_emoji || '✨')}
          </div>
          <div>
            <h3 style="margin-bottom:2px;">${escapeHtml(getUserLabel(boot, partnerId))}</h3>
            <div class="muted" style="font-size:0.83rem;">
              ${(activeSession.completed_activities || []).length} virtual activities completed together
            </div>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            consent.messaging_unlocked && !activeSession.extra_state?.hooman_call
              ? `<button
                   class="btn btn-sm btn-primary"
                   data-call-action="start"
                   data-session-id="${escapeHtml(activeSession.session_id)}"
                 >
                   Call ${escapeHtml(getFirstName(getUserLabel(boot, partnerId)))}
                 </button>`
              : ''
          }
          <button class="btn btn-sm btn-sage" data-enter-session="${escapeHtml(activeSession.session_id)}">
            Visit Lantern Quay
          </button>
          <button class="btn btn-sm btn-outline" data-nav="connections">
            Connections
          </button>
        </div>
      </div>

      ${
        consent.messaging_unlocked && activeSession.extra_state?.hooman_call
          ? renderHoomanCallCard(boot, activeSession, activeId, partnerId)
          : ''
      }

      ${
        consent.messaging_unlocked
          ? `
            <div class="hooman-chat-feed" id="hooman-chat-feed">
              ${
                hthMessages.length
                  ? hthMessages
                      .map(
                        (m) => `
                          <div class="hooman-msg hooman-msg-hth">
                            <div style="font-size:0.76rem;font-weight:700;margin-bottom:2px;">
                              💫 Heart-to-Heart · ${escapeHtml(getFirstName(getUserLabel(boot, m.sender_id)))} answered "${escapeHtml(m.question)}"
                            </div>
                            <div>${escapeHtml(m.text)}</div>
                          </div>
                        `
                      )
                      .join('')
                  : ''
              }
              ${
                privMessages.length
                  ? privMessages
                      .map((m) => {
                        const isMe = m.sender_id === activeId;
                        return `
                          <div class="hooman-msg ${isMe ? 'hooman-msg-me' : 'hooman-msg-partner'}">
                            <div style="font-size:0.74rem;opacity:0.8;font-weight:700;margin-bottom:2px;">
                              ${escapeHtml(getFirstName(getUserLabel(boot, m.sender_id)))}
                            </div>
                            <div>${escapeHtml(m.text)}</div>
                          </div>
                        `;
                      })
                      .join('')
                  : `<p class="muted" style="text-align:center;margin:18px 0;">
                       Private Hooman Chat is unlocked! Say hi directly to ${escapeHtml(getFirstName(getUserLabel(boot, partnerId)))} 👋
                     </p>`
              }
            </div>

            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <input
                id="hooman-msg-input"
                class="input"
                style="flex:1;min-width:200px;"
                type="text"
                placeholder="Write a message directly to ${escapeHtml(getFirstName(getUserLabel(boot, partnerId)))}..."
              />
              <button
                class="btn btn-primary"
                id="btn-send-hooman-msg"
                data-session-id="${escapeHtml(activeSession.session_id)}"
              >
                Send 💬
              </button>
            </div>
          `
          : `
            <div class="social-lock-panel">
              <h4>Open Hooman Chat?</h4>
              <p>${askedToChat
                ? 'Your choice is saved. Chat opens when your match also opts in.'
                : partnerAskedToChat
                ? 'Your match has asked to open chat. You can choose whether to join.'
                : 'Both of you need to opt in before either person can message or call.'}</p>
              <div class="social-actions">
                <button
                  class="btn btn-primary btn-sm"
                  data-hooman-request-msg="${escapeHtml(activeSession.session_id)}"
                  ${askedToChat ? 'disabled' : ''}
                >
                  ${askedToChat ? 'Request sent' : 'Request chat'}
                </button>
                ${boot.auth_user?.is_demo && boot.demo_profiles?.[partnerId]
                  ? `<button class="btn btn-outline btn-sm" data-switch-user="${escapeHtml(partnerId)}">
                       Switch to ${escapeHtml(getFirstName(getUserLabel(boot, partnerId)))}
                     </button>` : ''}
              </div>
            </div>
          `
      }
    </section>
  `;
}

function renderHoomanCallCard(boot, session, activeId, partnerId) {
  const call = session.extra_state?.hooman_call;
  if (!call) return '';
  const sid = session.session_id;
  const callerName = getFirstName(getUserLabel(boot, call.caller_id));
  const calleeName = getFirstName(getUserLabel(boot, call.callee_id));
  const isCallee = activeId === call.callee_id;
  const lines = call.transcript || [];

  if (call.status === 'ringing') {
    return `
      <div class="call-room-card">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
          <div style="display:flex;align-items:center;gap:12px;">
            <div class="call-ring-pulse">📞</div>
            <div>
              <h4>${isCallee ? `Incoming Call from ${escapeHtml(callerName)}!` : `Calling ${escapeHtml(calleeName)}...`}</h4>
              <div style="font-size:0.84rem;color:#E2DAF5;">
                ${
                  isCallee
                    ? 'Feeling a little shy? Your AI Wingmate can pick up transparently on speaker to break the ice!'
                    : `Ringing ${escapeHtml(calleeName)}—they can answer directly or let their AI Wingmate warm up the call!`
                }
              </div>
            </div>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${
              isCallee
                ? `
                  <button class="btn btn-sm btn-sage" data-call-action="pickup_human" data-session-id="${escapeHtml(sid)}">
                    📞 Pick Up Myself
                  </button>
                  <button class="btn btn-sm btn-secondary" data-call-action="ai_pickup" data-session-id="${escapeHtml(sid)}">
                    🙈 Too Shy! Let My AI Wingmate Answer
                  </button>
                  <button class="btn btn-sm btn-danger" data-call-action="decline" data-session-id="${escapeHtml(sid)}">
                    👋 Later
                  </button>
                `
                : `
                  <button class="btn btn-sm btn-secondary" data-call-action="ai_pickup" data-session-id="${escapeHtml(sid)}" data-actor="${escapeHtml(call.callee_id)}">
                    🙈 Demo: ${escapeHtml(calleeName)} is Shy (AI Wingmate Picks Up!)
                  </button>
                  <button class="btn btn-sm btn-outline" data-switch-user="${escapeHtml(call.callee_id)}" style="background:#FFFFFF;">
                    Switch to ${escapeHtml(calleeName)} →
                  </button>
                  <button class="btn btn-sm btn-danger" data-call-action="cancel" data-session-id="${escapeHtml(sid)}">
                    📵 Cancel
                  </button>
                `
            }
          </div>
        </div>
      </div>
    `;
  }

  const isAiHosting = call.status === 'ai_wingmate';
  return `
    <div class="call-room-card">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
        <div>
          <span class="pill-badge ${isAiHosting ? 'badge-peach' : 'badge-live'}">
            ${
              isAiHosting
                ? `🤖 ${escapeHtml(calleeName)}'s AI Wingmate on Speaker (Transparent AI)`
                : '📞 Live Human-to-Human Call'
            }
          </span>
          <h4 style="margin-top:6px;">
            ${
              isAiHosting
                ? `${escapeHtml(calleeName)} is listening in—AI Wingmate is breaking the ice!`
                : `${escapeHtml(callerName)} &amp; ${escapeHtml(calleeName)} are connected live`
            }
          </h4>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-outline" id="btn-toggle-call-voice" style="background:rgba(255,255,255,0.92);">
            ${state.callVoiceEnabled ? '🔊 AI Voice On' : '🔇 AI Voice Off'}
          </button>
          ${
            isAiHosting
              ? `<button class="btn btn-sm btn-sage" data-call-action="pickup_human" data-session-id="${escapeHtml(sid)}" data-actor="${escapeHtml(call.callee_id)}">
                   🎤 ${escapeHtml(calleeName)} Jumps In!
                 </button>`
              : ''
          }
          <button class="btn btn-sm btn-danger" data-call-action="end" data-session-id="${escapeHtml(sid)}">
            📵 End Call
          </button>
        </div>
      </div>

      <div class="call-transcript">
        ${lines
          .map((l) => {
            const speakerTag =
              l.speaker === 'ai_wingmate'
                ? `🤖 ${calleeName}'s AI Wingmate`
                : l.speaker === 'system'
                ? '✨ Call Update'
                : `🎙️ ${getFirstName(getUserLabel(boot, l.speaker_id))}`;
            return `
              <div class="call-line ${l.is_ai ? 'call-line-ai' : 'call-line-human'}">
                <div style="font-size:0.76rem;font-weight:700;color:#FFD89C;margin-bottom:2px;">
                  ${escapeHtml(speakerTag)}
                </div>
                <div>${escapeHtml(l.text)}</div>
              </div>
            `;
          })
          .join('')}
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <input
          id="call-talk-input"
          class="input"
          style="flex:1;min-width:180px;"
          placeholder="${
            isAiHosting
              ? `Say something to ${escapeHtml(calleeName)}'s AI Wingmate on speaker...`
              : `Speak / send a live call note...`
          }"
        />
        <button
          class="btn btn-primary btn-sm"
          id="btn-call-talk"
          data-session-id="${escapeHtml(sid)}"
        >
          🎙️ Speak
        </button>
      </div>
    </div>
  `;
}

function renderMatchedSection(boot, activeId, candidates, worldSessions) {
  const filter = state.matchedFilter || 'all';

  const enriched = worldSessions.map((s) => {
    const partnerId = s.user_a_id === activeId ? s.user_b_id : s.user_a_id;
    const partnerInfo =
      candidates.find((c) => c.user_id === partnerId) || boot.demo_profiles?.[partnerId] || {};
    const consent = s.connection_consent || {};
    const choices = consent.choices || {};
    const activities = s.completed_activities || [];
    const hthMessages = s.heart_to_heart?.messages || [];

    const contactExchanged = Boolean(consent.contact_exchange_unlocked);
    const messagingUnlocked = Boolean(consent.messaging_unlocked);
    const hasHth = hthMessages.length > 0;
    const isFriendsOrEnded =
      s.status === 'ended' ||
      choices[activeId] === 'remain_friends' ||
      choices[partnerId] === 'remain_friends';
    const isVirtualOnly = !contactExchanged && s.status === 'active';

    return {
      session: s,
      partnerId,
      partnerInfo,
      consent,
      activities,
      hthMessages,
      contactExchanged,
      messagingUnlocked,
      hasHth,
      isFriendsOrEnded,
      isVirtualOnly,
    };
  });

  const filtered = enriched.filter((item) => {
    if (filter === 'virtual_only') return item.isVirtualOnly;
    if (filter === 'contact_exchanged') return item.contactExchanged;
    if (filter === 'heart_to_heart') return item.hasHth;
    if (filter === 'messaging') return item.messagingUnlocked;
    if (filter === 'friends') return item.isFriendsOrEnded;
    return true;
  });

  return `
    <div class="filter-bar" role="group" aria-label="Filter Matched Virtual Dates">
      ${MATCHED_FILTERS.map((f) => {
        const count = enriched.filter((item) => {
          if (f.id === 'virtual_only') return item.isVirtualOnly;
          if (f.id === 'contact_exchanged') return item.contactExchanged;
          if (f.id === 'heart_to_heart') return item.hasHth;
          if (f.id === 'messaging') return item.messagingUnlocked;
          if (f.id === 'friends') return item.isFriendsOrEnded;
          return true;
        }).length;
        return `
          <button
            type="button"
            class="filter-chip ${filter === f.id ? 'active' : ''}"
            data-matched-filter="${escapeHtml(f.id)}"
          >
            ${escapeHtml(f.label)} (${count})
          </button>
        `;
      }).join('')}
    </div>

    ${
      filtered.length
        ? `<div class="grid-2">
            ${filtered
              .map((item) => {
                const s = item.session;
                const partnerName = getUserLabel(boot, item.partnerId);
                const partnerCard = item.consent.contact_cards?.[item.partnerId];
                const myCard = item.consent.contact_cards?.[activeId];
                return `
                  <article class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:12px;">
                    <div>
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;">
                        <div style="display:flex;align-items:center;gap:10px;">
                          <div class="agent-avatar" style="background:var(--wm-peach-soft);font-size:1.5rem;">
                            ${escapeHtml(item.partnerInfo.avatar_emoji || '✨')}
                          </div>
                          <div>
                            <h3 style="margin-bottom:2px;">${escapeHtml(partnerName)}</h3>
                            <span class="muted" style="font-size:0.82rem;">
                              ${item.activities.length} virtual date activit${item.activities.length === 1 ? 'y' : 'ies'} completed
                            </span>
                          </div>
                        </div>
                        <span class="pill-badge ${s.status === 'active' ? 'badge-sage' : 'badge-simulated'}">
                          ${s.status === 'active' ? 'Active' : escapeHtml(s.status)}
                        </span>
                      </div>

                      <div class="tag-list" style="margin-bottom:12px;">
                        ${
                          item.isVirtualOnly
                            ? '<span class="pill-badge badge-peach">🏮 Virtual Dates Only</span>'
                            : ''
                        }
                        ${
                          item.contactExchanged
                            ? '<span class="pill-badge badge-live">🤝 Contact Exchanged</span>'
                            : ''
                        }
                        ${
                          item.messagingUnlocked
                            ? '<span class="pill-badge badge-lavender">💬 Hooman Chat Unlocked</span>'
                            : ''
                        }
                        ${
                          item.hasHth
                            ? `<span class="pill-badge badge-coral">💫 Heart-to-Heart (${item.hthMessages.length})</span>`
                            : ''
                        }
                        ${
                          item.isFriendsOrEnded
                            ? '<span class="pill-badge badge-sage">🌿 Friends / Ended</span>'
                            : ''
                        }
                      </div>

                      ${
                        item.activities.length
                          ? `<div style="margin-bottom:10px;">
                               <strong style="font-size:0.84rem;">Shared Virtual Dates:</strong>
                               <ul style="margin:4px 0 0 18px;font-size:0.86rem;">
                                 ${item.activities
                                   .slice(-3)
                                   .map((a) => `<li>${escapeHtml(a.title)}</li>`)
                                   .join('')}
                               </ul>
                             </div>`
                          : `<p class="muted" style="font-size:0.86rem;margin-bottom:10px;">
                               Matched &amp; ready for your first Lantern Quay activity!
                             </p>`
                      }

                      ${
                        item.contactExchanged
                          ? `<div style="background:var(--wm-sage-soft);padding:10px 12px;border-radius:12px;font-size:0.85rem;">
                               <strong>🤝 Exchanged Contact Details:</strong>
                               <div>${escapeHtml(getFirstName(partnerName))}: ${escapeHtml(partnerCard || 'Consented (no handle entered)')}</div>
                               <div>You: ${escapeHtml(myCard || 'Consented (no handle entered)')}</div>
                             </div>`
                          : ''
                      }
                    </div>

                    <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--wm-border);">
                      ${
                        s.status === 'active'
                          ? `<button class="btn btn-sm btn-primary" data-enter-session="${escapeHtml(s.session_id)}">
                               🏮 Lantern Quay
                             </button>
                             <button class="btn btn-sm btn-secondary" data-jump-hooman="${escapeHtml(s.session_id)}">
                               💬 Hooman Chat
                             </button>`
                          : ''
                      }
                      <button class="btn btn-sm btn-outline" data-nav="connections">
                        Manage Consent
                      </button>
                    </div>
                  </article>
                `;
              })
              .join('')}
           </div>`
        : `
          <div class="card card-peach" style="text-align:center;padding:34px 24px;">
            <div style="font-size:2.4rem;margin-bottom:8px;">🤝</div>
            <h3>No matches in this filter yet</h3>
            <p class="muted">
              ${
                worldSessions.length
                  ? 'Try another filter above, or exchange contacts / complete a Heart-to-Heart in Lantern Quay.'
                  : 'Mutually approve an AI Wingmate introduction to unlock your first Lantern Quay virtual date!'
              }
            </p>
            ${
              worldSessions.length
                ? `<button class="btn btn-sm btn-outline" data-matched-filter="all">Show All Matched</button>`
                : `<button class="btn btn-sm btn-primary" data-discover-tab="ai_chats">🤖 Go to AI Wingmate Chats →</button>`
            }
          </div>
        `
    }
  `;
}

function renderIntroCard(boot, intro, activeId, partnerId, myDecision, partnerDecision) {
  const rec = intro.recommendation || {};
  const partnerSnap = rec.profiles_snapshot?.[partnerId] || {};
  const summaryText =
    activeId === intro.user_a_id ? rec.summary_for_a : rec.summary_for_b;

  return `
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px;">
      <div class="agent-avatar" style="background:#FFFFFF;font-size:1.6rem;">
        ${escapeHtml(partnerSnap.avatar_emoji || '✨')}
      </div>
      <div>
        <h4 style="margin-bottom:2px;">${escapeHtml(
          partnerSnap.display_name || getUserLabel(boot, partnerId)
        )}</h4>
        <div class="muted" style="font-size:0.85rem;">${escapeHtml(summaryText || '')}</div>
      </div>
    </div>

    <div class="field-group">
      <strong>Approved &amp; Shared Interests</strong>
      <div class="tag-list">
        ${(rec.shared_interests || []).map((s) => `<span class="tag">${escapeHtml(s)}</span>`).join('')}
      </div>
    </div>

    <div class="field-group">
      <strong>Compatible Stated Intentions</strong>
      <p style="font-size:0.9rem;margin:4px 0 0;">${escapeHtml(rec.compatible_intentions || '')}</p>
    </div>

    <div class="field-group">
      <strong>Differences Worth Exploring</strong>
      <ul style="margin:4px 0 0 18px;font-size:0.9rem;">
        ${(rec.differences_worth_exploring || []).map((d) => `<li>${escapeHtml(d)}</li>`).join('')}
      </ul>
    </div>

    <div class="field-group">
      <strong>Unknowns AI Cannot Determine</strong>
      <ul style="margin:4px 0 0 18px;font-size:0.9rem;">
        ${(rec.unknowns_ai_cannot_determine || []).map((u) => `<li>${escapeHtml(u)}</li>`).join('')}
      </ul>
    </div>

    <div class="field-group">
      <strong>Suggested First Virtual Activity</strong>
      <p style="font-size:0.9rem;margin:4px 0 0;">🏮 ${escapeHtml(rec.suggested_first_activity || '')}</p>
    </div>

    <hr class="divider" />

    <div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
      <button class="btn btn-primary" data-intro-decide="approved" data-intro-id="${escapeHtml(intro.intro_id)}">
        I'd like to meet
      </button>
      <button class="btn btn-outline" data-intro-decide="not_now" data-intro-id="${escapeHtml(intro.intro_id)}">
        Not now
      </button>
      <button class="btn btn-danger" data-intro-decide="declined" data-intro-id="${escapeHtml(intro.intro_id)}">
        Decline
      </button>
    </div>

    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:0.85rem;">
      <span class="pill-badge ${myDecision === 'approved' ? 'badge-sage' : 'badge-simulated'}">
        Your choice: ${escapeHtml(myDecision)}
      </span>
      <span class="pill-badge ${partnerDecision === 'approved' ? 'badge-sage' : 'badge-simulated'}">
        ${escapeHtml(getUserLabel(boot, partnerId))}: ${escapeHtml(partnerDecision)}
      </span>
    </div>

    ${
      partnerDecision !== 'approved'
        ? `<div style="margin-top:12px;padding:12px;background:#FFFFFF;border-radius:12px;border:1px dashed var(--wm-border);font-size:0.84rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
             <span>
               Both humans must independently approve before Lantern Quay unlocks.
             </span>
             <button class="btn btn-sm btn-secondary" data-switch-user="${escapeHtml(partnerId)}">
               Switch to ${escapeHtml(getUserLabel(boot, partnerId))} →
             </button>
           </div>`
        : ''
    }

    ${
      intro.mutual_approved
        ? `<div style="margin-top:14px;">
             <button class="btn btn-sage" data-action="enter-world" style="width:100%;">
               🏮 Both Approved! Enter Virtual World
             </button>
           </div>`
        : ''
    }
  `;
}
