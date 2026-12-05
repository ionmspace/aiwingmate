import { escapeHtml, getUserLabel, state } from '../state.js';

export function renderBowling(boot, session) {
  const b = session.bowling_state;
  const activeId = boot.active_user_id;
  const throwerName = getUserLabel(boot, b.thrower_id);
  const navName = getUserLabel(boot, b.navigator_id);

  const canThrowControl = state.localCoopDemo || activeId === b.thrower_id;
  const canNavControl = state.localCoopDemo || activeId === b.navigator_id;

  return `
    <div class="bowling-stage">
      <div class="bowling-canvas-box">
        <div style="display:flex;justify-content:space-between;align-items:center;color:#FFF8EF;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
          <strong>🎳 Bowling Together · Round ${b.round} / ${b.max_rounds}</strong>
          <span class="pill-badge badge-peach">Team Score: ${b.team_score}</span>
        </div>
        <canvas id="bowling-canvas" width="440" height="360"></canvas>
        <p style="color:#FFD89C;margin:10px 0 0;font-weight:700;font-size:0.95rem;">
          ${escapeHtml(b.feedback)}
        </p>
      </div>

      <div>
        <div class="card" style="margin-bottom:14px;padding:14px 18px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <div>
              <strong>Multiplayer Control Mode</strong>
              <div class="muted" style="font-size:0.82rem;">
                ${
                  state.localCoopDemo
                    ? 'Local Co-op Demo: both role panels act with their assigned player IDs.'
                    : 'Strict Per-Tab Mode: you only control your assigned role.'
                }
              </div>
            </div>
            <label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:0.84rem;cursor:pointer;">
              <input type="checkbox" id="toggle-local-coop" ${state.localCoopDemo ? 'checked' : ''} />
              Local Co-op Demo
            </label>
          </div>
          <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
            <button class="btn btn-sm btn-outline" id="btn-bowling-swap" ${b.phase === 'rolling' ? 'disabled' : ''}>
              🔄 Exchange Roles
            </button>
            <button class="btn btn-sm btn-outline" id="btn-bowling-reset">↺ New 5-Round Game</button>
          </div>
        </div>

        <div class="role-panel ${canThrowControl ? '' : 'locked-role'}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong>🎯 Thrower: ${escapeHtml(throwerName)}</strong>
            <span class="pill-badge badge-coral">Aim &amp; Release Only</span>
          </div>
          <div class="field-group" style="margin-bottom:10px;">
            <label class="field-label" style="font-size:0.85rem;">
              <span>Initial Aim</span>
              <span id="bowling-aim-val">${b.aim.toFixed(2)}</span>
            </label>
            <input
              type="range"
              id="bowling-aim"
              min="-0.8"
              max="0.8"
              step="0.05"
              value="${b.aim}"
              ${!canThrowControl || b.phase !== 'ready' ? 'disabled' : ''}
            />
          </div>
          <div class="field-group" style="margin-bottom:10px;">
            <label class="field-label" style="font-size:0.85rem;">
              <span>Throw Power</span>
              <span id="bowling-power-val">${Math.round(b.power * 100)}%</span>
            </label>
            <input
              type="range"
              id="bowling-power"
              min="0.4"
              max="1.0"
              step="0.05"
              value="${b.power}"
              ${!canThrowControl || b.phase !== 'ready' ? 'disabled' : ''}
            />
          </div>
          <button
            class="btn btn-primary"
            style="width:100%;"
            id="btn-bowling-throw"
            data-actor="${escapeHtml(b.thrower_id)}"
            ${!canThrowControl || b.phase !== 'ready' ? 'disabled' : ''}
          >
            🎳 Release Ball
          </button>
        </div>

        <div class="role-panel ${canNavControl ? '' : 'locked-role'}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong>🧭 Navigator: ${escapeHtml(navName)}</strong>
            <span class="pill-badge badge-sage">Energy: ${b.steering_energy}%</span>
          </div>
          <p class="muted" style="font-size:0.82rem;margin-bottom:10px;">
            Cannot initiate throw. While the ball rolls, nudge left or right to counter lane drift!
          </p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <button
              class="btn btn-sage"
              id="btn-steer-left"
              data-steer="left"
              data-actor="${escapeHtml(b.navigator_id)}"
              ${!canNavControl || b.phase !== 'rolling' || b.steering_energy < 20 ? 'disabled' : ''}
            >
              ⬅️ Steer Left
            </button>
            <button
              class="btn btn-sage"
              id="btn-steer-right"
              data-steer="right"
              data-actor="${escapeHtml(b.navigator_id)}"
              ${!canNavControl || b.phase !== 'rolling' || b.steering_energy < 20 ? 'disabled' : ''}
            >
              Steer Right ➡️
            </button>
          </div>
        </div>

        ${
          b.phase === 'round_over'
            ? `<button class="btn btn-secondary" style="width:100%;" id="btn-bowling-next">
                 Next Round (${b.round + 1}/${b.max_rounds}) →
               </button>`
            : b.phase === 'finished'
            ? `<div class="card card-sage">
                 <strong>🏁 5 Rounds Complete! Team Score: ${b.team_score} / 50</strong>
                 <p class="muted" style="font-size:0.85rem;margin:4px 0 10px;">
                   Activity logged to your shared adventure! Try Cosy Cinema next or play another frame.
                 </p>
                 <div style="display:flex;gap:8px;flex-wrap:wrap;">
                   <button class="btn btn-sm btn-primary" data-world-nav="cinema">Visit Cosy Cinema →</button>
                   <button class="btn btn-sm btn-outline" id="btn-bowling-reset-2">Play Again</button>
                 </div>
               </div>`
            : ''
        }
      </div>
    </div>
  `;
}

