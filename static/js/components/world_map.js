import { escapeHtml, getFirstName, getUserLabel, state } from '../state.js';
import { renderBowling } from './bowling.js';
import { renderCinema } from './cinema.js';
import { renderDateWingmates } from './date_wingmates.js';
import { renderHeartToHeart } from './heart_to_heart.js';
import { renderMiniGame } from './mini_games.js';
import { renderWorkshop } from './app_workshop.js';
import { renderTypingRace } from './typing_race.js';
import { renderKayak } from './kayak.js';

const EXTRA_GAME_IDS = new Set([
  'cafe',
  'firepepper',
  'lakeside',
  'meadows',
  'stargazer',
  'pier',
  'puzzle',
  'springs',
]);

export function renderVirtualWorld(boot) {
  const session = boot.world_session;
  if (!session) {
    return `
      <section class="quay-locked">
        <div>
          <h1>Lantern Quay</h1>
          <p>Meet here once you and your partner both choose <strong>I’d like to meet</strong> on your introduction.</p>
          <button class="btn btn-primary" data-nav="discover">Go to Discover</button>
        </div>
      </section>
    `;
  }

  const prog = session.adventure_progress || { completed: 0, threshold: 2, heart_to_heart_unlocked: false };
  const pct = Math.min(100, Math.round((prog.completed / Math.max(1, prog.threshold)) * 100));
  const loc = session.location || 'quay';
  const nameA = getFirstName(getUserLabel(boot, session.user_a_id));
  const nameB = getFirstName(getUserLabel(boot, session.user_b_id));
  const partnerName = boot.active_user_id === session.user_a_id ? nameB : nameA;
  const pendingInvite = session.extra_state?.pending_invite || null;
  const walking = state.quayView === 'walk';

  return `
    <div class="world-shell">
      <div class="world-header">
        <div>
          <h1>Lantern Quay</h1>
          <p>${escapeHtml(nameA)} &amp; ${escapeHtml(nameB)} · Shared visit</p>
        </div>
        <div class="world-header-actions">
          ${
            loc !== 'quay'
              ? '<button class="btn btn-sm btn-outline" data-world-nav="quay">Back to the quay</button>'
              : `<button class="btn btn-sm btn-outline" data-quay-view="${walking ? 'map' : 'walk'}">
                   ${walking ? 'Illustrated map' : 'Walk in 3D'}
                 </button>`
          }
          ${prog.heart_to_heart_unlocked && loc !== 'heart_to_heart'
            ? '<button class="btn btn-sm btn-primary" data-world-nav="heart_to_heart">Heart-to-Heart</button>'
            : ''}
          <button class="btn btn-sm btn-outline" id="btn-exit-world">Exit session</button>
        </div>
      </div>

      ${pendingInvite ? renderInviteBanner(boot, session, pendingInvite) : ''}

      ${loc === 'heart_to_heart' ? '' : `<div class="adventure-meter">
        <div>
          <strong>${prog.heart_to_heart_unlocked
            ? `${prog.completed} activities completed together`
            : `${prog.completed} of ${prog.threshold} activities toward Heart-to-Heart`}</strong>
          <p>
            ${
              prog.heart_to_heart_unlocked
                ? 'The optional check-in is open whenever you both feel ready.'
                : 'Play any activities together to unlock the optional check-in.'
            }
          </p>
        </div>
        <div class="progress-track" role="progressbar" aria-label="Heart-to-Heart progress"
             aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
          <div class="progress-fill" style="width:${pct}%;"></div>
        </div>
      </div>`}

      ${renderDateWingmates(boot, session, partnerName)}

      ${
        loc === 'bowling'
          ? renderBowling(boot, session)
          : loc === 'cinema'
          ? renderCinema(boot, session)
          : loc === 'heart_to_heart'
          ? renderHeartToHeart(boot, session)
          : loc === 'workshop'
          ? renderWorkshop(boot, session)
          : loc === 'typing'
          ? renderTypingRace(boot, session)
          : loc === 'kayak'
          ? renderKayak(boot, session)
          : EXTRA_GAME_IDS.has(loc)
          ? renderMiniGame(boot, session, loc)
          : walking
          ? `<section class="quay-walk" id="quay-walk" data-visit="${escapeHtml(session.session_id)}"
                      data-person="${escapeHtml(boot.active_user_id)}" aria-label="Walk around Lantern Quay">
               <div class="quay-walk-loading" role="status">Lighting the lanterns…</div>
             </section>`
          : renderQuayMap(boot.locations || [], session)
      }
    </div>
  `;
}

