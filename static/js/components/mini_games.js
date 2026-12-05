import { escapeHtml, getFirstName, getUserLabel, state } from '../state.js';

export function renderMiniGame(boot, session, gameId) {
  const mg = session.extra_state?.mini_games?.[gameId];
  if (!mg) {
    return `<div class="card"><p>Mini-game unavailable.</p></div>`;
  }

  const activeId = boot.active_user_id;
  const headerControls = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
      <label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:0.84rem;cursor:pointer;">
        <input type="checkbox" id="toggle-local-coop" ${state.localCoopDemo ? 'checked' : ''} />
        Local Co-op Demo (test both roles on one screen)
      </label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${
          ['cafe', 'firepepper', 'lakeside', 'meadows', 'pier'].includes(gameId)
            ? `<button class="btn btn-sm btn-outline" data-mg-game="${escapeHtml(gameId)}" data-mg-action="swap_roles">
                 🔄 Swap Roles
               </button>`
            : ''
        }
        <button class="btn btn-sm btn-outline" data-mg-game="${escapeHtml(gameId)}" data-mg-action="reset">
          ↺ Reset Game
        </button>
      </div>
    </div>
  `;

  if (gameId === 'cafe') return renderCafe(boot, mg, activeId, headerControls);
  if (gameId === 'firepepper') return renderFirepepper(boot, mg, activeId, headerControls);
  if (gameId === 'lakeside') return renderLakeside(boot, mg, activeId, headerControls);
  if (gameId === 'meadows') return renderMeadows(boot, mg, activeId, headerControls);
  if (gameId === 'stargazer') return renderStargazer(boot, mg, activeId, headerControls);
  if (gameId === 'pier') return renderPier(boot, mg, activeId, headerControls);
  if (gameId === 'puzzle') return renderPuzzle(boot, mg, activeId, headerControls);
  if (gameId === 'springs') return renderSprings(boot, mg, activeId, headerControls);
  return `<div class="card"><p>Unknown game.</p></div>`;
}

function canAct(activeId, roleOwnerId) {
  return state.localCoopDemo || activeId === roleOwnerId;
}

function completionBanner(completed, text) {
  if (!completed) return '';
  return `
    <div class="card card-sage" style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
      <strong>🎉 ${escapeHtml(text)} Activity logged to your Shared Adventure!</strong>
      <button class="btn btn-sm btn-primary" data-world-nav="quay">🗺️ Pick Another Spot</button>
    </div>
  `;
}

/* 1. Little Café — Drink Balancing */
function renderCafe(boot, g, activeId, controls) {
  const serverName = getFirstName(getUserLabel(boot, g.server_id));
  const balName = getFirstName(getUserLabel(boot, g.balancer_id));
  const tiltDeg = g.tilt * 10;
  const tiltStatus = Math.abs(g.tilt) <= 1 ? 'Steady 🟢' : Math.abs(g.tilt) === 2 ? 'Wobbling 🟡' : 'Almost Spilling! 🔴';

  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <h2>☕ Little Café — Cooperative Drink Delivery</h2>
        <span class="pill-badge badge-peach">Delivered: ${g.delivered} / ${g.goal} · Spills: ${g.spills}</span>
      </div>
      ${controls}
      <div style="background:var(--wm-cream);border:1px solid var(--wm-border);border-radius:16px;padding:20px;text-align:center;margin-bottom:14px;">
        <div style="font-size:2.4rem;display:inline-block;transition:transform 0.2s ease;transform:rotate(${tiltDeg}deg);">
          ☕🥐☕
          <div style="height:6px;width:120px;background:#8C6B4E;border-radius:6px;margin:2px auto 0;"></div>
        </div>
        <div style="margin-top:12px;display:flex;justify-content:center;gap:12px;flex-wrap:wrap;">
          <span class="pill-badge badge-lavender">Table Progress: ${g.step} / ${g.target_steps} steps</span>
          <span class="pill-badge badge-coral">Tray Tilt: ${g.tilt > 0 ? `+${g.tilt}` : g.tilt} (${tiltStatus})</span>
        </div>
        <p style="margin:10px 0 0;font-weight:700;">${escapeHtml(g.feedback)}</p>
      </div>

      <div class="grid-2">
        <div class="role-panel ${canAct(activeId, g.server_id) ? '' : 'locked-role'}">
          <h4>🚶 Café Server: ${escapeHtml(serverName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Carry the drinks between tables (each step creates tray wobble).</p>
          <button
            class="btn btn-primary"
            style="width:100%;"
            data-mg-game="cafe"
            data-mg-action="step_forward"
            data-actor="${escapeHtml(g.server_id)}"
            ${!canAct(activeId, g.server_id) || g.completed ? 'disabled' : ''}
          >
            👟 Step Toward Table (${g.step}/${g.target_steps})
          </button>
        </div>

        <div class="role-panel ${canAct(activeId, g.balancer_id) ? '' : 'locked-role'}">
          <h4>⚖️ Tray Balancer: ${escapeHtml(balName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Counteract tilt to keep lattes safely centered between -3 and +3!</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <button
              class="btn btn-sage"
              data-mg-game="cafe"
              data-mg-action="tilt_left"
              data-actor="${escapeHtml(g.balancer_id)}"
              ${!canAct(activeId, g.balancer_id) || g.completed ? 'disabled' : ''}
            >
              ⬅️ Tilt Left
            </button>
            <button
              class="btn btn-sage"
              data-mg-game="cafe"
              data-mg-action="tilt_right"
              data-actor="${escapeHtml(g.balancer_id)}"
              ${!canAct(activeId, g.balancer_id) || g.completed ? 'disabled' : ''}
            >
              Tilt Right ➡️
            </button>
          </div>
        </div>
      </div>
      ${completionBanner(g.completed, 'All café drinks delivered!')}
    </div>
  `;
}

