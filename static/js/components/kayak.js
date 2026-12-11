import { escapeHtml, getFirstName, getUserLabel, showToast } from '../state.js';

const positionX = (offset) => 50 + offset * 12;
const positionY = (distance, finish) => 87 - (distance / finish) * 69;
const formatClock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function timeLeft(deadline, clock) {
  const now = clock ? clock.serverTime + (performance.now() - clock.observedAt) : Date.now();
  return Math.max(0, Math.ceil(deadline - now / 1000));
}

export function renderKayak(boot, session) {
  const game = session.extra_state.mini_games.kayak;
  const player = boot.active_user_id;
  const side = player === session.user_a_id ? 'left' : 'right';
  const gate = game.gates[game.gates_passed];
  const finish = game.gates.at(-1).distance;
  const strokeNumber = game.strokes.left + game.strokes.right;
  const offset = game.offset ?? game.lane ?? 0;
  const heading = (game.heading ?? 0) * 180 / Math.PI;
  const name = (id) => escapeHtml(getFirstName(getUserLabel(boot, id)));
  const finished = game.completed || game.timed_out;
  const started = game.deadline_at != null;
  const waiting = !finished && !started && game.ready_sides?.includes(side);
  const action = finished ? 'new_trip' : started ? 'paddle' : 'ready';
  const elapsed = game.finished_at != null && game.started_at != null
    ? Math.max(0, Math.ceil(game.finished_at - game.started_at)) : null;
  const clockLabel = game.completed ? 'Docking time' : 'Time left';
  const clockValue = game.completed ? (elapsed == null ? 'Complete' : formatClock(elapsed))
    : formatClock(game.timed_out ? 0 : started ? timeLeft(game.deadline_at, boot.gameClock) : game.duration_seconds);

  return `
    <section class="kayak-game" data-visit="${escapeHtml(session.session_id)}" data-player="${escapeHtml(player)}"
             data-trip="${game.trip}" data-next-stroke="${game.strokes[side] + 1}"
             data-deadline="${game.deadline_at ?? ''}" aria-labelledby="kayak-title">
      <header class="kayak-header">
        <h2 id="kayak-title">Moonlight Kayaks</h2>
        <p>Alternate paddles for a straighter glide. A left stroke turns the bow right, and a right stroke turns it left.</p>
      </header>
      <div class="kayak-layout">
        <div class="kayak-course" aria-hidden="true">
          <div class="kayak-water"></div>
          <div class="kayak-dock"></div>
          ${game.gates.map((marker, index) => `
            <div class="kayak-gate ${index === game.gates_passed ? 'is-next' : ''} ${index < game.gates_passed ? 'is-passed' : ''}"
                 style="--x:${positionX(marker.lane)}%;--y:${positionY(marker.distance, finish)}%;">
              <span></span><span></span>
            </div>`).join('')}
          <div class="kayak-boat" data-stroke="${strokeNumber}" data-last-side="${game.last_side || ''}"
               style="--x:${positionX(offset)}%;--y:${positionY(game.distance, finish)}%;--heading:${heading}deg;">
            <span class="kayak-wake"></span>
            <span class="kayak-hull"><i></i><i></i></span>
            <span class="kayak-oar kayak-oar-left"></span>
            <span class="kayak-oar kayak-oar-right"></span>
          </div>
        </div>
        <div class="kayak-controls">
          <ul class="kayak-roles" aria-label="Paddlers">
            <li ${side === 'left' ? 'class="is-yours"' : ''}><strong>${name(session.user_a_id)}</strong><span>Left paddle${side === 'left' ? ' · you' : ''}</span></li>
            <li ${side === 'right' ? 'class="is-yours"' : ''}><strong>${name(session.user_b_id)}</strong><span>Right paddle${side === 'right' ? ' · you' : ''}</span></li>
          </ul>
          <div class="kayak-timer">
            <span>${clockLabel}</span>
            <strong class="kayak-clock-value" data-kayak-clock role="timer" aria-label="${clockLabel}">${clockValue}</strong>
          </div>
          <div class="kayak-status" role="status">
            ${game.timed_out ? '<p><strong>Time’s up.</strong></p><p>You can start another trip together.</p>'
              : !started && !game.completed ? `<p><strong>Ready to launch?</strong></p><p>${waiting
                ? 'Your paddle is ready. Waiting for your partner.'
                : `The ${game.duration_seconds}-second clock starts when you’re both ready.`}</p>`
              : `<p>${gate ? `Next: <strong>${escapeHtml(gate.name)}</strong>` : '<strong>Moored at Moonlit Dock</strong>'}</p>
                 <p>${escapeHtml(game.feedback)}</p>`}
          </div>
          <label class="kayak-progress">
            ${game.gates_passed} of ${game.gates.length} lantern gates
            <progress value="${game.gates_passed}" max="${game.gates.length}"></progress>
          </label>
          <button type="button" class="btn btn-primary" data-kayak-action="${action}" ${waiting ? 'aria-disabled="true"' : ''}>
            ${finished ? 'Paddle again' : started ? `Paddle ${side}` : waiting ? 'Waiting for partner' : 'Ready'}
          </button>
        </div>
      </div>
    </section>`;
}

