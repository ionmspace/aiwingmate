import { escapeHtml, getFirstName, getUserLabel, state } from '../state.js';

const FOCUS_PRESETS = [
  'Shared curiosity & hobbies',
  'Weekend pace & lifestyle',
  'Cooperative activities at Lantern Quay',
  'Communication & personal values',
];

export function renderDiscover(boot) {
  const activeId = boot.active_user_id;
  const candidates = boot.candidates || [];
  const convs = boot.conversations || [];
  const intros = boot.introductions || [];
  const runningCount = Object.keys(state.runningChats).length;
  const chatBadgeCount = new Set([
    ...convs.map((c) => c.conv_id),
    ...Object.keys(state.runningChats),
  ]).size;

  const activeTab = state.discoverTab === 'chats' ? 'chats' : 'browse';

  return `
    <section style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;margin-bottom:16px;">
      <div>
        <h1>Discover &amp; Wingmate AI Chats</h1>
        <p class="muted" style="margin-bottom:0;">
          Swipe through profiles one at a time. Whenever you like someone, your Wingmate AI chats with theirs behind the scenes!
        </p>
      </div>
      <div class="tab-bar" role="tablist" aria-label="Discover Views" style="margin-bottom:0;">
        <button
          type="button"
          role="tab"
          aria-selected="${activeTab === 'browse' ? 'true' : 'false'}"
          class="tab-btn ${activeTab === 'browse' ? 'active' : ''}"
          data-discover-tab="browse"
        >
          🔥 Browse Profiles
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="${activeTab === 'chats' ? 'true' : 'false'}"
          class="tab-btn ${activeTab === 'chats' ? 'active' : ''}"
          data-discover-tab="chats"
        >
          💬 Wingmate AI Chats (${chatBadgeCount})${runningCount ? ' · ⏳' : ''}
        </button>
      </div>
    </section>

    ${
      activeTab === 'browse'
        ? renderSwipeDeck(boot, activeId, candidates, convs)
        : renderChatsSection(boot, activeId, candidates, convs, intros)
    }
  `;
}

function renderSwipeDeck(boot, activeId, candidates, convs) {
  // Exclude people already swiped in this session OR already having an active chat
  const chattedIds = new Set(
    convs.map((c) => (c.user_a_id === activeId ? c.user_b_id : c.user_a_id))
  );
  const remaining = candidates.filter(
    (c) => !state.swipedIds.includes(c.user_id) && !state.runningChats[c.user_id]
  );
  const current = remaining[0];
  const nextUp = remaining[1];
  const runningEntries = Object.entries(state.runningChats);

  return `
    ${
      runningEntries.length
        ? `<div class="card card-lavender" style="padding:12px 18px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
             <span>
               ✨ <strong>${runningEntries.length} AI chat${runningEntries.length > 1 ? 's' : ''}</strong> running behind the scenes (${runningEntries
                 .map(([cid, info]) => `${escapeHtml(getFirstName(getUserLabel(boot, cid)))} ${info.turnsDone}/${info.totalTurns}`)
                 .join(', ')})
             </span>
             <button class="btn btn-sm btn-outline" data-discover-tab="chats">Open AI Chats →</button>
           </div>`
        : ''
    }

    ${
      current
        ? (() => {
            const firstName = getFirstName(current.display_name);
            const alreadyChatted = chattedIds.has(current.user_id);
            return `
              <div class="swipe-stage">
                <div class="muted" style="font-size:0.86rem;font-weight:700;">
                  Profile ${candidates.length - remaining.length + 1} of ${candidates.length} · Drag card left/right or use the buttons below
                </div>

                <div class="swipe-deck-wrap">
                  ${nextUp ? '<div class="swipe-card-behind" aria-hidden="true"></div>' : ''}
                  <article
                    class="swipe-card"
                    id="active-swipe-card"
                    data-candidate-id="${escapeHtml(current.user_id)}"
                  >
                    <div class="swipe-stamp swipe-stamp-nope" id="stamp-nope">PASS</div>
                    <div class="swipe-stamp swipe-stamp-yes" id="stamp-yes">LET'S CHAT!</div>

                    <div class="swipe-avatar-banner" style="background:linear-gradient(135deg, ${escapeHtml(
                      current.avatar_color || '#FFD89C'
                    )}33, #FFF8EF);">
                      <span>${escapeHtml(current.avatar_emoji || '✨')}</span>
                    </div>

                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
                      <h2 style="margin-bottom:0;">${escapeHtml(current.display_name)}</h2>
                      <span class="pill-badge badge-sage">18+ Approved</span>
                    </div>

                    <p style="font-size:0.95rem;margin-bottom:12px;">
                      ${escapeHtml(current.relationship_intentions || 'Open to getting to know someone naturally.')}
                    </p>

                    <div class="field-group" style="margin-bottom:10px;">
                      <strong style="font-size:0.84rem;">Interests</strong>
                      <div class="tag-list">
                        ${(current.interests || []).map((i) => `<span class="tag">${escapeHtml(i)}</span>`).join('')}
                      </div>
                    </div>

                    <div class="field-group" style="margin-bottom:10px;">
                      <strong style="font-size:0.84rem;">Favourite Shared Activities</strong>
                      <div class="tag-list">
                        ${(current.preferred_shared_activities || [])
                          .map((a) => `<span class="tag" style="background:var(--wm-sage-soft);">${escapeHtml(a)}</span>`)
                          .join('')}
                      </div>
                    </div>

                    <div class="field-group" style="margin-bottom:0;">
                      <strong style="font-size:0.84rem;">Values</strong>
                      <div class="tag-list">
                        ${(current.personal_values || [])
                          .map((v) => `<span class="tag" style="background:var(--wm-lavender-soft);">${escapeHtml(v)}</span>`)
                          .join('')}
                      </div>
                    </div>

                    ${
                      alreadyChatted
                        ? `<div style="margin-top:12px;font-size:0.82rem;" class="pill-badge badge-lavender">
                             💬 You already have a Wingmate chat with ${escapeHtml(firstName)}
                           </div>`
                        : ''
                    }
                  </article>
                </div>

                <div class="swipe-actions">
                  <button
                    type="button"
                    class="btn btn-outline"
                    id="btn-swipe-left"
                    data-candidate-id="${escapeHtml(current.user_id)}"
                  >
                    ✕ Pass (Swipe Left)
                  </button>
                  <button
                    type="button"
                    class="btn btn-primary"
                    id="btn-swipe-right"
                    data-candidate-id="${escapeHtml(current.user_id)}"
                  >
                    💘 Help me get together with ${escapeHtml(firstName)}
                  </button>
                </div>
              </div>
            `;
          })()
        : `
          <div class="card card-peach" style="text-align:center;padding:36px 24px;max-width:560px;margin:16px auto;">
            <div style="font-size:2.6rem;margin-bottom:8px;">✨</div>
            <h2>You've seen everyone in the deck!</h2>
            <p class="muted">
              Check your <strong>Wingmate AI Chats</strong> tab to see how your AI conversations are going, or browse skipped profiles again.
            </p>
            <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:14px;">
              <button class="btn btn-primary" data-discover-tab="chats">💬 Open Wingmate AI Chats →</button>
              <button class="btn btn-outline" id="btn-reset-deck">🔄 Browse Profiles Again</button>
            </div>
          </div>
        `
    }
  `;
}

