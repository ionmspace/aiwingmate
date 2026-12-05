import { escapeHtml, getPartnerUserId, getUserLabel } from '../state.js';

export function renderConnections(boot) {
  const session = boot.world_session;
  const activeId = boot.active_user_id;
  const partnerId = getPartnerUserId(boot);

  if (!session) {
    return `
      <section class="card">
        <h1>Connections &amp; Consent</h1>
        <p class="muted">
          Once you mutually approve an introduction and play together in Lantern Quay, your connection choices and voluntary contact exchange controls appear here.
        </p>
        <button class="btn btn-primary" data-nav="discover">Discover Connections →</button>
      </section>
    `;
  }

  const consent = session.connection_consent || {};
  const myChoice = consent.choices?.[activeId] || 'undecided';
  const partnerChoice = consent.choices?.[partnerId] || 'undecided';
  const myCard = consent.contact_cards?.[activeId] || '';
  const partnerCard = consent.contact_cards?.[partnerId] || '';

  return `
    <section style="margin-bottom:20px;">
      <h1>Mutual Connection &amp; Contact Consent</h1>
      <p class="muted" style="margin-bottom:0;">
        A positive Heart-to-Heart response never triggers automatic contact sharing. Both participants must independently consent before private messaging or contact details unlock.
      </p>
    </section>

    <section class="grid-2">
      <div class="card">
        <h3>Your Decision (${escapeHtml(getUserLabel(boot, activeId))})</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <span class="pill-badge badge-lavender">You: ${escapeHtml(myChoice)}</span>
          <span class="pill-badge badge-sage">${escapeHtml(getUserLabel(boot, partnerId))}: ${escapeHtml(partnerChoice)}</span>
        </div>

        <div class="field-group">
          <label class="field-label" for="contact-card-input">
            Optional Contact Info (Only shared if BOTH choose "Request contact exchange")
          </label>
          <input
            id="contact-card-input"
            class="input"
            type="text"
            value="${escapeHtml(myCard)}"
            placeholder="e.g. handle@example.com or Discord username"
          />
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <button class="btn btn-outline" data-consent-choice="continue_playing">🎮 Continue playing in Lantern Quay</button>
          <button class="btn btn-secondary" data-consent-choice="request_messaging">💬 Request private messaging</button>
          <button class="btn btn-primary" data-consent-choice="request_contact_exchange">🤝 Request contact exchange</button>
          <button class="btn btn-sage" data-consent-choice="remain_friends">🌿 Remain friends</button>
          <button class="btn btn-danger" data-consent-choice="end_connection">👋 End connection</button>
        </div>
      </div>

      <div class="card card-sage">
        <h3>Shared Consent Outcomes</h3>

        <div class="field-group">
          <strong>Contact Exchange</strong>
          ${
            consent.contact_exchange_unlocked
              ? `<div style="margin-top:6px;padding:12px;background:#FFFFFF;border-radius:12px;border:1px solid var(--wm-sage);">
                   <div>🎉 Both participants consented to exchange contact info!</div>
                   <div style="margin-top:6px;"><strong>${escapeHtml(getUserLabel(boot, partnerId))}:</strong> ${escapeHtml(partnerCard || 'No card note entered yet')}</div>
                   <div><strong>You:</strong> ${escapeHtml(myCard || 'No card note entered yet')}</div>
                 </div>`
              : `<p class="muted" style="margin-top:4px;font-size:0.9rem;">
                   Locked 🔒 — both participants must independently click <strong>Request contact exchange</strong>.
                 </p>`
          }
        </div>

        <div class="field-group">
          <strong>Private Messaging</strong>
          ${
            consent.messaging_unlocked
              ? `<div style="margin-top:8px;">
                   <div style="max-height:180px;overflow-y:auto;margin-bottom:10px;">
                     ${
                       (consent.private_messages || []).length
                         ? consent.private_messages
                             .map(
                               (m) => `
                                 <div style="background:#FFFFFF;padding:8px 12px;border-radius:10px;margin-bottom:6px;border:1px solid var(--wm-border);">
                                   <strong>${escapeHtml(getUserLabel(boot, m.sender_id))}:</strong> ${escapeHtml(m.text)}
                                 </div>
                               `
                             )
                             .join('')
                         : '<p class="muted" style="font-size:0.86rem;">Messaging unlocked! Say hello below.</p>'
                     }
                   </div>
                   <div style="display:flex;gap:8px;">
                     <input id="private-msg-input" class="input" type="text" placeholder="Write a warm message..." />
                     <button class="btn btn-primary btn-sm" id="btn-send-private-msg">Send</button>
                   </div>
                 </div>`
              : `<p class="muted" style="margin-top:4px;font-size:0.9rem;">
                   Locked 🔒 — unlocks when both participants choose private messaging or contact exchange.
                 </p>`
          }
        </div>

        <hr class="divider" />
        <div>
          <strong>Safety &amp; Boundaries</strong>
          <p class="muted" style="font-size:0.85rem;margin-top:4px;">
            You can immediately block or report a session at any time without explanation.
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm btn-danger" data-safety="block">🚫 Block User</button>
            <button class="btn btn-sm btn-outline" data-safety="report">🚩 Report Concern</button>
          </div>
        </div>
      </div>
    </section>
  `;
}