export function bindKayak(panel, previous, restoreFocus, clock, send) {
  const boat = panel.querySelector('.kayak-boat');
  const lastBoat = previous?.querySelector('.kayak-boat');
  const button = panel.querySelector('[data-kayak-action]');
  if (lastBoat && panel.dataset.visit === previous.dataset.visit && panel.dataset.trip === previous.dataset.trip) {
    boat.replaceWith(lastBoat);
    lastBoat.getBoundingClientRect();
    lastBoat.style.cssText = boat.style.cssText;
    if (lastBoat.dataset.stroke !== boat.dataset.stroke) {
      const side = boat.dataset.lastSide;
      const angle = side === 'left' ? 28 : -28;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        lastBoat.querySelector(`.kayak-oar-${side}`).animate(
          [{ rotate: '0deg' }, { rotate: `${angle}deg` }, { rotate: '0deg' }],
          { duration: 420, easing: 'ease-in-out' },
        );
        lastBoat.querySelector('.kayak-wake').animate(
          [{ opacity: 0.95, scale: '0.7' }, { opacity: 0.45, scale: '1.2' }],
          { duration: 690, easing: 'ease-out' },
        );
      }
      lastBoat.dataset.stroke = boat.dataset.stroke;
    }
  }
  if (restoreFocus && panel.dataset.visit === previous?.dataset.visit && panel.dataset.player === previous?.dataset.player) {
    button.focus({ preventScroll: true });
  }

  if (button.dataset.kayakAction === 'paddle') {
    const deadline = Number(panel.dataset.deadline);
    const clockValue = panel.querySelector('[data-kayak-clock]');
    const refreshClock = () => {
      if (!panel.isConnected) return false;
      const remaining = timeLeft(deadline, clock);
      const formatted = formatClock(remaining);
      if (clockValue.textContent !== formatted) clockValue.textContent = formatted;
      clockValue.classList.toggle('is-low', remaining <= 10);
      // The server supplies the final result on the next poll.
      if (remaining === 0) button.disabled = true;
      return remaining > 0;
    };
    if (refreshClock()) {
      const timer = setInterval(() => {
        if (!refreshClock()) clearInterval(timer);
      }, 200);
    }
  }

  let submitting = false;
  button.addEventListener('click', async () => {
    if (submitting || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
    submitting = true;
    button.setAttribute('aria-disabled', 'true');
    const fields = { trip: Number(panel.dataset.trip), stroke: Number(panel.dataset.nextStroke) };
    try {
      await send(button.dataset.kayakAction, fields);
    } catch (err) {
      showToast(err.message);
    } finally {
      submitting = false;
      button.removeAttribute('aria-disabled');
    }
  });
}