function renderChatsSection(boot, activeId, candidates, convs, intros) {
  // Combine persisted conversations + any brand-new background chat not yet saved
  const runningEntries = Object.entries(state.runningChats);
  const introByConv = Object.fromEntries(intros.map((i) => [i.conv_id, i]));

  if (!convs.length && !runningEntries.length) {
    return `
      <div class="card card-peach" style="text-align:center;padding:36px 24px;">
        <div style="font-size:2.6rem;margin-bottom:8px;">💬</div>
        <h2>No Wingmate AI Chats Yet</h2>
        <p class="muted">
          Swipe right on someone in <strong>Browse Profiles</strong> (and click <strong>Help me get together with them</strong>) to kick off a live AI-to-AI chat!
        </p>
        <button class="btn btn-primary" data-discover-tab="browse">🔥 Browse Profiles →</button>
      </div>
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
            ? '🏮 Mutual Match!'
            : isBg
            ? `⏳ Chatting (${state.runningChats[pid].turnsDone}/${state.runningChats[pid].totalTurns})`
            : introForThread
            ? '✨ Intro Ready'
            : 'In Progress';

          return `
            <button
              type="button"
              class="chat-thread-pill ${isSelected ? 'active' : ''}"
              data-open-conv="${escapeHtml(c.conv_id)}"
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
            : 'Gemini Orchestrator'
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

    <section class="card" style="padding:14px 18px;margin-bottom:18px;">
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
    </section>

    <details class="isolation-box">
      <summary>🔒 Context Isolation Inspector — See what each AI can (and cannot) access</summary>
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

    <section class="grid-2" style="margin-bottom:24px;">
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
          <h3>Agent Conversation</h3>
          ${
            activeConv
              ? `<span class="pill-badge ${activeConv.mode === 'gemini' ? 'badge-live' : 'badge-simulated'}">
                   ${activeConv.mode === 'gemini' ? `Live Gemini (${escapeHtml(boot.gemini_model)})` : 'Simulated Fallback'}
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

      <div class="card card-peach">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
          <h3>Private Introduction Recommendation</h3>
          <span class="pill-badge badge-coral">No % Score · Explainable</span>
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
    </section>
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
