import { escapeHtml, getUserLabel } from '../state.js';
import { renderBowling } from './bowling.js';
import { renderCinema } from './cinema.js';
import { renderHeartToHeart } from './heart_to_heart.js';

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

  return `
    <div class="world-shell">
      <div class="world-header">
        <div>
          <span class="pill-badge badge-sage">Environment B · Lantern Quay</span>
          <h1 style="margin-top:6px;margin-bottom:2px;">Lantern Quay</h1>
          <p class="muted" style="margin-bottom:0;">
            🦊 ${escapeHtml(nameA)} &amp; 🦦 ${escapeHtml(nameB)} · Play together. Connect naturally.
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            loc !== 'quay'
              ? `<button class="btn btn-sm btn-outline" data-world-nav="quay">🗺️ Back to Quay Map</button>`
              : ''
          }
          <button class="btn btn-sm btn-outline" data-world-nav="bowling">🎳 Bowling</button>
          <button class="btn btn-sm btn-outline" data-world-nav="cinema">🎬 Cosy Cinema</button>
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

      <div class="adventure-meter">
        <div>
          <strong>Your shared adventure — ${prog.completed} of ${prog.threshold} activities completed</strong>
          <div class="muted" style="font-size:0.84rem;">
            ${
              prog.heart_to_heart_unlocked
                ? '✨ Optional Heart-to-Heart lakeside check-in is now unlocked whenever you both feel ready.'
                : 'Complete cooperative games together to unlock the optional Heart-to-Heart lakeside check-in.'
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
          : renderQuayMap(boot, session)
      }
    </div>
  `;
}

function renderQuayMap(boot, session) {
  const locations = boot.locations || [];
  const nameA = getUserLabel(boot, session.user_a_id);
  const nameB = getUserLabel(boot, session.user_b_id);

  return `
    <div class="quay-map-wrap">
      <svg class="quay-map-svg" viewBox="0 0 900 460" role="img" aria-label="Illustrated Lantern Quay Map">
        <defs>
          <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#FFF2D6" />
            <stop offset="55%" stop-color="#F8E7D2" />
            <stop offset="100%" stop-color="#DCEEE3" />
          </linearGradient>
          <linearGradient id="waterGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#B9DFDC" />
            <stop offset="100%" stop-color="#8FC5C8" />
          </linearGradient>
        </defs>
        <rect width="900" height="460" fill="url(#skyGrad)" />
        <!-- Rolling hills -->
        <ellipse cx="220" cy="140" rx="280" ry="120" fill="#DDECE0" />
        <ellipse cx="660" cy="130" rx="290" ry="110" fill="#E6EFE2" />
        <ellipse cx="460" cy="280" rx="450" ry="170" fill="#D5EAD9" />
        <!-- Cosy lake & quay water -->
        <path d="M 40 310 Q 180 265 360 325 T 730 330 Q 830 310 900 355 L 900 460 L 0 460 Z" fill="url(#waterGrad)" />
        <!-- Warm lantern pathways -->
        <path d="M 190 175 Q 450 225 670 165" stroke="#F6DEC0" stroke-width="26" fill="none" stroke-linecap="round" />
        <path d="M 450 215 L 450 325" stroke="#F6DEC0" stroke-width="24" fill="none" stroke-linecap="round" />
        <!-- Central wooden pier -->
        <rect x="410" y="210" width="80" height="42" rx="12" fill="#E6BE94" stroke="#B68A5E" stroke-width="2" />
        <!-- Trees & warm lanterns -->
        <circle cx="105" cy="195" r="22" fill="#9BC3A8" />
        <circle cx="835" cy="180" r="24" fill="#9BC3A8" />
        <circle cx="515" cy="150" r="18" fill="#A8C9B5" />
        <circle cx="408" cy="212" r="6" fill="#FFD89C" />
        <circle cx="492" cy="212" r="6" fill="#FFD89C" />
        <!-- Central avatars meeting -->
        <g transform="translate(432, 224)">
          <circle cx="0" cy="0" r="17" fill="#FFE7E3" stroke="#343047" stroke-width="2" />
          <text x="0" y="6" text-anchor="middle" font-size="18">🦊</text>
        </g>
        <g transform="translate(470, 224)">
          <circle cx="0" cy="0" r="17" fill="#E8F4ED" stroke="#343047" stroke-width="2" />
          <text x="0" y="6" text-anchor="middle" font-size="18">🦦</text>
        </g>
        <text x="451" y="264" text-anchor="middle" font-family="Nunito Sans, sans-serif" font-size="12" font-weight="700" fill="#343047">
          Central Quay · ${escapeHtml(nameA.split(' ')[0])} &amp; ${escapeHtml(nameB.split(' ')[0])}
        </text>
      </svg>

      ${locations
        .map(
          (loc) => `
            <button
              class="quay-pin ${loc.playable ? 'playable' : 'coming-soon'}"
              style="left:${loc.x}%;top:${loc.y}%;"
              data-map-loc="${escapeHtml(loc.id)}"
              data-playable="${loc.playable ? 'true' : 'false'}"
              title="${escapeHtml(loc.subtitle)}"
            >
              <span>${escapeHtml(loc.emoji)}</span>
              <span>${escapeHtml(loc.name)}</span>
              <span class="quay-pin-tag ${loc.playable ? 'tag-play' : 'tag-soon'}">${escapeHtml(loc.badge)}</span>
            </button>
          `
        )
        .join('')}
    </div>

    <div class="grid-2" style="margin-top:16px;">
      <div class="card">
        <h4>🎳 Bowling Alley — Bowling Together</h4>
        <p class="muted" style="font-size:0.9rem;">
          Asymmetric co-op: the <strong>Thrower</strong> sets aim &amp; power while the <strong>Navigator</strong> steers the rolling ball with limited energy across 5 rounds.
        </p>
        <button class="btn btn-sm btn-primary" data-world-nav="bowling">Enter Bowling Alley</button>
      </div>
      <div class="card">
        <h4>🎬 Cosy Cinema — Pick Your Flick</h4>
        <p class="muted" style="font-size:0.9rem;">
          Secretly lock your movie picks for 5 playful prompts, reveal together, and spark conversation with Gemini prompts.
        </p>
        <button class="btn btn-sm btn-secondary" data-world-nav="cinema">Enter Cosy Cinema</button>
      </div>
    </div>
  `;
}
