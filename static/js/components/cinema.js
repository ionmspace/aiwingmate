import { aiProviderLabel, escapeHtml, getPartnerUserId, getUserLabel } from '../state.js';

export function renderCinema(boot, session) {
  const c = session.cinema_state;
  const movies = boot.cinema_movies || [];
  const activeId = boot.active_user_id;
  const partnerId = getPartnerUserId(boot);
  const myPick = c.picks?.[activeId];
  const partnerPick = c.picks?.[partnerId];
  const partnerLocked = Boolean(partnerPick?.locked);

  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <div>
          <span class="pill-badge badge-lavender">Round ${c.round} of ${c.max_rounds}</span>
          <h2 style="margin-top:6px;margin-bottom:0;">🎬 Cosy Cinema — Pick Your Flick</h2>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <span class="pill-badge ${myPick?.locked ? 'badge-sage' : 'badge-simulated'}">
            ${escapeHtml(getUserLabel(boot, activeId))}: ${myPick?.locked ? 'Locked 🔒' : 'Choosing'}
          </span>
          <span class="pill-badge ${partnerLocked ? 'badge-sage' : 'badge-simulated'}">
            ${escapeHtml(getUserLabel(boot, partnerId))}: ${partnerLocked ? 'Locked 🔒' : 'Waiting'}
          </span>
        </div>
      </div>

      <div style="background:var(--wm-peach-soft);padding:14px 18px;border-radius:14px;border:1px solid var(--wm-border);margin-bottom:14px;">
        <strong style="font-size:1.05rem;">Prompt: ${escapeHtml(c.question)}</strong>
        <p class="muted" style="margin:4px 0 0;font-size:0.86rem;">
          Selections stay hidden on the server until both players lock in. Different tastes are just new discoveries!
        </p>
      </div>

      ${
        c.revealed
          ? renderCinemaReveal(boot, session, c, movies)
          : `
            <div class="movie-grid">
              ${movies
                .map((m) => {
                  const isMine = myPick?.movie_id === m.id;
                  return `
                    <button
                      class="movie-poster ${isMine ? 'selected' : ''}"
                      data-cinema-pick="${escapeHtml(m.id)}"
                      data-actor="${escapeHtml(activeId)}"
                      ${myPick?.locked ? 'disabled' : ''}
                    >
                      <div class="poster-art" style="background:${escapeHtml(m.accent)};">
                        ${escapeHtml(m.emoji)}
                      </div>
                      <strong>${escapeHtml(m.title)}</strong>
                      <span class="pill-badge badge-lavender" style="width:fit-content;">${escapeHtml(m.genre)}</span>
                      <span class="muted" style="font-size:0.8rem;">${escapeHtml(m.tagline)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
            ${
              myPick?.locked && !partnerLocked
                ? `<div class="card card-peach" style="padding:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
                     <span>
                       Your pick is locked and hidden! Switch persona in the top bar (or open a second tab) for <strong>${escapeHtml(
                         getUserLabel(boot, partnerId)
                       )}</strong> to lock theirs.
                     </span>
                   </div>`
                : ''
            }
          `
      }
    </div>
  `;
}

function renderCinemaReveal(boot, session, c, movies) {
  const byId = Object.fromEntries(movies.map((m) => [m.id, m]));
  const pickA = byId[c.picks?.[session.user_a_id]?.movie_id];
  const pickB = byId[c.picks?.[session.user_b_id]?.movie_id];
  const nameA = getUserLabel(boot, session.user_a_id);
  const nameB = getUserLabel(boot, session.user_b_id);

  return `
    <div style="text-align:center;padding:12px 0 18px;">
      <span class="pill-badge ${c.match_result === "It's a match!" ? 'badge-sage' : 'badge-peach'}" style="font-size:0.95rem;padding:6px 16px;">
        ${escapeHtml(c.match_result)}
      </span>
    </div>
    <div class="grid-2" style="margin-bottom:18px;">
      <div class="card card-peach">
        <div class="muted" style="font-size:0.84rem;">🦊 ${escapeHtml(nameA)} picked</div>
        <h3 style="margin-top:4px;">${escapeHtml(pickA?.emoji || '🎬')} ${escapeHtml(pickA?.title || '')}</h3>
        <div class="pill-badge badge-lavender">${escapeHtml(pickA?.genre || '')}</div>
      </div>
      <div class="card card-sage">
        <div class="muted" style="font-size:0.84rem;">🦦 ${escapeHtml(nameB)} picked</div>
        <h3 style="margin-top:4px;">${escapeHtml(pickB?.emoji || '🎬')} ${escapeHtml(pickB?.title || '')}</h3>
        <div class="pill-badge badge-lavender">${escapeHtml(pickB?.genre || '')}</div>
      </div>
    </div>
    <div class="card card-lavender" style="margin-bottom:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong>💬 Conversation Prompt</strong>
        <span class="pill-badge ${aiProviderLabel(c.prompt_source) ? 'badge-live' : 'badge-simulated'}">
          ${aiProviderLabel(c.prompt_source) ? `${aiProviderLabel(c.prompt_source)} Prompt` : 'Simulated Fallback'}
        </span>
      </div>
      <p style="margin-bottom:0;font-size:1rem;">${escapeHtml(c.discussion_prompt)}</p>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      <button class="btn btn-primary" id="btn-cinema-next">Next Cinema Question →</button>
      <button class="btn btn-outline" data-world-nav="quay">Back to Lantern Quay</button>
    </div>
  `;
}
