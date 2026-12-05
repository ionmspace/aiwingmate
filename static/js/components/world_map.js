import { escapeHtml, getFirstName, getUserLabel } from '../state.js';
import { renderBowling } from './bowling.js';
import { renderCinema } from './cinema.js';
import { renderHeartToHeart } from './heart_to_heart.js';
import { renderMiniGame } from './mini_games.js';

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
      <section class="card card-peach" style="text-align:center;padding:40px 24px;">
        <div style="font-size:2.8rem;margin-bottom:10px;">🏮🔒</div>
        <h2>Lantern Quay Awaits Mutual Approval</h2>
        <p class="muted" style="max-width:520px;margin:0 auto 20px;">
          Wingmate only creates a shared virtual world session after both humans independently review their AI introduction and choose <strong>I'd like to meet</strong>.
        </p>
        <button class="btn btn-primary" data-nav="discover">Go to Discover →</button>
      </section>
    `;
  }

  const prog = session.adventure_progress || { completed: 0, threshold: 2, heart_to_heart_unlocked: false };
  const pct = Math.min(100, Math.round((prog.completed / Math.max(1, prog.threshold)) * 100));
  const loc = session.location || 'quay';
  const nameA = getUserLabel(boot, session.user_a_id);
  const nameB = getUserLabel(boot, session.user_b_id);
  const pendingInvite = session.extra_state?.pending_invite || null;

  return `
    <div class="world-shell">
      <div class="world-header">
        <div>
          <span class="pill-badge badge-sage">Environment B · Lantern Quay · All 10 Spots Playable!</span>
          <h1 style="margin-top:6px;margin-bottom:2px;">Lantern Quay</h1>
          <p class="muted" style="margin-bottom:0;">
            🦊 ${escapeHtml(nameA)} &amp; 🦦 ${escapeHtml(nameB)} · Either person can pick a game to invite the other!
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            loc !== 'quay'
              ? `<button class="btn btn-sm btn-outline" data-world-nav="quay">🗺️ Back to Quay Map</button>`
              : ''
          }
          <button
            class="btn btn-sm ${prog.heart_to_heart_unlocked ? 'btn-primary' : 'btn-outline'}"
            data-world-nav="heart_to_heart"
            ${prog.heart_to_heart_unlocked ? '' : 'disabled'}
          >
            💫 Heart-to-Heart ${prog.heart_to_heart_unlocked ? '' : '🔒'}
          </button>
          <button class="btn btn-sm btn-danger" id="btn-exit-world">Exit Session</button>
        </div>
      </div>

      ${pendingInvite ? renderInviteBanner(boot, session, pendingInvite) : ''}

      <div class="adventure-meter">
        <div>
          <strong>Your shared adventure — ${prog.completed} of ${prog.threshold} activities completed</strong>
          <div class="muted" style="font-size:0.84rem;">
            ${
              prog.heart_to_heart_unlocked
                ? '✨ Optional Heart-to-Heart lakeside check-in is now unlocked whenever you both feel ready.'
                : 'Complete any cooperative Lantern Quay games together to unlock the optional Heart-to-Heart check-in.'
            }
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="progress-track" aria-label="Shared adventure progress">
            <div class="progress-fill" style="width:${pct}%;"></div>
          </div>
          ${
            prog.heart_to_heart_unlocked
              ? `<button class="btn btn-sm btn-primary" data-world-nav="heart_to_heart">Open Heart-to-Heart →</button>`
              : ''
          }
        </div>
      </div>

      ${
        loc === 'bowling'
          ? renderBowling(boot, session)
          : loc === 'cinema'
          ? renderCinema(boot, session)
          : loc === 'heart_to_heart'
          ? renderHeartToHeart(boot, session)
          : EXTRA_GAME_IDS.has(loc)
          ? renderMiniGame(boot, session, loc)
          : renderQuayMap(boot, session)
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
      <div class="card card-peach" style="padding:14px 18px;margin-bottom:14px;border:2px solid var(--wm-coral-strong);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
        <div>
          <span class="pill-badge badge-coral">💌 Game Date Invite!</span>
          <div style="font-weight:700;margin-top:4px;">
            ${escapeHtml(inviterName)} invited you to play at ${escapeHtml(invite.location_emoji)} <strong>${escapeHtml(invite.location_name)}</strong>!
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-primary" data-invite-action="accept">
            ✅ Accept &amp; Join Together
          </button>
          <button class="btn btn-sm btn-outline" data-invite-action="decline">
            💬 Suggest Another Spot
          </button>
        </div>
      </div>
    `;
  }

  return `
    <div class="card card-lavender" style="padding:14px 18px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
      <div>
        <span class="pill-badge badge-lavender">⏳ Invite Sent</span>
        <div style="font-weight:700;margin-top:4px;">
          Invited ${escapeHtml(inviteeName)} to ${escapeHtml(invite.location_emoji)} <strong>${escapeHtml(invite.location_name)}</strong> — waiting for them to join!
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-secondary" data-switch-user="${escapeHtml(invite.invited_to)}">
          Switch to ${escapeHtml(inviteeName)} to Accept →
        </button>
        <button class="btn btn-sm btn-sage" data-invite-action="demo_join" data-loc-id="${escapeHtml(invite.location_id)}">
          ⚡ Start Now (Local Demo)
        </button>
        <button class="btn btn-sm btn-outline" data-invite-action="cancel">
          Cancel
        </button>
      </div>
    </div>
  `;
}

function renderQuayMap(boot, session) {
  const locations = boot.locations || [];
  const nameA = getFirstName(getUserLabel(boot, session.user_a_id));
  const nameB = getFirstName(getUserLabel(boot, session.user_b_id));
  const pendingLoc = session.extra_state?.pending_invite?.location_id;

  return `
    <div class="quay-map-wrap" id="quay-map-wrap">
      <div class="quay-map-canvas">
        <svg class="quay-map-svg" viewBox="0 0 1000 580" role="img" aria-label="Illustrated Clarke Quay Inspired Lantern Quay Map">
          <defs>
            <!-- Golden-hour to warm twilight sky -->
            <linearGradient id="cqSkyGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#28254A" />
              <stop offset="32%" stop-color="#534272" />
              <stop offset="68%" stop-color="#B96F7E" />
              <stop offset="100%" stop-color="#F8C699" />
            </linearGradient>

            <!-- Luminous Singapore River twilight water -->
            <linearGradient id="cqRiverGrad" x1="0" y1="0" x2="1" y2="0.6">
              <stop offset="0%" stop-color="#193E58" />
              <stop offset="35%" stop-color="#1F516E" />
              <stop offset="65%" stop-color="#1B4664" />
              <stop offset="100%" stop-color="#16354E" />
            </linearGradient>

            <!-- Cobblestone promenade & quay paving -->
            <linearGradient id="cqQuayStone" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#F0DAC0" />
              <stop offset="60%" stop-color="#E5C8A8" />
              <stop offset="100%" stop-color="#D4AF89" />
            </linearGradient>

            <!-- Timber riverside boardwalk -->
            <linearGradient id="cqBoardwalk" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#C89364" />
              <stop offset="100%" stop-color="#9A6840" />
            </linearGradient>

            <!-- South bank tropical parklands -->
            <linearGradient id="cqSouthPark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#487D64" />
              <stop offset="55%" stop-color="#3B6B56" />
              <stop offset="100%" stop-color="#2D5546" />
            </linearGradient>

            <!-- Fort Canning hillside -->
            <linearGradient id="cqHillGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#3E6B5C" />
              <stop offset="100%" stop-color="#2E5449" />
            </linearGradient>

            <!-- Iconic Clarke Quay translucent ETFE umbrella canopies -->
            <radialGradient id="canopyCyan" cx="50%" cy="40%" r="60%">
              <stop offset="0%" stop-color="#E8FFFF" stop-opacity="0.92" />
              <stop offset="55%" stop-color="#8FE3EC" stop-opacity="0.72" />
              <stop offset="100%" stop-color="#4CB4C7" stop-opacity="0.55" />
            </radialGradient>
            <radialGradient id="canopyRose" cx="50%" cy="40%" r="60%">
              <stop offset="0%" stop-color="#FFF2F6" stop-opacity="0.92" />
              <stop offset="55%" stop-color="#F7A8C4" stop-opacity="0.72" />
              <stop offset="100%" stop-color="#C97BA8" stop-opacity="0.54" />
            </radialGradient>
            <radialGradient id="canopyGold" cx="50%" cy="40%" r="60%">
              <stop offset="0%" stop-color="#FFFDF0" stop-opacity="0.92" />
              <stop offset="55%" stop-color="#FFE09C" stop-opacity="0.74" />
              <stop offset="100%" stop-color="#E7A76A" stop-opacity="0.55" />
            </radialGradient>

            <!-- Warm lantern halo -->
            <radialGradient id="lanternGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#FFE599" stop-opacity="0.9" />
              <stop offset="50%" stop-color="#FF9B6A" stop-opacity="0.38" />
              <stop offset="100%" stop-color="#FF786B" stop-opacity="0" />
            </radialGradient>

            <!-- Fountain cyan glow -->
            <radialGradient id="fountainGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#D7FFFF" stop-opacity="0.95" />
              <stop offset="60%" stop-color="#7FDCE6" stop-opacity="0.65" />
              <stop offset="100%" stop-color="#3E97B0" stop-opacity="0" />
            </radialGradient>

            <!-- Lotus pond gradient -->
            <radialGradient id="lotusPondGrad" cx="50%" cy="45%" r="55%">
              <stop offset="0%" stop-color="#2D7B8A" />
              <stop offset="65%" stop-color="#1E556B" />
              <stop offset="100%" stop-color="#153B4F" />
            </radialGradient>

            <!-- Soft drop shadow for buildings -->
            <filter id="softShadow" x="-12%" y="-12%" width="124%" height="130%">
              <feDropShadow dx="0" dy="4" stdDeviation="3.5" flood-color="#221933" flood-opacity="0.28" />
            </filter>
          </defs>

          <!-- 1. TWILIGHT SKY, STARS, CRESCENT MOON & DISTANT SINGAPORE SKYLINE -->
          <rect width="1000" height="190" fill="url(#cqSkyGrad)" />

          <!-- Subtle twilight clouds -->
          <g opacity="0.22" fill="#FFE6CC">
            <ellipse cx="180" cy="64" rx="85" ry="16" />
            <ellipse cx="220" cy="58" rx="52" ry="12" />
            <ellipse cx="810" cy="52" rx="92" ry="15" />
            <ellipse cx="760" cy="60" rx="50" ry="11" />
          </g>

          <!-- Twinkling stars & crescent moon -->
          <g class="cq-stars" fill="#FFF7D6">
            <circle cx="92" cy="26" r="1.6" />
            <circle cx="155" cy="42" r="1.2" />
            <circle cx="290" cy="22" r="1.5" />
            <circle cx="445" cy="30" r="1.3" />
            <circle cx="565" cy="18" r="1.8" />
            <circle cx="615" cy="36" r="1.4" />
            <circle cx="678" cy="22" r="2.0" />
            <circle cx="725" cy="38" r="1.3" />
            <circle cx="885" cy="24" r="1.6" />
            <circle cx="942" cy="40" r="1.3" />
          </g>
          <path d="M 918 28 A 14 14 0 1 0 936 46 A 11 11 0 1 1 918 28 Z" fill="#FFEBB7" opacity="0.92" />

          <!-- Distant skyline silhouette -->
          <g fill="#3E335E" opacity="0.58">
            <rect x="24" y="88" width="26" height="58" rx="2" />
            <rect x="56" y="72" width="22" height="74" rx="2" />
            <rect x="84" y="96" width="32" height="50" rx="2" />
            <rect x="122" y="80" width="24" height="66" rx="2" />
            <rect x="242" y="84" width="28" height="62" rx="2" />
            <rect x="276" y="66" width="22" height="80" rx="2" />
            <rect x="304" y="92" width="30" height="54" rx="2" />
            <rect x="752" y="78" width="24" height="68" rx="2" />
            <rect x="782" y="62" width="28" height="84" rx="2" />
            <rect x="816" y="82" width="26" height="64" rx="2" />
            <rect x="848" y="68" width="20" height="78" rx="2" />
            <rect x="876" y="88" width="34" height="58" rx="2" />
            <rect x="920" y="74" width="28" height="72" rx="2" />
          </g>
          <!-- Tiny glowing skyline windows -->
          <g fill="#FFDFA6" opacity="0.5">
            <rect x="62" y="82" width="3" height="3" /><rect x="69" y="82" width="3" height="3" />
            <rect x="62" y="92" width="3" height="3" /><rect x="69" y="98" width="3" height="3" />
            <rect x="282" y="76" width="3" height="3" /><rect x="289" y="84" width="3" height="3" />
            <rect x="790" y="72" width="3" height="3" /><rect x="798" y="72" width="3" height="3" />
            <rect x="790" y="82" width="3" height="3" /><rect x="798" y="90" width="3" height="3" />
            <rect x="854" y="78" width="3" height="3" /><rect x="928" y="84" width="3" height="3" />
          </g>

          <!-- 2. FORT CANNING TERRACED HILLSIDE & STARGAZER HILL PAVILION -->
          <path d="M 0 132 Q 160 98 330 124 Q 490 92 645 72 Q 815 95 1000 128 L 1000 185 L 0 185 Z" fill="url(#cqHillGrad)" />
          <path d="M 480 148 Q 640 88 800 145 L 800 175 L 480 175 Z" fill="#4C7D66" opacity="0.85" />
          <!-- Hilltop stone stairway & Stargazer Pavilion -->
          <g transform="translate(640, 82)" filter="url(#softShadow)">
            <ellipse cx="0" cy="18" rx="44" ry="12" fill="#C9B79C" opacity="0.9" />
            <rect x="-24" y="-4" width="48" height="20" rx="4" fill="#F2DEC2" stroke="#8C6D52" stroke-width="1.5" />
            <path d="M -34 -3 Q 0 -24 34 -3 Z" fill="#C75C4A" stroke="#7E352A" stroke-width="1.5" />
            <circle cx="0" cy="-16" r="3.5" fill="#FFE08C" />
            <rect x="-7" y="2" width="14" height="14" rx="7" fill="#FFE196" />
            <circle cx="0" cy="6" r="18" fill="url(#lanternGlow)" />
          </g>
          <!-- Winding steps down from Stargazer Hill -->
          <path d="M 618 102 Q 590 122 578 144" stroke="#E8D4B7" stroke-width="10" fill="none" stroke-dasharray="4 4" stroke-linecap="round" opacity="0.85" />

          <!-- 3. NORTH BANK CLARKE QUAY COBBLESTONE PROMENADE -->
          <path d="M 0 146 Q 260 130 515 138 Q 765 132 1000 150 L 1000 342 Q 770 326 520 344 Q 250 356 0 338 Z" fill="url(#cqQuayStone)" />

          <!-- Warm cobblestone pedestrian lanes connecting all blocks -->
          <path d="M 110 264 Q 315 278 525 256 Q 745 276 920 266" stroke="#FAF0E1" stroke-width="26" fill="none" stroke-linecap="round" opacity="0.72" />
          <path d="M 420 156 Q 485 204 525 252" stroke="#FAF0E1" stroke-width="22" fill="none" stroke-linecap="round" opacity="0.72" />
          <path d="M 695 215 Q 610 240 525 252" stroke="#FAF0E1" stroke-width="20" fill="none" stroke-linecap="round" opacity="0.7" />
          <path d="M 525 252 L 515 344" stroke="#FAF0E1" stroke-width="30" fill="none" stroke-linecap="round" opacity="0.82" />

          <!-- Central Fountain Square radial paving -->
          <g transform="translate(525, 252)">
            <ellipse cx="0" cy="0" rx="84" ry="44" fill="#F8E7CF" stroke="#D5B28C" stroke-width="2" />
            <ellipse cx="0" cy="0" rx="64" ry="32" fill="none" stroke="#E0C09D" stroke-width="1.5" stroke-dasharray="6 5" />
            <!-- Glowing Clarke Quay Fountain -->
            <ellipse cx="0" cy="-2" rx="34" ry="17" fill="url(#fountainGlow)" class="cq-pulse-soft" />
            <ellipse cx="0" cy="-2" rx="22" ry="11" fill="#8AE0EA" stroke="#E9F9FA" stroke-width="2" />
            <ellipse cx="0" cy="-2" rx="10" ry="5" fill="#DFFFFF" />
          </g>

          <!-- 4. ICONIC COLOURFUL CLARKE QUAY HERITAGE SHOPHOUSE BLOCKS -->

          <!-- BLOCK A: West Entertainment Warehouse (Bowling Alley) -->
          <g transform="translate(76, 152)" filter="url(#softShadow)">
            <!-- Shophouse 1 (Coral-terracotta) -->
            <rect x="0" y="24" width="54" height="66" rx="3" fill="#E97D6E" stroke="#7E3B35" stroke-width="1.5" />
            <polygon points="-4,26 27,2 58,26" fill="#C44E3D" stroke="#7A2D22" stroke-width="1.5" />
            <rect x="10" y="36" width="12" height="16" rx="2" fill="#FFE6A3" />
            <rect x="32" y="36" width="12" height="16" rx="2" fill="#FFE6A3" />
            <path d="M 10 90 L 10 70 A 7 7 0 0 1 24 70 L 24 90 Z" fill="#5A2A27" />
            <path d="M 30 90 L 30 70 A 7 7 0 0 1 44 70 L 44 90 Z" fill="#FFE19A" />

            <!-- Shophouse 2 (Warm Golden Ochre - Main Bowling Warehouse) -->
            <rect x="54" y="16" width="66" height="74" rx="3" fill="#F2BE6E" stroke="#8A5E28" stroke-width="1.5" />
            <polygon points="50,18 87,-6 124,18" fill="#B84B39" stroke="#782E22" stroke-width="1.5" />
            <rect x="64" y="28" width="13" height="18" rx="6" fill="#FFF0BD" />
            <rect x="81" y="28" width="13" height="18" rx="6" fill="#FFF0BD" />
            <rect x="98" y="28" width="13" height="18" rx="6" fill="#FFF0BD" />
            <path d="M 65 90 L 65 66 A 10 10 0 0 1 85 66 L 85 90 Z" fill="#FFDC8C" />
            <path d="M 91 90 L 91 66 A 10 10 0 0 1 111 66 L 111 90 Z" fill="#5F3B20" />
            <!-- Glowing neon-style bowling sign -->
            <rect x="66" y="52" width="42" height="9" rx="4" fill="#36284F" />
            <circle cx="74" cy="56.5" r="2.3" fill="#FF847C" />
            <circle cx="87" cy="56.5" r="2.3" fill="#FFE082" />
            <circle cx="100" cy="56.5" r="2.3" fill="#8CE6EA" />

            <!-- Shophouse 3 (Soft Aqua-Mint Wing) -->
            <rect x="120" y="28" width="46" height="62" rx="3" fill="#7AC2B4" stroke="#366E64" stroke-width="1.5" />
            <polygon points="116,30 143,10 170,30" fill="#C95944" stroke="#7C3224" stroke-width="1.5" />
            <rect x="129" y="40" width="11" height="15" rx="2" fill="#FFF0C2" />
            <rect x="146" y="40" width="11" height="15" rx="2" fill="#FFF0C2" />
            <path d="M 134 90 L 134 70 A 9 9 0 0 1 152 70 L 152 90 Z" fill="#FFE6A8" />
          </g>

          <!-- BLOCK B: Upper Lantern Lane Shophouses (Little Café) -->
          <g transform="translate(348, 102)" filter="url(#softShadow)">
            <!-- Peranakan Sky-Blue Shophouse -->
            <rect x="0" y="18" width="60" height="58" rx="3" fill="#82B9D4" stroke="#37627A" stroke-width="1.5" />
            <polygon points="-4,20 30,0 64,20" fill="#CC5C47" stroke="#7D3225" stroke-width="1.5" />
            <rect x="10" y="28" width="13" height="15" rx="2" fill="#FFF2C6" />
            <rect x="37" y="28" width="13" height="15" rx="2" fill="#FFF2C6" />
            <!-- Café striped awning -->
            <path d="M 2 50 L 58 50 L 62 60 L -2 60 Z" fill="#E86A5B" />
            <path d="M 10 50 L 18 50 L 19 60 L 9 60 Z M 26 50 L 34 50 L 35 60 L 25 60 Z M 42 50 L 50 50 L 51 60 L 41 60 Z" fill="#FFF7EB" />
            <rect x="22" y="60" width="16" height="16" fill="#FFE39B" />

            <!-- Butter-Yellow Corner Shophouse -->
            <rect x="60" y="12" width="64" height="64" rx="3" fill="#F8D98E" stroke="#8C6B2C" stroke-width="1.5" />
            <polygon points="56,14 92,-4 128,14" fill="#BA4F3D" stroke="#782E22" stroke-width="1.5" />
            <rect x="70" y="24" width="13" height="16" rx="6" fill="#FFF3C8" />
            <rect x="88" y="24" width="13" height="16" rx="6" fill="#FFF3C8" />
            <rect x="105" y="24" width="11" height="16" rx="5" fill="#FFF3C8" />
            <!-- Outdoor café bistro tables -->
            <circle cx="80" cy="84" r="6" fill="#FFF6E8" stroke="#9B6E47" stroke-width="1.3" />
            <circle cx="102" cy="84" r="6" fill="#FFF6E8" stroke="#9B6E47" stroke-width="1.3" />
            <circle cx="80" cy="84" r="2" fill="#FFAF5F" />
            <circle cx="102" cy="84" r="2" fill="#FFAF5F" />
          </g>

          <!-- BLOCK C: Mint & Lavender Heritage Courtyard (Puzzle Cottage) -->
          <g transform="translate(248, 224)" filter="url(#softShadow)">
            <rect x="0" y="18" width="54" height="56" rx="3" fill="#82C4B0" stroke="#366E5E" stroke-width="1.5" />
            <polygon points="-4,20 27,1 58,20" fill="#B94E3E" stroke="#742C22" stroke-width="1.5" />
            <rect x="9" y="29" width="13" height="16" rx="2" fill="#FFF0BE" />
            <rect x="32" y="29" width="13" height="16" rx="2" fill="#FFF0BE" />
            <path d="M 18 74 L 18 55 A 9 9 0 0 1 36 55 L 36 74 Z" fill="#FFE095" />

            <rect x="54" y="12" width="58" height="62" rx="3" fill="#B19ED8" stroke="#574580" stroke-width="1.5" />
            <polygon points="50,14 83,-4 116,14" fill="#D1644B" stroke="#7F3524" stroke-width="1.5" />
            <rect x="64" y="24" width="14" height="16" rx="7" fill="#FFF2C6" />
            <rect x="86" y="24" width="14" height="16" rx="7" fill="#FFF2C6" />
            <path d="M 73 74 L 73 53 A 10 10 0 0 1 93 53 L 93 74 Z" fill="#4E396D" />
            <circle cx="83" cy="54" r="4" fill="#FFE391" />
          </g>

          <!-- BLOCK D: East Shophouse Arcade & Boutique Theatre (Cosy Cinema) -->
          <g transform="translate(704, 134)" filter="url(#softShadow)">
            <!-- Plum Boutique Shophouse -->
            <rect x="0" y="18" width="54" height="66" rx="3" fill="#9E82BD" stroke="#4D3A69" stroke-width="1.5" />
            <polygon points="-4,20 27,0 58,20" fill="#C45340" stroke="#782E22" stroke-width="1.5" />
            <rect x="10" y="30" width="12" height="16" rx="2" fill="#FFF0BE" />
            <rect x="32" y="30" width="12" height="16" rx="2" fill="#FFF0BE" />
            <path d="M 16 84 L 16 62 A 11 11 0 0 1 38 62 L 38 84 Z" fill="#FFE39D" />

            <!-- Peach-Coral Heritage Cinema Theatre -->
            <rect x="54" y="10" width="76" height="74" rx="4" fill="#F29E88" stroke="#8A4234" stroke-width="1.5" />
            <path d="M 50 12 Q 92 -12 134 12 Z" fill="#BA4A38" stroke="#752A1E" stroke-width="1.5" />
            <!-- Illuminated Cinema Marquee -->
            <rect x="62" y="24" width="60" height="16" rx="4" fill="#2C2342" stroke="#FFD68A" stroke-width="1.6" />
            <g fill="#FFE499">
              <circle cx="69" cy="32" r="2" /><circle cx="78" cy="32" r="2" /><circle cx="87" cy="32" r="2" />
              <circle cx="96" cy="32" r="2" /><circle cx="105" cy="32" r="2" /><circle cx="114" cy="32" r="2" />
            </g>
            <path d="M 74 84 L 74 56 A 18 16 0 0 1 110 56 L 110 84 Z" fill="#462F4E" />
            <path d="M 80 84 L 80 60 A 12 11 0 0 1 104 60 L 104 84 Z" fill="#FFE296" />

            <!-- Cream End Shophouse -->
            <rect x="130" y="24" width="44" height="60" rx="3" fill="#F5DFB0" stroke="#8C6D3E" stroke-width="1.5" />
            <polygon points="126,26 152,8 178,26" fill="#C75844" stroke="#7A3024" stroke-width="1.5" />
            <rect x="139" y="36" width="10" height="15" rx="2" fill="#FFF4CC" />
            <rect x="155" y="36" width="10" height="15" rx="2" fill="#FFF4CC" />
          </g>

          <!-- BLOCK E: East Riverfront Satay & Alfresco Promenade (Firepepper Patch) -->
          <g transform="translate(772, 248)" filter="url(#softShadow)">
            <!-- Warm timber dining deck -->
            <rect x="0" y="22" width="166" height="50" rx="8" fill="#C98D59" stroke="#85532E" stroke-width="1.5" />
            <!-- Glowing satay / BBQ pavilion stall -->
            <rect x="52" y="8" width="66" height="36" rx="4" fill="#E36D59" stroke="#7A2E24" stroke-width="1.5" />
            <polygon points="46,10 85,-6 124,10" fill="#9E3728" stroke="#632018" stroke-width="1.5" />
            <rect x="62" y="20" width="46" height="16" rx="3" fill="#FFE08C" />
            <circle cx="85" cy="28" r="22" fill="url(#lanternGlow)" />
            <!-- Alfresco riverside dining umbrellas -->
            <g transform="translate(26, 48)">
              <circle cx="0" cy="0" r="14" fill="#FF8674" stroke="#FFF4E6" stroke-width="1.6" />
              <circle cx="0" cy="0" r="3" fill="#FFF4E6" />
            </g>
            <g transform="translate(138, 48)">
              <circle cx="0" cy="0" r="14" fill="#FFD37E" stroke="#FFF4E6" stroke-width="1.6" />
              <circle cx="0" cy="0" r="3" fill="#FFF4E6" />
            </g>
            <g transform="translate(114, 56)">
              <circle cx="0" cy="0" r="11" fill="#7ED3D8" stroke="#FFF4E6" stroke-width="1.5" />
              <circle cx="0" cy="0" r="2.5" fill="#FFF4E6" />
            </g>
          </g>

          <!-- 5. ICONIC CLARKE QUAY TRANSLUCENT ETFE UMBRELLA CANOPIES -->
          <!-- Signature sculpted shade canopies curving over the central lanes & fountain square -->
          <g class="cq-canopies">
            <!-- Left-Center Pearly-Cyan Angel-Wing Canopy -->
            <g transform="translate(432, 212)">
              <path d="M -58 8 Q -42 -26 0 -22 Q 42 -26 58 8 Q 28 24 0 18 Q -28 24 -58 8 Z" fill="url(#canopyCyan)" stroke="#E6FFFF" stroke-width="1.8" />
              <path d="M 0 -22 L 0 18 M -34 -14 L -18 19 M 34 -14 L 18 19 M -58 8 Q 0 -4 58 8" stroke="#FFFFFF" stroke-width="1" opacity="0.65" fill="none" />
              <circle cx="0" cy="-2" r="4" fill="#FFFFFF" opacity="0.9" />
            </g>
            <!-- Right-Center Rose-Lavender Umbrella Canopy -->
            <g transform="translate(618, 224)">
              <path d="M -60 8 Q -42 -26 0 -22 Q 42 -26 60 8 Q 28 24 0 18 Q -28 24 -60 8 Z" fill="url(#canopyRose)" stroke="#FFF2F8" stroke-width="1.8" />
              <path d="M 0 -22 L 0 18 M -36 -14 L -18 19 M 36 -14 L 18 19 M -60 8 Q 0 -4 60 8" stroke="#FFFFFF" stroke-width="1" opacity="0.65" fill="none" />
              <circle cx="0" cy="-2" r="4" fill="#FFFFFF" opacity="0.9" />
            </g>
            <!-- Central Warm-Gold Canopy Arch -->
            <g transform="translate(526, 174)">
              <path d="M -54 6 Q -36 -22 0 -18 Q 36 -22 54 6 Q 26 20 0 15 Q -26 20 -54 6 Z" fill="url(#canopyGold)" stroke="#FFFDF2" stroke-width="1.8" />
              <path d="M 0 -18 L 0 15 M -30 -11 L -14 16 M 30 -11 L 14 16 M -54 6 Q 0 -3 54 6" stroke="#FFFFFF" stroke-width="1" opacity="0.65" fill="none" />
              <circle cx="0" cy="-1" r="3.5" fill="#FFFFFF" opacity="0.9" />
            </g>
          </g>

          <!-- 6. WATERFRONT BOARDWALK, STONE QUAY WALL & STRING LANTERNS -->
          <path d="M 0 322 Q 250 338 520 328 Q 770 314 1000 328 L 1000 348 Q 770 334 520 348 Q 250 358 0 342 Z" fill="url(#cqBoardwalk)" stroke="#7E5231" stroke-width="1.2" />

          <!-- Overhead lantern garlands draped along the north quay & lanes -->
          <g class="cq-lanterns">
            <path d="M 22 316 Q 130 336 245 322 Q 355 340 462 324" stroke="#6E4438" stroke-width="1.2" fill="none" opacity="0.7" />
            <path d="M 570 324 Q 685 338 790 318 Q 890 334 985 320" stroke="#6E4438" stroke-width="1.2" fill="none" opacity="0.7" />
            <path d="M 215 244 Q 310 264 388 228" stroke="#6E4438" stroke-width="1.1" fill="none" opacity="0.65" />
            <path d="M 655 232 Q 725 256 785 240" stroke="#6E4438" stroke-width="1.1" fill="none" opacity="0.65" />

            <!-- Glowing waterfront lanterns -->
            <g>
              <circle cx="65" cy="324" r="12" fill="url(#lanternGlow)" /><circle cx="65" cy="324" r="4.2" fill="#FF755E" />
              <circle cx="132" cy="331" r="12" fill="url(#lanternGlow)" /><circle cx="132" cy="331" r="4.2" fill="#FFD166" />
              <circle cx="198" cy="327" r="12" fill="url(#lanternGlow)" /><circle cx="198" cy="327" r="4.2" fill="#FF755E" />
              <circle cx="298" cy="331" r="12" fill="url(#lanternGlow)" /><circle cx="298" cy="331" r="4.2" fill="#FFD166" />
              <circle cx="368" cy="334" r="12" fill="url(#lanternGlow)" /><circle cx="368" cy="334" r="4.2" fill="#FF755E" />
              <circle cx="428" cy="329" r="12" fill="url(#lanternGlow)" /><circle cx="428" cy="329" r="4.2" fill="#FFD166" />

              <circle cx="615" cy="330" r="12" fill="url(#lanternGlow)" /><circle cx="615" cy="330" r="4.2" fill="#FFD166" />
              <circle cx="685" cy="332" r="12" fill="url(#lanternGlow)" /><circle cx="685" cy="332" r="4.2" fill="#FF755E" />
              <circle cx="748" cy="324" r="12" fill="url(#lanternGlow)" /><circle cx="748" cy="324" r="4.2" fill="#FFD166" />
              <circle cx="842" cy="324" r="12" fill="url(#lanternGlow)" /><circle cx="842" cy="324" r="4.2" fill="#FF755E" />
              <circle cx="918" cy="327" r="12" fill="url(#lanternGlow)" /><circle cx="918" cy="327" r="4.2" fill="#FFD166" />
            </g>
          </g>

          <!-- 7. THE WINDING SINGAPORE RIVER WITH SHIMMERING CLARKE QUAY REFLECTIONS -->
          <path d="M 0 342 Q 250 358 520 346 Q 770 332 1000 346 L 1000 442 Q 770 420 515 444 Q 245 456 0 434 Z" fill="url(#cqRiverGrad)" />

          <!-- Shimmering pastel reflections of shophouses, canopies & lanterns on water -->
          <g class="cq-water-shimmer" opacity="0.46">
            <!-- Coral & Ochre Block A reflection -->
            <rect x="88" y="356" width="52" height="5" rx="2.5" fill="#FF8C7A" />
            <rect x="135" y="366" width="66" height="5" rx="2.5" fill="#FFD47D" />
            <rect x="102" y="378" width="44" height="4" rx="2" fill="#82D4C6" />
            <!-- Mint & Lavender Block C reflection -->
            <rect x="275" y="360" width="58" height="5" rx="2.5" fill="#8AE0CB" />
            <rect x="310" y="372" width="64" height="4.5" rx="2" fill="#C7B2F0" />
            <!-- Cyan & Rose Canopy reflections -->
            <rect x="415" y="358" width="46" height="5" rx="2.5" fill="#8CF1FA" />
            <rect x="580" y="354" width="62" height="5" rx="2.5" fill="#F9B1CC" />
            <rect x="598" y="366" width="44" height="4" rx="2" fill="#FFE09C" />
            <!-- East Promenade & Satay lantern reflections -->
            <rect x="780" y="352" width="68" height="5" rx="2.5" fill="#FF9878" />
            <rect x="835" y="364" width="76" height="5" rx="2.5" fill="#FFD87D" />
            <rect x="862" y="376" width="52" height="4" rx="2" fill="#FF7F6B" />
          </g>

          <!-- Gentle river ripple lines -->
          <g stroke="#8FD4E6" stroke-width="1.3" stroke-linecap="round" opacity="0.32" fill="none">
            <path d="M 35 398 Q 75 392 115 398" />
            <path d="M 330 412 Q 375 406 420 412" />
            <path d="M 650 404 Q 700 398 750 404" />
            <path d="M 885 410 Q 925 404 965 410" />
          </g>

          <!-- Traditional Singapore River Bumboats -->
          <g class="cq-boat-west" transform="translate(232, 392)">
            <path d="M -38 4 Q -18 14 26 12 Q 40 10 44 2 L -30 0 Z" fill="#8C5230" stroke="#4D2A17" stroke-width="1.3" />
            <path d="M -22 1 L -16 -10 L 18 -10 L 24 2 Z" fill="#F5DFC2" stroke="#7A4C2B" stroke-width="1.2" />
            <rect x="-12" y="-7" width="8" height="5" rx="1" fill="#FFE394" />
            <rect x="0" y="-7" width="8" height="5" rx="1" fill="#FFE394" />
            <rect x="12" y="-7" width="6" height="5" rx="1" fill="#FFE394" />
            <circle cx="32" cy="5" r="2" fill="#FFF6E5" />
            <path d="M -42 9 Q -62 12 -78 8" stroke="#A6E4F0" stroke-width="1.4" fill="none" opacity="0.55" />
          </g>

          <g class="cq-boat-east" transform="translate(744, 386)">
            <path d="M 36 4 Q 16 14 -26 12 Q -38 10 -42 2 L 28 0 Z" fill="#7D482A" stroke="#452514" stroke-width="1.3" />
            <path d="M 20 1 L 14 -9 L -18 -9 L -24 2 Z" fill="#EFD3B4" stroke="#734526" stroke-width="1.2" />
            <rect x="-13" y="-6" width="8" height="5" rx="1" fill="#FFE394" />
            <rect x="-1" y="-6" width="8" height="5" rx="1" fill="#FFE394" />
            <circle cx="-30" cy="5" r="2" fill="#FFF6E5" />
            <path d="M 40 9 Q 58 12 74 8" stroke="#A6E4F0" stroke-width="1.4" fill="none" opacity="0.55" />
          </g>

          <!-- 8. ICONIC READ BRIDGE (Clarke Quay Arched Pedestrian Bridge) -->
          <g transform="translate(515, 386)" filter="url(#softShadow)">
            <!-- Bridge shadow/reflection on water -->
            <ellipse cx="0" cy="14" rx="46" ry="12" fill="#0E2538" opacity="0.45" />
            <!-- Deck -->
            <path d="M -30 -54 L 30 -54 L 36 58 L -36 58 Z" fill="#F2E2CC" stroke="#9B7B5C" stroke-width="1.6" />
            <line x1="0" y1="-50" x2="0" y2="54" stroke="#D5BC9D" stroke-width="1.4" stroke-dasharray="5 5" />
            <!-- Iconic curved iron-and-cream arches on both sides -->
            <path d="M -31 -52 Q -46 2 -36 56" stroke="#FFFFFF" stroke-width="4.5" fill="none" stroke-linecap="round" />
            <path d="M 31 -52 Q 46 2 36 56" stroke="#FFFFFF" stroke-width="4.5" fill="none" stroke-linecap="round" />
            <path d="M -31 -52 Q -46 2 -36 56" stroke="#6E5A7A" stroke-width="1.4" fill="none" />
            <path d="M 31 -52 Q 46 2 36 56" stroke="#6E5A7A" stroke-width="1.4" fill="none" />
            <!-- Warm illuminated bridge lamps -->
            <circle cx="-36" cy="-24" r="9" fill="url(#lanternGlow)" /><circle cx="-36" cy="-24" r="3" fill="#FFF2B2" />
            <circle cx="36" cy="-24" r="9" fill="url(#lanternGlow)" /><circle cx="36" cy="-24" r="3" fill="#FFF2B2" />
            <circle cx="-39" cy="18" r="9" fill="url(#lanternGlow)" /><circle cx="-39" cy="18" r="3" fill="#FFF2B2" />
            <circle cx="39" cy="18" r="9" fill="url(#lanternGlow)" /><circle cx="39" cy="18" r="3" fill="#FFF2B2" />
          </g>

          <!-- 9. SOUTH BANK RIVERSIDE PARKLANDS, JETTY & LOTUS COVE -->
          <path d="M 0 434 Q 245 456 515 442 Q 770 420 1000 442 L 1000 580 L 0 580 Z" fill="url(#cqSouthPark)" />
          <!-- South bank embankment rim -->
          <path d="M 0 432 Q 245 454 515 440 Q 770 418 1000 440" stroke="#C7A683" stroke-width="6" fill="none" />

          <!-- Winding stone footpaths on south bank -->
          <path d="M 515 444 Q 450 475 370 492 Q 260 502 150 462" stroke="#E5D1B5" stroke-width="14" fill="none" stroke-linecap="round" opacity="0.82" />
          <path d="M 515 444 Q 580 462 620 452 Q 725 466 845 486" stroke="#E5D1B5" stroke-width="14" fill="none" stroke-linecap="round" opacity="0.82" />

          <!-- Lakeside Retreat (West Riverbank Grove: x=150, y=447) -->
          <g transform="translate(150, 468)" filter="url(#softShadow)">
            <ellipse cx="0" cy="12" rx="46" ry="18" fill="#4B8366" opacity="0.85" />
            <!-- Glowing A-frame camping tent -->
            <polygon points="-24,10 0,-20 24,10" fill="#F6C57A" stroke="#8C592C" stroke-width="1.5" />
            <polygon points="-8,10 0,-4 8,10" fill="#5A3928" />
            <!-- Warm campfire -->
            <circle cx="30" cy="10" r="14" fill="url(#lanternGlow)" />
            <path d="M 26 12 Q 30 0 34 12 Z" fill="#FF8243" />
            <circle cx="30" cy="11" r="3" fill="#FFE680" />
          </g>

          <!-- Fluffy Meadows (South Quay Lawn: x=370, y=487) -->
          <g transform="translate(370, 502)">
            <ellipse cx="0" cy="8" rx="68" ry="28" fill="#5E9C73" opacity="0.9" />
            <path d="M -56 -2 Q 0 -16 56 -2" stroke="#B68A61" stroke-width="2.5" stroke-dasharray="10 6" fill="none" />
            <!-- Cute fluffy grazing sheep -->
            <g transform="translate(-26, 4)">
              <ellipse cx="0" cy="0" rx="8" ry="6" fill="#FFFDF9" />
              <circle cx="7" cy="-1" r="3" fill="#3B354A" />
            </g>
            <g transform="translate(18, 12)">
              <ellipse cx="0" cy="0" rx="8" ry="6" fill="#FFFDF9" />
              <circle cx="-7" cy="-1" r="3" fill="#3B354A" />
            </g>
            <g transform="translate(36, 0)">
              <ellipse cx="0" cy="0" rx="7" ry="5" fill="#FFFDF9" />
              <circle cx="6" cy="-1" r="2.6" fill="#3B354A" />
            </g>
          </g>

          <!-- Seaside Pier (Riverside Bumboat Jetty: x=620, y=441) -->
          <g transform="translate(620, 442)" filter="url(#softShadow)">
            <!-- Wooden jetty jutting into the Singapore River -->
            <rect x="-18" y="-42" width="36" height="58" rx="4" fill="#B98252" stroke="#6E4627" stroke-width="1.5" />
            <line x1="-18" y1="-30" x2="18" y2="-30" stroke="#855530" stroke-width="1.2" />
            <line x1="-18" y1="-18" x2="18" y2="-18" stroke="#855530" stroke-width="1.2" />
            <line x1="-18" y1="-6" x2="18" y2="-6" stroke="#855530" stroke-width="1.2" />
            <line x1="-18" y1="6" x2="18" y2="6" stroke="#855530" stroke-width="1.2" />
            <!-- Timber mooring posts & pier lantern -->
            <circle cx="-18" cy="-40" r="3.5" fill="#5D3A1F" />
            <circle cx="18" cy="-40" r="3.5" fill="#5D3A1F" />
            <circle cx="18" cy="-40" r="12" fill="url(#lanternGlow)" />
            <circle cx="18" cy="-40" r="3.5" fill="#FFE694" />
          </g>

          <!-- Serenity Springs (Lotus Lantern Cove: x=850, y=481) -->
          <g transform="translate(850, 496)">
            <ellipse cx="0" cy="8" rx="76" ry="34" fill="url(#lotusPondGrad)" stroke="#75A894" stroke-width="2.5" />
            <!-- Lily pads & pink lotus flowers -->
            <circle cx="-30" cy="4" r="9" fill="#4C9B7B" />
            <circle cx="-30" cy="4" r="4" fill="#FF9EBC" />
            <circle cx="28" cy="14" r="10" fill="#4C9B7B" />
            <circle cx="28" cy="14" r="4.5" fill="#FFB3CA" />
            <!-- Floating paper lanterns on the cove -->
            <circle cx="-6" cy="16" r="11" fill="url(#lanternGlow)" />
            <rect x="-10" y="13" width="8" height="6" rx="2" fill="#FFE394" />
            <circle cx="14" cy="-2" r="11" fill="url(#lanternGlow)" />
            <rect x="10" y="-5" width="8" height="6" rx="2" fill="#FFBA82" />
          </g>

          <!-- 10. LUSH TROPICAL RAIN TREES & PALMS FRAMING CLARKE QUAY -->
          <g opacity="0.92">
            <!-- North bank tropical foliage -->
            <circle cx="38" cy="212" r="24" fill="#3B6E57" />
            <circle cx="52" cy="198" r="18" fill="#528A6D" />
            <circle cx="268" cy="164" r="20" fill="#447A61" />
            <circle cx="286" cy="156" r="15" fill="#5A9476" />
            <circle cx="958" cy="216" r="24" fill="#3B6E57" />
            <circle cx="942" cy="202" r="17" fill="#538C6E" />
            <!-- South bank river trees -->
            <circle cx="58" cy="496" r="26" fill="#2F5E4B" />
            <circle cx="76" cy="484" r="19" fill="#467E63" />
            <circle cx="246" cy="524" r="22" fill="#356651" />
            <circle cx="486" cy="524" r="20" fill="#356651" />
            <circle cx="718" cy="516" r="22" fill="#356651" />
            <circle cx="952" cy="534" r="26" fill="#2F5E4B" />
          </g>

          <!-- 11. CENTRAL FOUNTAIN SQUARE AVATARS (Maya & Liam) -->
          <g transform="translate(525, 252)">
            <g transform="translate(-21, 0)" filter="url(#softShadow)">
              <circle cx="0" cy="0" r="18" fill="#FFE7E3" stroke="#343047" stroke-width="2.2" />
              <text x="0" y="6" text-anchor="middle" font-size="18">🦊</text>
            </g>
            <g transform="translate(21, 0)" filter="url(#softShadow)">
              <circle cx="0" cy="0" r="18" fill="#E8F4ED" stroke="#343047" stroke-width="2.2" />
              <text x="0" y="6" text-anchor="middle" font-size="18">🦦</text>
            </g>
            <rect x="-112" y="24" width="224" height="24" rx="12" fill="rgba(40, 34, 62, 0.84)" stroke="rgba(255, 224, 156, 0.5)" stroke-width="1.2" />
            <text x="0" y="40" text-anchor="middle" font-family="Nunito Sans, sans-serif" font-size="11.5" font-weight="700" fill="#FFF6E5">
              Central Fountain Square · ${escapeHtml(nameA)} &amp; ${escapeHtml(nameB)}
            </text>
          </g>

          <!-- Subtle river watermark label -->
          <text x="115" y="416" font-family="Poppins, sans-serif" font-size="11" font-weight="600" letter-spacing="2.2" fill="#A9E3EE" opacity="0.58">
            LANTERN RIVER · CLARKE PROMENADE
          </text>
        </svg>
      </div>

      <!-- Interactive Clarke Quay Location Markers with Hover Cards -->
      ${locations
        .map((loc) => {
          const isInvited = pendingLoc === loc.id;
          const posYClass = loc.y <= 36 ? 'card-below' : 'card-above';
          const posXClass = loc.x <= 24 ? 'align-left' : loc.x >= 76 ? 'align-right' : 'align-center';
          return `
            <div
              class="quay-spot ${posYClass} ${posXClass} ${isInvited ? 'is-invited' : ''}"
              style="left:${loc.x}%;top:${loc.y}%;"
              data-quay-spot="${escapeHtml(loc.id)}"
            >
              <button
                type="button"
                class="quay-marker"
                aria-label="${escapeHtml(loc.name)} — Hover or click to view date card"
                data-quay-marker="${escapeHtml(loc.id)}"
              >
                <span class="quay-marker-orb">${escapeHtml(loc.emoji)}</span>
                <span class="quay-marker-label">
                  ${escapeHtml(loc.name)}
                  ${isInvited ? '<span class="quay-marker-dot" title="Invite sent"></span>' : ''}
                </span>
              </button>

              <div class="quay-hover-card" role="dialog" aria-label="${escapeHtml(loc.name)} details">
                <div class="quay-hover-card-inner">
                  <div class="quay-hover-card-head">
                    <strong class="quay-hover-card-title">
                      <span>${escapeHtml(loc.emoji)}</span>
                      <span>${escapeHtml(loc.name)}</span>
                    </strong>
                    <span class="pill-badge ${isInvited ? 'badge-lavender' : 'badge-sage'}">
                      ${isInvited ? 'Invited!' : 'Co-op'}
                    </span>
                  </div>
                  ${
                    loc.district
                      ? `<div class="quay-hover-card-district">🏮 ${escapeHtml(loc.district)}</div>`
                      : ''
                  }
                  <p class="quay-hover-card-sub">${escapeHtml(loc.subtitle)}</p>
                  <button
                    type="button"
                    class="btn btn-sm btn-primary quay-hover-card-cta"
                    data-invite-send="${escapeHtml(loc.id)}"
                  >
                    💌 Invite to ${escapeHtml(loc.name)}
                  </button>
                </div>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>

    <div class="quay-map-hint-bar">
      <span>🏮 <strong>Clarke Quay Waterfront · 10 Playable Co-op Spots</strong></span>
      <span class="muted">Hover any glowing landmark on the map to reveal its card and invite your partner!</span>
    </div>
  `;
}