function renderInviteBanner(boot, session, invite) {
  const activeId = boot.active_user_id;
  const inviterName = getFirstName(getUserLabel(boot, invite.invited_by));
  const inviteeName = getFirstName(getUserLabel(boot, invite.invited_to));
  const isInvitee = activeId === invite.invited_to;

  if (isInvitee) {
    return `
      <div class="quay-invitation" role="status">
        <p>${escapeHtml(inviterName)} invited you to <strong>${escapeHtml(invite.location_name)}</strong>.</p>
        <div class="world-header-actions">
          <button class="btn btn-sm btn-primary" data-invite-action="accept">
            Accept and join
          </button>
          <button class="btn btn-sm btn-outline" data-invite-action="decline">
            Suggest another spot
          </button>
        </div>
      </div>
    `;
  }

  return `
    <div class="quay-invitation" role="status">
      <p>Waiting for ${escapeHtml(inviteeName)} to join <strong>${escapeHtml(invite.location_name)}</strong>.</p>
      <div class="world-header-actions">
        <button class="btn btn-sm btn-outline" data-switch-user="${escapeHtml(invite.invited_to)}">
          Switch to ${escapeHtml(inviteeName)}
        </button>
        <button class="btn btn-sm btn-primary" data-invite-action="demo_join" data-loc-id="${escapeHtml(invite.location_id)}">
          Start in demo
        </button>
        <button class="btn btn-sm btn-outline" data-invite-action="cancel">
          Cancel
        </button>
      </div>
    </div>
  `;
}

function renderQuayMap(locations, session) {
  const pendingLoc = session.extra_state?.pending_invite?.location_id;

  return `
    <figure class="quay-map-wrap">
      <div class="quay-map-canvas">
        <img class="quay-map-art" src="/images/lantern-quay-map.jpg" width="1536" height="1024"
             alt="Lantern-lit shophouses and gardens on opposite banks of a winding river" />
        ${locations.map((loc) => {
          const id = escapeHtml(loc.id);
          const name = escapeHtml(loc.name);
          const invited = pendingLoc === loc.id;
          return `
            <a class="quay-spot ${invited ? 'is-invited' : ''}"
               href="#quay-activity-${id}" style="left:${loc.x}%;top:${loc.y}%;"
               aria-label="${name}${invited ? ', invitation pending' : ''}">
              <span class="quay-marker-orb" aria-hidden="true">${escapeHtml(loc.emoji)}</span>
              <span class="quay-marker-label" aria-hidden="true">${name}</span>
            </a>
          `;
        }).join('')}
      </div>
      <figcaption>Choose a landmark on the map or pick an activity below.</figcaption>
    </figure>

    <section class="quay-directory" aria-labelledby="quay-directory-heading">
      <h2 id="quay-directory-heading">Explore the quay</h2>
      <ul class="quay-activity-grid">
        ${locations.map((loc) => {
          const id = escapeHtml(loc.id);
          const name = escapeHtml(loc.name);
          const invited = pendingLoc === loc.id;
          return `
            <li class="quay-activity" id="quay-activity-${id}" tabindex="-1">
              <span class="quay-activity-icon" aria-hidden="true">${escapeHtml(loc.emoji)}</span>
              <div>
                <h3>${name}</h3>
                <p>${escapeHtml(loc.subtitle)}</p>
              </div>
              <button type="button" class="btn btn-sm btn-outline" data-invite-send="${id}"
                      aria-label="${invited ? `Invitation pending for ${name}` : `Invite to ${name}`}"
                      ${invited ? 'disabled' : ''}>${invited ? 'Pending' : 'Invite'}</button>
            </li>
          `;
        }).join('')}
      </ul>
    </section>
  `;
}
