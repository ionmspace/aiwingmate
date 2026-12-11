import { escapeHtml } from '../state.js';

export function renderDateWingmates(boot, session, partnerName) {
  const view = session.date_wingmate;
  const partner = escapeHtml(partnerName);
  if (!view) {
    if (session.location !== 'quay') return '';
    return `
      <p class="date-wingmate-intro">
        Your Wingmate tags along with ${partner}, and ${partner}’s Wingmate tags along with you.
      </p>`;
  }
  const reply = escapeHtml(view.reply);
  const shared = view.reply && view.reply === view.shared_reply;
  return `
    <section class="date-wingmate" data-visit="${escapeHtml(session.session_id)}"
             data-viewer="${escapeHtml(boot.active_user_id)}" data-round="${escapeHtml(view.round_id)}"
             aria-labelledby="date-wingmate-title">
      <div class="date-wingmate-heading">
        <h2 id="date-wingmate-title">${view.finished ? 'A moment with your Wingmate' : 'Your double date'}</h2>
        ${view.finished ? '' : `<p>${partner}’s Wingmate is here with you.</p>`}
      </div>
      ${view.finished ? `
        <p id="date-wingmate-question">${escapeHtml(view.question)}</p>
        <form class="date-wingmate-form">
          <textarea class="textarea" rows="2" maxlength="400" required
                    aria-labelledby="date-wingmate-question"
                    placeholder="Reply if you feel like it">${reply}</textarea>
          <div class="date-wingmate-actions">
            <button type="submit" class="btn btn-sm btn-outline">Save privately</button>
            ${view.reply && !shared ? `<button class="btn btn-sm btn-outline" type="button"
              data-date-wingmate-action="share">Share saved reply with ${partner}</button>` : ''}
            ${view.reply ? `<span role="status">${shared ? `Shared with ${partner}`
              : view.shared_reply ? 'Update saved privately. Your earlier reply is still shared.' : 'Saved just for you'}</span>` : ''}
          </div>
        </form>
        ${view.partner_shared_reply ? `<div class="date-wingmate-note">
          <strong>${partner} shared a reply</strong><p>${escapeHtml(view.partner_shared_reply)}</p>
        </div>` : ''}
      ` : `
        ${view.nudge ? `<div class="date-wingmate-note" role="status">
          <strong>${partner}’s Wingmate</strong><p>${escapeHtml(view.nudge)}</p>
        </div>` : ''}
        <div class="date-wingmate-actions">
          ${view.nudge_sent ? '<span role="status">Your Wingmate sent a gentle nudge.</span>' : `
            <button class="btn btn-sm btn-outline" type="button" data-date-wingmate-action="nudge"
                    aria-describedby="date-wingmate-pace">Keep it relaxed</button>
            <span id="date-wingmate-pace">Ask your Wingmate to suggest a slower pace to ${partner}.</span>
          `}
        </div>
      `}
    </section>`;
}
