import { escapeHtml, getFirstName, getPartnerUserId, getUserLabel } from '../state.js';

export function renderHeartToHeart(boot, session) {
  const heart = session.heart_to_heart;
  const viewer = boot.active_user_id;
  const partner = getPartnerUserId(boot);
  const partnerName = escapeHtml(getFirstName(getUserLabel(boot, partner)));
  const names = [session.user_a_id, session.user_b_id]
    .map((id) => escapeHtml(getFirstName(getUserLabel(boot, id))));
  const suggestions = boot.heart_to_heart_suggestions || [];
  const questions = boot.heart_to_heart_questions || [];
  const messages = heart.messages || [];
  const skipped = heart.declined_by?.includes(viewer);
  const postponed = heart.postponed_by?.includes(viewer);
  const consent = session.connection_consent || {};
  const exchanged = consent.contact_exchange_unlocked;
  const offered = consent.choices?.[viewer] === 'request_contact_exchange';
  const ownCard = escapeHtml(consent.contact_cards?.[viewer] || '');
  const theirCard = escapeHtml(consent.contact_cards?.[partner] || '');

  return `
    <section class="hth-scene" aria-labelledby="hth-heading">
      <figure class="hth-lakeside">
        <div class="hth-visual" id="hth-visual" data-visit="${escapeHtml(session.session_id)}"
             data-person="${escapeHtml(viewer)}"
             role="img" aria-label="Two avatars sitting together on a lantern-lit pier under the stars"></div>
        <figcaption>
          <span>${names.join(' &amp; ')} by the lake</span>
          <h2 id="hth-heading">Heart-to-Heart</h2>
        </figcaption>
      </figure>

      <div class="hth-panels">
        <section class="hth-panel" aria-label="Your conversation">
          <h3 class="hth-question">${escapeHtml(heart.active_question)}</h3>
          <p>Take a moment to ask each other how the evening felt.</p>

          ${messages.length ? `
            <ul class="hth-messages" aria-label="Replies">
              ${messages.map((message) => `
                <li class="hth-bubble">
                  <strong>${escapeHtml(getFirstName(getUserLabel(boot, message.sender_id)))}</strong>
                  ${message.question !== heart.active_question ? `<span>${escapeHtml(message.question)}</span>` : ''}
                  <p>${escapeHtml(message.text)}</p>
                </li>
              `).join('')}
            </ul>
          ` : ''}

          <label for="hth-reply-input">Your reply</label>
          <textarea id="hth-reply-input" class="textarea" maxlength="400" rows="3"
                    placeholder="Write in your own words"></textarea>
          <div class="hth-actions">
            <button class="btn btn-primary" id="btn-hth-send" type="button">Send reply</button>
            <button class="btn btn-outline" id="btn-hth-postpone" type="button">Answer later</button>
            <button class="btn btn-outline" id="btn-hth-decline" type="button">Skip check-in</button>
          </div>
          ${skipped || postponed ? `<p class="hth-notice" role="status">${skipped ? 'You chose to skip. You can still reply anytime.' : 'You can answer whenever you’re ready.'}</p>` : ''}

          <details class="hth-more">
            <summary>Other questions and reply ideas</summary>
            <div class="hth-actions" aria-label="Questions">
              ${questions.map((question) => `
                <button type="button" class="hth-suggestion" data-hth-question="${escapeHtml(question)}"
                        aria-pressed="${heart.active_question === question}">${escapeHtml(question)}</button>
              `).join('')}
            </div>
            <div class="hth-actions" aria-label="Reply ideas">
              ${suggestions.map((suggestion) => `
                <button type="button" class="hth-suggestion" data-hth-suggest="${escapeHtml(suggestion)}">
                  ${escapeHtml(suggestion)}
                </button>
              `).join('')}
            </div>
          </details>
        </section>

        <section class="hth-panel hth-contact" aria-labelledby="hth-contact-heading">
          <h3 id="hth-contact-heading">Exchange contacts?</h3>
          <p>Your contact details are shared only if you both choose to exchange them. You can skip the check-in and still make your own choice here.</p>

          ${exchanged ? `
            <div class="hth-exchanged" role="status">
              <strong>You both chose to share.</strong>
              <dl>
                <dt>${partnerName}</dt><dd>${theirCard || 'No contact entered'}</dd>
                <dt>You</dt><dd>${ownCard || 'No contact entered'}</dd>
              </dl>
            </div>
            <button type="button" class="btn btn-outline" data-nav="connections">Open Connections</button>
          ` : `
            <form id="hth-contact-form">
              <label for="hth-contact-input">Your handle or email <span>(optional)</span></label>
              <input id="hth-contact-input" class="input" type="text" maxlength="120"
                     value="${ownCard}" placeholder="@handle or email" autocomplete="off" />
              <div class="hth-actions">
                <button class="btn btn-primary" type="submit">${offered ? 'Update my contact' : 'I’d like to exchange'}</button>
                <button class="btn btn-outline" id="btn-hth-contact-private" type="button">
                  ${offered ? 'Withdraw my choice' : 'Keep contacts private'}
                </button>
              </div>
              ${offered ? '<p class="hth-notice" role="status">Your choice is saved. The exchange opens if you both choose it.</p>' : ''}
            </form>
          `}
        </section>
      </div>
    </section>
  `;
}
