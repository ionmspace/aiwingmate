import { escapeHtml, getFirstName, getUserLabel, showToast } from '../state.js';

export function renderTypingRace(boot, session) {
  const race = session.extra_state.mini_games.typing;
  const player = boot.active_user_id;
  const racers = [session.user_a_id, session.user_b_id];
  const partner = racers.find((id) => id !== player);
  const label = (id) => escapeHtml(getFirstName(getUserLabel(boot, id)));
  const finished = Object.hasOwn(race.finishes, player);
  const ready = race.ready.includes(player);
  const started = race.starts_at !== null;
  const waitingForStart = started && !race.winner && Date.now() < race.starts_at * 1000;

  return `
    <section class="typing-race" data-visit="${escapeHtml(session.session_id)}"
             data-player="${escapeHtml(player)}" data-round="${race.round}"
             data-starts-at="${race.starts_at ?? ''}" aria-labelledby="typing-title">
      <h2 id="typing-title">Typing Lanterns</h2>
      <p>Type the same line as your partner. The first exact finish wins.</p>
      <ul class="typing-scoreboard" aria-label="Racer status">
        ${racers.map((id) => `
          <li>
            <strong>${label(id)}${id === player ? ' (you)' : ''}</strong>
            <span>${Object.hasOwn(race.finishes, id) ? `${race.finishes[id].toFixed(2)} s`
              : started ? 'Racing' : race.ready.includes(id) ? 'Ready' : 'Getting ready'}</span>
          </li>`).join('')}
      </ul>
      <p role="status" class="typing-status">
        ${race.completed ? `${label(race.winner)} wins! You both finished.`
          : race.winner ? `${label(race.winner)} finished first. ${finished ? `Waiting for ${label(partner)}.` : 'Keep going!'}`
          : started ? waitingForStart ? 'Both ready. Get set…' : 'Go!'
          : ready ? `Waiting for ${label(partner)} to get ready.` : 'The race starts after you both press Ready.'}
      </p>
      ${!started ? `<button type="button" class="btn btn-primary" data-typing-action="ready" ${ready ? 'disabled' : ''}>Ready</button>` : ''}
      ${started && !finished ? `
        <form class="typing-form" ${waitingForStart ? 'hidden' : ''}>
          <p class="typing-passage" id="typing-passage">${escapeHtml(race.passage)}</p>
          <label for="typing-text">Type the line above</label>
          <input id="typing-text" name="text" type="text" autocomplete="off" autocapitalize="off"
                 spellcheck="false" maxlength="${race.passage.length}" aria-describedby="typing-passage">
          <progress max="${race.passage.length}" value="0" aria-label="Your typing progress"></progress>
          <button type="submit" class="btn btn-primary" disabled>Finish</button>
        </form>` : ''}
      ${race.completed ? '<button type="button" class="btn btn-primary" data-typing-action="next_round">Race again</button>' : ''}
    </section>`;
}

export function bindTypingRace(panel, draft, send) {
  const form = panel.querySelector('form');
  const input = form?.elements.text;
  const finish = form?.querySelector('button');
  let submitting = false;
  const updateProgress = () => {
    const passage = panel.querySelector('.typing-passage').textContent;
    let matched = 0;
    while (matched < input.value.length && input.value[matched] === passage[matched]) matched += 1;
    form.querySelector('progress').value = matched;
    finish.disabled = submitting || matched !== passage.length;
  };

  if (draft && input && Object.entries(draft.race).every(([key, value]) => panel.dataset[key] === value)) {
    input.value = draft.text;
    updateProgress();
    if (draft.focused && !form.hidden) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(draft.start, draft.end);
    }
  }
  if (form?.hidden) {
    setTimeout(() => {
      if (!panel.isConnected) return;
      form.hidden = false;
      panel.querySelector('.typing-status').textContent = 'Go!';
    }, Math.max(0, Number(panel.dataset.startsAt) * 1000 - Date.now()));
  }
  input?.addEventListener('input', updateProgress);

  const submit = async (button, action, fields = {}) => {
    if (submitting || button.disabled) return;
    submitting = true;
    button.disabled = true;
    try {
      await send(action, fields);
    } catch (err) {
      showToast(err.message);
    } finally {
      submitting = false;
      button.disabled = false;
      if (input) updateProgress();
    }
  };
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.hidden) submit(finish, 'finish', { text: input.value });
  });
  for (const button of panel.querySelectorAll('[data-typing-action]')) {
    button.addEventListener('click', () => submit(button, button.dataset.typingAction));
  }
}