/* 2. Firepepper Patch — Satay BBQ */
function renderFirepepper(boot, g, activeId, controls) {
  const grillName = getFirstName(getUserLabel(boot, g.griller_id));
  const prepName = getFirstName(getUserLabel(boot, g.prep_id));
  const cookLabel = !g.on_grill
    ? 'Grill Empty'
    : g.cook_level === 0
    ? 'Fresh on Grill (0/2)'
    : g.cook_level === 1
    ? 'Sizzling Warm (1/2)'
    : 'Golden Perfection! (2/2 — Serve now!)';

  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <h2>🍢 Firepepper Patch — Satay &amp; BBQ</h2>
        <span class="pill-badge badge-peach">Served: ${g.served} / ${g.goal} plates</span>
      </div>
      ${controls}
      <div style="background:linear-gradient(135deg,#FFF1D9,#FFE7E3);border:1px solid var(--wm-border);border-radius:16px;padding:20px;text-align:center;margin-bottom:14px;">
        <div style="font-size:2.6rem;">${g.on_grill ? (g.cook_level === 2 ? '🍢✨🔥' : '🍢🔥') : '🔥'}</div>
        <div style="margin-top:8px;"><span class="pill-badge badge-coral">${escapeHtml(cookLabel)}</span></div>
        <p style="margin:10px 0 0;font-weight:700;">${escapeHtml(g.feedback)}</p>
      </div>

      <div class="grid-2">
        <div class="role-panel ${canAct(activeId, g.prep_id) ? '' : 'locked-role'}">
          <h4>🥗 Prep Chef: ${escapeHtml(prepName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Season skewers onto the grill and plate them the moment they turn golden!</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button
              class="btn btn-secondary"
              style="flex:1;"
              data-mg-game="firepepper"
              data-mg-action="prep_skewer"
              data-actor="${escapeHtml(g.prep_id)}"
              ${!canAct(activeId, g.prep_id) || g.on_grill || g.completed ? 'disabled' : ''}
            >
              🍢 Place Skewer
            </button>
            <button
              class="btn btn-sage"
              style="flex:1;"
              data-mg-game="firepepper"
              data-mg-action="serve_plate"
              data-actor="${escapeHtml(g.prep_id)}"
              ${!canAct(activeId, g.prep_id) || !g.on_grill || g.cook_level !== 2 || g.completed ? 'disabled' : ''}
            >
              🍽️ Serve Plate!
            </button>
          </div>
        </div>

        <div class="role-panel ${canAct(activeId, g.griller_id) ? '' : 'locked-role'}">
          <h4>🔥 Grill Master: ${escapeHtml(grillName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Flip twice for golden satay—a third flip chars it!</p>
          <button
            class="btn btn-primary"
            style="width:100%;"
            data-mg-game="firepepper"
            data-mg-action="flip_grill"
            data-actor="${escapeHtml(g.griller_id)}"
            ${!canAct(activeId, g.griller_id) || !g.on_grill || g.completed ? 'disabled' : ''}
          >
            🔥 Flip Skewer on Grill
          </button>
        </div>
      </div>
      ${completionBanner(g.completed, 'Satay feast complete!')}
    </div>
  `;
}

/* 3. Lakeside Retreat — Camping & Exploration */
function renderLakeside(boot, g, activeId, controls) {
  const scoutName = getFirstName(getUserLabel(boot, g.scout_id));
  const builderName = getFirstName(getUserLabel(boot, g.builder_id));

  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <h2>⛺ Lakeside Retreat — Camp &amp; Explore</h2>
        <span class="pill-badge badge-sage">Camp Progress: ${g.built_count} / ${g.milestones.length}</span>
      </div>
      ${controls}
      <div style="background:linear-gradient(135deg,#E8F4ED,#FFF8EF);border:1px solid var(--wm-border);border-radius:16px;padding:18px;margin-bottom:14px;">
        <div style="display:flex;justify-content:center;gap:16px;flex-wrap:wrap;margin-bottom:10px;">
          ${g.milestones
            .map(
              (m, idx) => `
                <span class="pill-badge ${idx < g.built_count ? 'badge-live' : 'badge-simulated'}">
                  ${idx < g.built_count ? '✅' : '⏳'} ${escapeHtml(m)}
                </span>
              `
            )
            .join('')}
        </div>
        <p style="text-align:center;margin:0;font-weight:700;">${escapeHtml(g.feedback)}</p>
      </div>

      <div class="grid-2">
        <div class="role-panel ${canAct(activeId, g.scout_id) ? '' : 'locked-role'}">
          <h4>🌲 Trail Scout: ${escapeHtml(scoutName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Explore the pine shoreline to gather sticks, pegs, and spring water. (Supplies ready: <strong>${g.supplies}</strong>)</p>
          <button
            class="btn btn-sage"
            style="width:100%;"
            data-mg-game="lakeside"
            data-mg-action="gather_supply"
            data-actor="${escapeHtml(g.scout_id)}"
            ${!canAct(activeId, g.scout_id) || g.completed ? 'disabled' : ''}
          >
            🪵 Gather Lakeside Supplies
          </button>
        </div>

        <div class="role-panel ${canAct(activeId, g.builder_id) ? '' : 'locked-role'}">
          <h4>⛺ Camp Builder: ${escapeHtml(builderName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Use gathered supplies to build the next cosy camp milestone.</p>
          <button
            class="btn btn-primary"
            style="width:100%;"
            data-mg-game="lakeside"
            data-mg-action="build_camp"
            data-actor="${escapeHtml(g.builder_id)}"
            ${!canAct(activeId, g.builder_id) || g.supplies < 1 || g.completed ? 'disabled' : ''}
          >
            🔨 Build: ${escapeHtml(g.milestones[g.built_count] || 'Done!')}
          </button>
        </div>
      </div>
      ${completionBanner(g.completed, 'Lakeside camp is warm and glowing!')}
    </div>
  `;
}

/* 4. Fluffy Meadows — Cooperative Sheep Herding */
function renderMeadows(boot, g, activeId, controls) {
  const shepName = getFirstName(getUserLabel(boot, g.shepherd_id));
  const gateName = getFirstName(getUserLabel(boot, g.gatekeeper_id));
  const lane = ['🌿 Meadow', '🌼 Clover Path', '🚧 At Gate', '🏡 Cosy Pen'];

  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <h2>🐑 Fluffy Meadows — Sheep Herding</h2>
        <span class="pill-badge badge-sage">Sheep Safely Home: ${g.herded} / ${g.goal}</span>
      </div>
      ${controls}
      <div style="background:#E8F4ED;border:1px solid var(--wm-border);border-radius:16px;padding:18px;margin-bottom:14px;">
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;text-align:center;margin-bottom:10px;">
          ${lane
            .map(
              (lbl, idx) => `
                <div style="background:#FFFFFF;padding:10px;border-radius:12px;border:2px solid ${
                  g.sheep_pos === idx ? 'var(--wm-coral-strong)' : 'var(--wm-border)'
                };">
                  <div style="font-size:1.7rem;">${g.sheep_pos === idx ? '🐑' : idx === 2 ? (g.gate_open ? '🔓' : '🔒') : '·'}</div>
                  <div style="font-size:0.78rem;font-weight:700;">${lbl}</div>
                </div>
              `
            )
            .join('')}
        </div>
        <p style="text-align:center;margin:0;font-weight:700;">${escapeHtml(g.feedback)}</p>
      </div>

      <div class="grid-2">
        <div class="role-panel ${canAct(activeId, g.shepherd_id) ? '' : 'locked-role'}">
          <h4>🐕 Shepherd: ${escapeHtml(shepName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Gently guide each sheep across the meadow and through the open gate.</p>
          <button
            class="btn btn-primary"
            style="width:100%;"
            data-mg-game="meadows"
            data-mg-action="guide_sheep"
            data-actor="${escapeHtml(g.shepherd_id)}"
            ${!canAct(activeId, g.shepherd_id) || g.completed ? 'disabled' : ''}
          >
            🐑 Guide Sheep Forward
          </button>
        </div>

        <div class="role-panel ${canAct(activeId, g.gatekeeper_id) ? '' : 'locked-role'}">
          <h4>🚪 Gatekeeper: ${escapeHtml(gateName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Open the enclosure gate once the sheep reaches it!</p>
          <button
            class="btn btn-sage"
            style="width:100%;"
            data-mg-game="meadows"
            data-mg-action="toggle_gate"
            data-actor="${escapeHtml(g.gatekeeper_id)}"
            ${!canAct(activeId, g.gatekeeper_id) || g.completed ? 'disabled' : ''}
          >
            ${g.gate_open ? '🔒 Close Gate' : '🔓 Open Pen Gate'}
          </button>
        </div>
      </div>
      ${completionBanner(g.completed, 'All fluffy sheep are home!')}
    </div>
  `;
}

/* 5. Stargazer Hill — Partial Constellation Clues */
function renderStargazer(boot, g, activeId, controls) {
  const cur = g.current_constellation || { name: 'Constellation', options: [], steps_total: 4, clue_a: '', clue_b: '' };
  const nameA = getFirstName(getUserLabel(boot, g.observer_a_id));
  const nameB = getFirstName(getUserLabel(boot, g.observer_b_id));
  const stepIdx = (g.selected || []).length;
  const expectedActor = stepIdx % 2 === 0 ? g.observer_a_id : g.observer_b_id;
  const expectedName = getFirstName(getUserLabel(boot, expectedActor));
  const showClueA = state.localCoopDemo || activeId === g.observer_a_id;
  const showClueB = state.localCoopDemo || activeId === g.observer_b_id;

  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <h2>✨ Stargazer Hill — ${escapeHtml(cur.name)}</h2>
        <span class="pill-badge badge-lavender">Solved: ${g.solved} / ${g.goal} constellations</span>
      </div>
      ${controls}
      <div style="background:radial-gradient(circle at top,#383061,#1F1B3A);color:#FFF8EF;border-radius:16px;padding:20px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
          <span class="pill-badge badge-peach">Connected: ${(g.selected || []).join(' → ') || 'None yet'}</span>
          <span class="pill-badge badge-sage">Next star turn: ${escapeHtml(expectedName)} (Step ${stepIdx + 1}/${cur.steps_total})</span>
        </div>
        <div class="grid-2" style="margin-bottom:12px;">
          <div style="background:rgba(255,255,255,0.1);padding:12px;border-radius:12px;">
            <strong style="color:#FFD89C;">🔭 ${escapeHtml(nameA)}'s Sky Chart</strong>
            <p style="margin:4px 0 0;font-size:0.88rem;">${showClueA ? escapeHtml(cur.clue_a) : 'Hidden — ask your partner for their odd-step star clues!'}</p>
          </div>
          <div style="background:rgba(255,255,255,0.1);padding:12px;border-radius:12px;">
            <strong style="color:#A8C9B5;">🔭 ${escapeHtml(nameB)}'s Sky Chart</strong>
            <p style="margin:4px 0 0;font-size:0.88rem;">${showClueB ? escapeHtml(cur.clue_b) : 'Hidden — ask your partner for their even-step star clues!'}</p>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
          ${cur.options
            .map(
              (star) => `
                <button
                  class="btn btn-sm ${(g.selected || []).includes(star) ? 'btn-sage' : 'btn-secondary'}"
                  data-mg-game="stargazer"
                  data-mg-action="pick_star"
                  data-mg-value="${escapeHtml(star)}"
                  data-actor="${escapeHtml(expectedActor)}"
                  ${!canAct(activeId, expectedActor) || g.completed ? 'disabled' : ''}
                >
                  ⭐ ${escapeHtml(star)}
                </button>
              `
            )
            .join('')}
        </div>
        <p style="text-align:center;color:#FFD89C;margin:12px 0 0;font-weight:700;">${escapeHtml(g.feedback)}</p>
      </div>
      ${completionBanner(g.completed, 'Constellations mapped together!')}
    </div>
  `;
}

/* 6. Seaside Pier — Cooperative Fishing */
function renderPier(boot, g, activeId, controls) {
  const anglerName = getFirstName(getUserLabel(boot, g.angler_id));
  const netterName = getFirstName(getUserLabel(boot, g.netter_id));

  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <h2>🎣 Seaside Pier — Co-op Fishing</h2>
        <span class="pill-badge badge-sage">Catches Landed: ${g.caught} / ${g.goal}</span>
      </div>
      ${controls}
      <div style="background:linear-gradient(180deg,#E5F3F2,#C6E4E6);border:1px solid var(--wm-border);border-radius:16px;padding:18px;text-align:center;margin-bottom:14px;">
        <div style="font-size:2.4rem;">${g.cast ? (g.distance === 0 ? '🐟🥅✨' : '🎣🌊🐟') : '🌊🌅'}</div>
        <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:8px;">
          <span class="pill-badge badge-lavender">Distance to Pier: ${g.cast ? g.distance : '—'}</span>
          <span class="pill-badge ${g.tension >= 3 ? 'badge-coral' : 'badge-sage'}">Line Tension: ${g.tension}/3</span>
        </div>
        <p style="margin:10px 0 0;font-weight:700;">${escapeHtml(g.feedback)}</p>
      </div>

      <div class="grid-2">
        <div class="role-panel ${canAct(activeId, g.angler_id) ? '' : 'locked-role'}">
          <h4>🎣 Angler: ${escapeHtml(anglerName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Cast the line and ease tension whenever it gets tight!</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button
              class="btn btn-primary"
              style="flex:1;"
              data-mg-game="pier"
              data-mg-action="cast_line"
              data-actor="${escapeHtml(g.angler_id)}"
              ${!canAct(activeId, g.angler_id) || g.cast || g.completed ? 'disabled' : ''}
            >
              🎣 Cast Line
            </button>
            <button
              class="btn btn-secondary"
              style="flex:1;"
              data-mg-game="pier"
              data-mg-action="ease_tension"
              data-actor="${escapeHtml(g.angler_id)}"
              ${!canAct(activeId, g.angler_id) || !g.cast || g.completed ? 'disabled' : ''}
            >
              〰️ Ease Tension
            </button>
          </div>
        </div>

        <div class="role-panel ${canAct(activeId, g.netter_id) ? '' : 'locked-role'}">
          <h4>🥅 Netter: ${escapeHtml(netterName)}</h4>
          <p class="muted" style="font-size:0.85rem;">Reel gently when tension is low, then scoop at distance 0!</p>
          <button
            class="btn btn-sage"
            style="width:100%;"
            data-mg-game="pier"
            data-mg-action="reel_in"
            data-actor="${escapeHtml(g.netter_id)}"
            ${!canAct(activeId, g.netter_id) || !g.cast || g.completed ? 'disabled' : ''}
          >
            ${g.distance === 0 ? '🥅 Scoop Catch!' : '🔄 Reel Closer'}
          </button>
        </div>
      </div>
      ${completionBanner(g.completed, 'Harbour fishing adventure complete!')}
    </div>
  `;
}

/* 7. Puzzle Cottage — Two-Half Collaborative Riddles */
function renderPuzzle(boot, g, activeId, controls) {
  const puz = g.current_puzzle || { title: 'Riddle', options: [], clue_a: '', clue_b: '' };
  const nameA = getFirstName(getUserLabel(boot, g.clue_a_id));
  const nameB = getFirstName(getUserLabel(boot, g.clue_b_id));
  const showA = state.localCoopDemo || activeId === g.clue_a_id;
  const showB = state.localCoopDemo || activeId === g.clue_b_id;

  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <h2>🧩 Puzzle Cottage — ${escapeHtml(puz.title)}</h2>
        <span class="pill-badge badge-lavender">Unlocked: ${g.solved} / ${g.goal}</span>
      </div>
      ${controls}
      <div class="grid-2" style="margin-bottom:14px;">
        <div class="card card-peach" style="padding:14px;">
          <strong>📜 ${escapeHtml(nameA)}'s Clue Half</strong>
          <p style="margin:6px 0 0;">${showA ? escapeHtml(puz.clue_a) : 'Hidden — ask your partner to share Clue Half A!'}</p>
        </div>
        <div class="card card-sage" style="padding:14px;">
          <strong>📜 ${escapeHtml(nameB)}'s Clue Half</strong>
          <p style="margin:6px 0 0;">${showB ? escapeHtml(puz.clue_b) : 'Hidden — ask your partner to share Clue Half B!'}</p>
        </div>
      </div>

      <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-bottom:12px;">
        ${puz.options
          .map(
            (opt) => `
              <button
                class="btn btn-outline"
                data-mg-game="puzzle"
                data-mg-action="submit_answer"
                data-mg-value="${escapeHtml(opt)}"
                data-actor="${escapeHtml(activeId)}"
                ${g.completed ? 'disabled' : ''}
              >
                🔑 ${escapeHtml(opt)}
              </button>
            `
          )
          .join('')}
      </div>
      <p style="text-align:center;font-weight:700;margin:0;">${escapeHtml(g.feedback)}</p>
      ${completionBanner(g.completed, 'All Puzzle Cottage locks opened!')}
    </div>
  `;
}

/* 8. Serenity Springs — Floating Lanterns & Quiet Companionship */
function renderSprings(boot, g, activeId, controls) {
  return `
    <div class="card" style="background:linear-gradient(180deg,#FAF4FF,#EEF6F1);">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <h2>🪷 Serenity Springs — Floating Lanterns</h2>
        <span class="pill-badge badge-sage">${(g.lanterns || []).length} lantern${(g.lanterns || []).length === 1 ? '' : 's'} floating</span>
      </div>
      ${controls}
      <div style="background:#FFFFFF;border:1px solid var(--wm-border);border-radius:16px;padding:16px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
          <strong>Gentle Reflection Prompt</strong>
          <button class="btn btn-sm btn-outline" data-mg-game="springs" data-mg-action="next_prompt">
            ✨ New Prompt
          </button>
        </div>
        <p style="font-size:1.05rem;margin-bottom:0;">"${escapeHtml(g.prompt)}"</p>
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px;">
        ${
          (g.lanterns || []).length
            ? g.lanterns
                .map(
                  (l) => `
                    <div style="background:#FFF8EF;border:1px solid var(--wm-peach);border-radius:14px;padding:10px 14px;">
                      <div style="font-size:0.8rem;font-weight:700;color:var(--wm-coral-strong);">
                        🏮 ${escapeHtml(getFirstName(getUserLabel(boot, l.sender_id)))} floated a lantern:
                      </div>
                      <div>${escapeHtml(l.wish)}</div>
                    </div>
                  `
                )
                .join('')
            : '<p class="muted" style="text-align:center;">No lanterns on the pond yet—light the first one below.</p>'
        }
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <input
          id="springs-wish-input"
          class="input"
          style="flex:1;min-width:200px;"
          placeholder="Share a quiet thought or lantern wish as ${escapeHtml(getFirstName(getUserLabel(boot, activeId)))}..."
        />
        <button class="btn btn-primary" id="btn-springs-float" data-actor="${escapeHtml(activeId)}">
          🏮 Float Lantern
        </button>
      </div>
      <p class="muted" style="margin:10px 0 0;font-size:0.86rem;">${escapeHtml(g.feedback)}</p>
      ${completionBanner(g.completed, 'Both lanterns are glowing on Serenity Springs!')}
    </div>
  `;
}