export function drawBowlingCanvas(canvas, b, animProgress = null) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Outer floor
  ctx.fillStyle = '#343047';
  ctx.fillRect(0, 0, w, h);

  // Gutters
  ctx.fillStyle = '#534C6B';
  ctx.fillRect(62, 18, w - 124, h - 36);

  // Wooden lane
  const laneGrad = ctx.createLinearGradient(0, 0, 0, h);
  laneGrad.addColorStop(0, '#F5DEC0');
  laneGrad.addColorStop(1, '#E8C597');
  ctx.fillStyle = laneGrad;
  ctx.fillRect(92, 18, w - 184, h - 36);

  // Lane boards lines
  ctx.strokeStyle = 'rgba(182, 138, 94, 0.25)';
  ctx.lineWidth = 1;
  for (let x = 122; x < w - 92; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 18);
    ctx.lineTo(x, h - 18);
    ctx.stroke();
  }

  // Aim guide when ready
  const laneCenter = w / 2;
  const laneHalf = (w - 184) / 2;
  if (b.phase === 'ready') {
    const startX = laneCenter + b.aim * laneHalf;
    ctx.strokeStyle = 'rgba(217, 83, 70, 0.65)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(startX, h - 46);
    ctx.lineTo(startX, 95);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 10 pins in triangle formation
  const pinCoords = [
    [0, 92],
    [-0.18, 74], [0.18, 74],
    [-0.36, 56], [0, 56], [0.36, 56],
    [-0.54, 38], [-0.18, 38], [0.18, 38], [0.54, 38],
  ];
  const pins = b.pins || Array(10).fill(true);
  pinCoords.forEach(([px, py], idx) => {
    const x = laneCenter + px * laneHalf;
    if (!pins[idx]) {
      ctx.fillStyle = 'rgba(52, 48, 71, 0.22)';
      ctx.beginPath();
      ctx.arc(x, py, 5, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#D95346';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, py, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });

  // Ball position
  let bxNorm = b.ball_x || 0;
  let by = h - 46;
  if (b.phase === 'rolling' && animProgress !== null) {
    const steerSum = (b.steering_inputs || []).reduce((acc, v) => acc + v, 0);
    bxNorm = Math.max(-1.05, Math.min(1.05, b.aim + b.drift * animProgress + steerSum));
    by = (h - 46) - animProgress * (h - 135);
  } else if (b.phase === 'round_over' || b.phase === 'finished') {
    by = 85;
  } else {
    bxNorm = b.aim || 0;
  }

  const ballX = laneCenter + bxNorm * laneHalf;
  ctx.fillStyle = '#FF786B';
  ctx.strokeStyle = '#343047';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(ballX, by, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}
