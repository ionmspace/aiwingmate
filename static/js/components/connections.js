import { escapeHtml, getFirstName, getPartnerUserId, getUserLabel } from '../state.js';

const NEXT_STEPS = [
  { id: 'continue_playing', title: 'Keep playing', description: 'Spend more time together at Lantern Quay.' },
  { id: 'request_messaging', title: 'Open Hooman Chat', description: 'Message and call once you both opt in.' },
  { id: 'remain_friends', title: 'Stay friends', description: 'Keep the connection friendly and low-pressure.' },
];

const CHOICES = {
  continue_playing: 'Keep playing',
  request_messaging: 'Open Hooman Chat',
  remain_friends: 'Stay friends',
  request_contact_exchange: 'Exchange contacts',
};

export function renderConnections(boot) {
  const session = boot.world_session;
  const activeId = boot.active_user_id;

  if (!session) {
    return `
      <section class="social-page connections-page" data-viewer="${escapeHtml(activeId)}" aria-labelledby="connections-title">
        <header class="social-heading">
          <h1 id="connections-title">Connections</h1>
        </header>
        <section class="social-empty connections-empty">
          <h2>No connections yet</h2>
          <p>When you and someone else both choose to meet, you’ll be able to decide what happens next here.</p>
          <button class="btn btn-primary" data-nav="discover">Explore Discover</button>
        </section>
      </section>
    `;
  }

  const partnerId = getPartnerUserId(boot);
  const consent = session.connection_consent || {};
  const myChoice = consent.choices?.[activeId];
  const partnerChoice = consent.choices?.[partnerId];
  const myCard = consent.contact_cards?.[activeId] || '';
  const partnerCard = consent.contact_cards?.[partnerId] || '';
  const myName = escapeHtml(getFirstName(getUserLabel(boot, activeId)));
  const partnerName = escapeHtml(getFirstName(getUserLabel(boot, partnerId)));
  const partner = boot.candidates?.find((candidate) => candidate.user_id === partnerId)
    || boot.demo_profiles?.[partnerId] || {};
  const count = (session.completed_activities || []).length;
  const exchanging = myChoice === 'request_contact_exchange';
  const isDemoPair = boot.auth_user?.is_demo && Boolean(boot.demo_profiles?.[partnerId]);

  return `
    <section class="social-page connections-page" data-viewer="${escapeHtml(activeId)}"
             data-visit="${escapeHtml(session.session_id)}" aria-labelledby="connections-title">
      <header class="social-heading">
        <h1 id="connections-title">Connections</h1>
        <p>Choose how you’d like to stay in touch after meeting at Lantern Quay.</p>
      </header>

      <div class="connection-overview">
        <div class="connection-pair">
          <div class="connection-avatars" aria-hidden="true">
            <span>${escapeHtml(boot.profile?.avatar_emoji || '🦊')}</span>
            <span>${escapeHtml(partner.avatar_emoji || '🦦')}</span>
          </div>
          <div>
            <h2>${myName} &amp; ${partnerName}</h2>
            <p>${count ? `${count} shared ${count === 1 ? 'activity' : 'activities'} at Lantern Quay` : 'Matched · Ready for your first activity'}</p>
          </div>
        </div>
        <div class="social-actions">
          ${consent.messaging_unlocked
            ? `<button class="btn btn-primary" data-jump-hooman-global="${escapeHtml(session.session_id)}">Open Hooman Chat</button>`
            : `<button class="btn btn-primary" data-enter-session="${escapeHtml(session.session_id)}">Visit Lantern Quay</button>`}
          ${isDemoPair && !consent.messaging_unlocked ? `<button class="btn btn-outline" data-switch-user="${escapeHtml(partnerId)}">Switch to ${partnerName}</button>` : ''}
        </div>
      </div>

      <div class="connection-grid">
        <section class="social-panel" aria-labelledby="connection-choices">
          <h2 id="connection-choices">What feels right?</h2>
          ${CHOICES[myChoice] ? `<p class="connection-choice-note">Your current choice is <strong>${CHOICES[myChoice]}</strong>.</p>` : ''}
          <div class="connection-options">
            ${NEXT_STEPS.map(({ id, title, description }) => `
              <button type="button" class="connection-option" data-consent-choice="${id}" aria-pressed="${id === myChoice}">
                <span><strong>${title}</strong><small>${description}</small></span>
                ${id === myChoice ? '<span class="connection-selected">Selected</span>' : ''}
              </button>
            `).join('')}
          </div>

          <div class="connection-contact">
            <h3>Exchange contacts</h3>
            <label for="contact-card-input">Your handle or email <span>(optional)</span></label>
            <input id="contact-card-input" class="input" type="text" maxlength="120" autocomplete="off"
                   value="${escapeHtml(myCard)}" placeholder="@handle or email" />
            <button type="button" class="btn btn-outline" data-consent-choice="request_contact_exchange"
                    aria-pressed="${exchanging}">
              ${exchanging ? 'Update contact choice' : 'I’d like to exchange'}
            </button>
          </div>
        </section>

        <div class="connection-aside">
          <section class="social-panel" aria-labelledby="shared-access">
            <h2 id="shared-access">What you can share</h2>
            <div class="connection-outcome">
              <h3>Hooman Chat</h3>
              <span class="connection-status ${consent.messaging_unlocked ? 'is-open' : ''}">
                ${consent.messaging_unlocked ? 'Open' : 'Private'}
              </span>
              <p>${consent.messaging_unlocked ? 'Both of you chose to open chat and calls.' : 'Chat opens when both of you opt in.'}</p>
              ${!consent.messaging_unlocked && partnerChoice === 'request_messaging'
                ? `<p>${partnerName} has asked to open chat.</p>` : ''}
            </div>
            <div class="connection-outcome">
              <h3>Contact details</h3>
              <span class="connection-status ${consent.contact_exchange_unlocked ? 'is-open' : ''}">
                ${consent.contact_exchange_unlocked ? 'Shared' : 'Private'}
              </span>
              ${consent.contact_exchange_unlocked ? `
                <dl>
                  <dt>${partnerName}</dt><dd>${escapeHtml(partnerCard) || 'No contact entered'}</dd>
                  <dt>You</dt><dd>${escapeHtml(myCard) || 'No contact entered'}</dd>
                </dl>
              ` : `<p>${exchanging
                ? 'Your choice is saved. Details appear only if both of you choose to share.'
                : 'Details appear only if both of you choose to share.'}</p>`}
            </div>
          </section>

          <details class="social-disclosure" id="connection-safety">
            <summary>Safety and boundaries</summary>
            <p>Blocking closes the shared session immediately.</p>
            <div class="social-actions">
              <button class="btn btn-sm btn-outline" data-consent-choice="end_connection">End connection</button>
              <button class="btn btn-sm btn-danger" data-safety="block">Block</button>
              <button class="btn btn-sm btn-outline" data-safety="report">Report</button>
            </div>
          </details>
        </div>
      </div>
    </section>
  `;
}
