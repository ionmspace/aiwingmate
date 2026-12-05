import { escapeHtml, getFirstName, getPartnerUserId, getUserLabel } from '../state.js';

const CONSENT_OPTIONS = [
  {
    id: 'continue_playing',
    icon: '🎮',
    title: 'Keep Playing',
    desc: 'Stay cosy and play more Lantern Quay games first.',
  },
  {
    id: 'request_messaging',
    icon: '💬',
    title: 'Open Hooman Chat',
    desc: 'Unlock direct messaging & voice call (with shy AI backup!).',
  },
  {
    id: 'request_contact_exchange',
    icon: '🤝',
    title: 'Exchange Contacts',
    desc: 'Unlocks Hooman Chat AND swaps handles if both consent.',
  },
  {
    id: 'remain_friends',
    icon: '🌿',
    title: 'Remain Friends',
    desc: 'Keep things warm, friendly, and low-pressure.',
  },
];

const CHOICE_LABELS = {
  undecided: 'Undecided',
  continue_playing: 'Keep Playing 🎮',
  request_messaging: 'Wants Hooman Chat 💬',
  request_contact_exchange: 'Wants Contact Exchange 🤝',
  remain_friends: 'Friends 🌿',
  end_connection: 'Ended',
};

export function renderConnections(boot) {
  const session = boot.world_session;
  const activeId = boot.active_user_id;
  const partnerId = getPartnerUserId(boot);

  if (!session) {
    return `
      <section class="card card-peach" style="text-align:center;padding:38px 24px;">
        <div style="font-size:2.6rem;margin-bottom:8px;">🤝</div>
        <h1>Connections &amp; Mutual Consent</h1>
        <p class="muted" style="max-width:500px;margin:0 auto 18px;">
          Once you mutually approve an introduction and spend time in Lantern Quay, your private messaging and voluntary contact-exchange controls live here.
        </p>
        <button class="btn btn-primary" data-nav="discover">Go to Discover →</button>
      </section>
    `;
  }

  const consent = session.connection_consent || {};
  const myChoice = consent.choices?.[activeId] || 'undecided';
  const partnerChoice = consent.choices?.[partnerId] || 'undecided';
  const myCard = consent.contact_cards?.[activeId] || '';
  const partnerCard = consent.contact_cards?.[partnerId] || '';
  const myName = getFirstName(getUserLabel(boot, activeId));
  const partnerName = getFirstName(getUserLabel(boot, partnerId));
  const partnerObj =
    (boot.candidates || []).find((c) => c.user_id === partnerId) ||
    boot.demo_profiles?.[partnerId] ||
    {};
  const activityCount = (session.completed_activities || []).length;

  return `
    <section class="match-hero-bar">
      <div style="display:flex;align-items:center;gap:14px;">
        <div style="display:flex;align-items:center;">
          <div class="agent-avatar" style="background:var(--wm-coral-soft);font-size:1.45rem;">
            ${escapeHtml(boot.profile?.avatar_emoji || '🦊')}
          </div>
          <div class="agent-avatar" style="background:var(--wm-sage-soft);font-size:1.45rem;margin-left:-10px;">
            ${escapeHtml(partnerObj.avatar_emoji || '🦦')}
          </div>
        </div>
        <div>
          <h1 style="font-size:1.45rem;margin-bottom:2px;">
            ${escapeHtml(myName)} &amp; ${escapeHtml(partnerName)}
          </h1>
          <div class="consent-steps">
            <span class="pill-badge badge-sage">1. Matched ✓</span>
            <span class="pill-badge ${activityCount > 0 ? 'badge-sage' : 'badge-peach'}">
              2. Lantern Quay (${activityCount})
            </span>
            <span class="pill-badge ${consent.messaging_unlocked ? 'badge-live' : 'badge-lavender'}">
              3. Hooman Chat ${consent.messaging_unlocked ? '✓' : '🔒'}
            </span>
            <span class="pill-badge ${consent.contact_exchange_unlocked ? 'badge-live' : 'badge-lavender'}">
              4. Contact ${consent.contact_exchange_unlocked ? '✓' : '🔒'}
            </span>
          </div>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${
          consent.messaging_unlocked
            ? `<button class="btn btn-primary" data-jump-hooman-global="${escapeHtml(session.session_id)}">
                 💬 Open Hooman Chat &amp; Call →
               </button>`
            : `<button class="btn btn-sm btn-secondary" data-switch-user="${escapeHtml(partnerId)}">
                 Switch to ${escapeHtml(partnerName)} to Consent →
               </button>`
        }
      </div>
    </section>

    <section class="grid-2">
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
          <h3 style="margin-bottom:0;">Your Comfort Level</h3>
          <span class="pill-badge badge-lavender">Mutual Double-Consent</span>
        </div>
        <p class="muted" style="font-size:0.88rem;">
          Pick what feels right for you. Nothing unlocks until <strong>both</strong> of you independently agree—a warm Heart-to-Heart never shares contact info automatically.
        </p>

        <div class="consent-grid">
          ${CONSENT_OPTIONS.map((opt) => {
            const isSelected = myChoice === opt.id;
            return `
              <button
                type="button"
                class="consent-tile ${isSelected ? 'selected' : ''}"
                data-consent-choice="${escapeHtml(opt.id)}"
              >
                <div class="consent-tile-top">
                  <span style="font-size:1.5rem;">${opt.icon}</span>
                  ${isSelected ? '<span class="pill-badge badge-coral">Selected ✓</span>' : ''}
                </div>
                <strong>${escapeHtml(opt.title)}</strong>
                <span class="muted" style="font-size:0.8rem;">${escapeHtml(opt.desc)}</span>
              </button>
            `;
          }).join('')}
        </div>

        <div style="background:var(--wm-cream);border:1px solid var(--wm-border);border-radius:14px;padding:12px 14px;margin-bottom:14px;">
          <label class="field-label" for="contact-card-input" style="font-size:0.84rem;margin-bottom:6px;">
            <span>🔐 Optional Contact Card (only revealed if BOTH choose Exchange Contacts)</span>
          </label>
          <input
            id="contact-card-input"
            class="input"
            type="text"
            value="${escapeHtml(myCard)}"
            placeholder="e.g. @handle, Discord, or email (saved when you click Exchange Contacts)"
          />
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:0.83rem;">
          <span class="pill-badge badge-lavender">You: ${escapeHtml(CHOICE_LABELS[myChoice] || myChoice)}</span>
          <span class="pill-badge badge-sage">${escapeHtml(partnerName)}: ${escapeHtml(CHOICE_LABELS[partnerChoice] || partnerChoice)}</span>
        </div>
      </div>

      <div class="card card-sage">
        <h3 style="margin-bottom:12px;">Shared Outcomes</h3>

        <div class="status-tile ${consent.messaging_unlocked ? 'unlocked' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
            <strong>💬 Discover → Hooman Chat &amp; Voice Call</strong>
            <span class="pill-badge ${consent.messaging_unlocked ? 'badge-live' : 'badge-simulated'}">
              ${consent.messaging_unlocked ? 'Unlocked ✓' : 'Locked 🔒'}
            </span>
          </div>
          ${
            consent.messaging_unlocked
              ? `<p class="muted" style="font-size:0.88rem;margin-bottom:10px;">
                   You both agreed to connect! Chat directly or start a voice call (with your AI Wingmate ready to pick up if you're shy!).
                 </p>
                 <button class="btn btn-primary btn-sm" data-jump-hooman-global="${escapeHtml(session.session_id)}">
                   💬 Open Hooman Chat with ${escapeHtml(partnerName)} →
                 </button>`
              : `<p class="muted" style="font-size:0.86rem;margin-bottom:0;">
                   Unlocks automatically and opens in <strong>Discover → Hooman Chats</strong> once both of you choose <strong>Open Hooman Chat</strong> or <strong>Exchange Contacts</strong>.
                 </p>`
          }
        </div>

        <div class="status-tile ${consent.contact_exchange_unlocked ? 'unlocked' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
            <strong>🤝 Private Contact Exchange</strong>
            <span class="pill-badge ${consent.contact_exchange_unlocked ? 'badge-live' : 'badge-simulated'}">
              ${consent.contact_exchange_unlocked ? 'Exchanged ✓' : 'Locked 🔒'}
            </span>
          </div>
          ${
            consent.contact_exchange_unlocked
              ? `<div style="font-size:0.9rem;">
                   <div><strong>${escapeHtml(partnerName)}:</strong> ${escapeHtml(partnerCard || 'Consented (no handle entered yet)')}</div>
                   <div><strong>You:</strong> ${escapeHtml(myCard || 'Consented (no handle entered yet)')}</div>
                 </div>`
              : `<p class="muted" style="font-size:0.86rem;margin-bottom:0;">
                   Kept private until both of you independently choose <strong>Exchange Contacts</strong>.
                 </p>`
          }
        </div>

        <div class="status-tile" style="margin-bottom:0;">
          <strong style="display:block;margin-bottom:4px;">🛡️ Safety &amp; Boundaries</strong>
          <p class="muted" style="font-size:0.83rem;margin-bottom:10px;">
            Leave anytime with zero pressure. Blocking immediately ends the shared session.
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm btn-outline" data-consent-choice="end_connection">👋 End Connection</button>
            <button class="btn btn-sm btn-danger" data-safety="block">🚫 Block</button>
            <button class="btn btn-sm btn-outline" data-safety="report">🚩 Report</button>
          </div>
        </div>
      </div>
    </section>
  `;
}
