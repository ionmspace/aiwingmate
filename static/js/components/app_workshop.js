import { escapeHtml, getFirstName, getUserLabel } from '../state.js';

export function renderWorkshop(boot, session) {
  const game = session.extra_state.mini_games.workshop;
  const { themes, behaviors } = boot.workshop_catalog;
  const isDesigner = boot.active_user_id === game.designer_id;
  const designer = escapeHtml(getFirstName(getUserLabel(boot, game.designer_id)));
  const maker = escapeHtml(getFirstName(getUserLabel(boot, game.maker_id)));
  const appName = game.design?.name || 'Your mini app';
  const theme = game.design?.theme || 'harbour';
  const behavior = behaviors[game.behavior];
  const live = Boolean(game.design && behavior);
  const [icon, output] = behavior
    ? (game.uses ? behavior.results[(game.uses - 1) % behavior.results.length] : behavior.initial)
    : ['✨', 'Your first screen'];
  const tested = game.tested_by.includes(boot.active_user_id);

  return `
    <section class="workshop" aria-labelledby="workshop-title" data-workshop-version="${game.version}"
             data-visit="${escapeHtml(session.session_id)}" data-actor="${escapeHtml(boot.active_user_id)}">
      <header class="workshop-header">
        <div>
          <h2 id="workshop-title">Lantern Lab</h2>
          <p>${designer} designs the screen. ${maker} gives the button something to do. Then both try the app.</p>
        </div>
        ${game.completed ? '<button type="button" class="btn btn-outline" data-workshop-action="new_project">Build another · swap roles</button>' : ''}
      </header>

      <div class="workshop-grid">
        <div class="workshop-controls">
          <section class="workshop-task">
            <h3>The screen <span>${game.design ? 'Ready' : (isDesigner ? 'Your turn' : 'With ' + designer)}</span></h3>
            ${game.design ? `<p><strong>${escapeHtml(appName)}</strong> in ${escapeHtml(themes[theme])}</p>`
              : isDesigner ? `
                <form id="workshop-design">
                  <label for="workshop-name">App name</label>
                  <input class="input" id="workshop-name" name="name" maxlength="42" placeholder="e.g. Our Little Garden" required />
                  <fieldset>
                    <legend>Theme</legend>
                    <div class="workshop-options">
                      ${Object.entries(themes).map(([id, label], index) => `
                        <label class="workshop-option">
                          <input type="radio" name="theme" value="${escapeHtml(id)}" ${index === 0 ? 'checked' : ''} />
                          <span class="workshop-swatch" data-workshop-theme="${escapeHtml(id)}" aria-hidden="true"></span>
                          ${escapeHtml(label)}
                        </label>
                      `).join('')}
                    </div>
                  </fieldset>
                  <button class="btn btn-primary" type="submit">Send my design</button>
                </form>
              ` : `<p>${designer} is choosing the name and colours.</p>`}
          </section>

          <section class="workshop-task">
            <h3>The button <span>${behavior ? 'Ready' : (!isDesigner ? 'Your turn' : 'With ' + maker)}</span></h3>
            ${behavior ? `<p>${escapeHtml(behavior.name)}</p>`
              : !isDesigner ? `
                <form id="workshop-behavior">
                  <fieldset>
                    <legend>What should it do?</legend>
                    <div class="workshop-options">
                      ${Object.entries(behaviors).map(([id, option]) => `
                        <label class="workshop-option">
                          <input type="radio" name="behavior" value="${escapeHtml(id)}" required />
                          ${escapeHtml(option.name)}
                        </label>
                      `).join('')}
                    </div>
                  </fieldset>
                  <button class="btn btn-primary" type="submit">Wire up the button</button>
                </form>
              ` : `<p>${maker} is deciding how the app will work.</p>`}
          </section>

          ${live ? `<p class="workshop-progress" role="status">${game.completed
            ? 'You built and tested it together. Lantern Lab is complete.'
            : tested ? 'You tested it. Now it’s your partner’s turn to try.'
            : 'Your app is ready. Press its button on your screen to test it.'}</p>` : ''}
        </div>

        <div class="workshop-preview" aria-label="Shared mini-app preview">
          <div class="workshop-phone" data-workshop-theme="${escapeHtml(theme)}">
            <div class="workshop-phone-status">${live ? 'Ready to run' : 'Preview'}</div>
            <h3 id="workshop-preview-name">${escapeHtml(appName)}</h3>
            <div class="workshop-result" aria-live="polite">
              <span aria-hidden="true">${escapeHtml(icon)}</span>
              <strong>${escapeHtml(output)}</strong>
            </div>
            <button type="button" class="btn workshop-app-button" data-workshop-action="try_app" ${live ? '' : 'disabled'}>
              ${escapeHtml(behavior?.button || 'Your app button')}
            </button>
            ${live ? `<p class="workshop-run-count">${game.tested_by.length} / 2 builders tested this app</p>`
              : '<p class="workshop-run-count">Waiting for both parts</p>'}
          </div>
        </div>
      </div>
    </section>
  `;
}
