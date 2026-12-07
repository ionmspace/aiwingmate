import { aiProviderLabel, escapeHtml, state } from '../state.js';
import { renderQuayArtwork } from './home.js';
import { WINGMATE_WORDMARK } from './brand.js';

const AVATAR_OPTIONS = ['🦊', '🦦', '🦋', '🐼', '🐨', '🐰', '🦉', '🐬'];

const SOCIAL_MESSAGES = {
  cancelled: 'Sign-in was cancelled. Choose a sign-in method to try again.',
  failed: 'We couldn’t verify that sign-in. Please try again.',
  'link-needed': 'An account with that email already exists. Sign in the original way, then link this provider in Profile.',
};

export function renderAuthScreen(boot) {
  const signIn = window.location.pathname === '/sign-in';
  return signIn ? renderSignIn(boot) : renderWelcome(boot);
}

function masthead(signIn) {
  return `
    <header class="quay-masthead">
      <a href="/" class="quay-wordmark" aria-label="Wingmate home">${WINGMATE_WORDMARK}</a>
      <div class="quay-masthead-right">
        <span>18+</span>
        <a class="quay-account-link" href="${signIn ? '/' : '/sign-in'}">${signIn ? 'Back to demo' : 'Sign in'}</a>
      </div>
    </header>`;
}

function renderWelcome(boot) {
  return `
    <main class="quay-welcome">
      ${masthead(false)}
      <section class="quay-split">
        <div class="quay-welcome-copy">
          <h1>Meet over <br />something <span>fun.</span></h1>
          <p>Let your AI suggest a first move, then meet for a game at Lantern Quay. You both decide where it goes from there.</p>
          <div class="quay-demo">
            <h2>Try the demo</h2>
            <p>Pick a fictional profile to explore both sides of an introduction.</p>
            <div class="quay-actions">
              <button type="button" class="btn btn-primary" data-demo-login="user_a">Play as Maya</button>
              <button type="button" class="btn btn-outline" data-demo-login="user_b">Play as Liam</button>
            </div>
            <p class="quay-provider">${boot.ai_configured ? `AI provider · ${aiProviderLabel(boot.ai_provider)}` : 'AI mode · Simulated fallback'}</p>
          </div>
        </div>
        ${renderQuayArtwork()}
      </section>
    </main>`;
}

function renderSignIn(boot) {
  const registering = state.authTab === 'register';
  const social = boot.social_login || {};
  const providers = social.providers || [];
  const pending = providers.find(({ id }) => id === social.pending);
  const message = SOCIAL_MESSAGES[new URLSearchParams(window.location.search).get('social')] || '';
  return `
    <main class="quay-welcome signin-page">
      ${masthead(true)}
      <section class="signin-layout">
        <figure class="signin-art">
          <img src="/images/lantern-quay.jpg" width="1024" height="1536" alt="" />
          <figcaption>Lantern Quay</figcaption>
        </figure>
        <div class="signin-card">
          <h1>${pending ? 'Finish setting up' : registering ? 'Join Wingmate' : 'Sign in to Wingmate'}</h1>
          ${message ? `<p class="signin-notice" role="status">${escapeHtml(message)}</p>` : ''}
          ${pending ? `
            <p class="signin-subtitle">One last step after signing in with ${escapeHtml(pending.label)}. Choose the name people will see in Wingmate.</p>
            <form id="auth-social-form">
              <div class="field-group">
                <label class="field-label" for="social-name">Name or nickname</label>
                <input class="input" id="social-name" maxlength="60" autocomplete="nickname" required />
              </div>
              <label class="signin-age"><input type="checkbox" id="social-age" required /> I am 18 or older</label>
              <button class="btn btn-primary signin-submit" type="submit">Create my account</button>
            </form>
          ` : `
            ${providers.length ? `
              <div class="signin-providers">
                ${providers.map(({ id, label }) => `
                  <a class="btn btn-outline" href="/api/auth/social/${escapeHtml(id)}/start"
                     ${id === 'chatgpt' ? 'data-oai-siwc-button' : ''}>Continue with ${escapeHtml(label)}</a>
                `).join('')}
              </div>
              <div class="signin-divider"><span>or use email</span></div>
            ` : ''}
            <div class="signin-tabs" role="group" aria-label="Email account">
              <button type="button" class="tab-btn ${registering ? '' : 'active'}"
                      aria-pressed="${!registering}" data-auth-tab="login">Sign in</button>
              <button type="button" class="tab-btn ${registering ? 'active' : ''}"
                      aria-pressed="${registering}" data-auth-tab="register">Create account</button>
            </div>
            ${registering ? renderRegisterForm() : renderLoginForm()}
          `}
          <div id="auth-error-box" role="status"></div>
        </div>
      </section>
    </main>`;
}

function renderLoginForm() {
  return `
    <form id="auth-login-form">
      <div class="field-group">
        <label class="field-label" for="login-email">Email</label>
        <input id="login-email" class="input" type="email" autocomplete="email" required />
      </div>
      <div class="field-group">
        <label class="field-label" for="login-password">Password</label>
        <input id="login-password" class="input" type="password" autocomplete="current-password" required />
      </div>
      <button type="submit" class="btn btn-primary signin-submit">Sign in</button>
    </form>`;
}

function renderRegisterForm() {
  return `
    <form id="auth-register-form">
      <div class="field-group">
        <label class="field-label" for="reg-name">Name or nickname</label>
        <input id="reg-name" class="input" type="text" maxlength="60" autocomplete="nickname" required />
      </div>
      <div class="field-group">
        <label class="field-label" for="reg-email">Email</label>
        <input id="reg-email" class="input" type="email" autocomplete="email" required />
      </div>
      <div class="field-group">
        <label class="field-label" for="reg-password">Password (6+ characters)</label>
        <input id="reg-password" class="input" type="password" minlength="6" autocomplete="new-password" required />
      </div>
      <div class="field-group">
        <span class="field-label">Avatar</span>
        <div class="signin-avatars" role="group" aria-label="Choose your avatar">
          ${AVATAR_OPTIONS.map((emoji, index) => `
            <button type="button" class="btn btn-sm ${index === 2 ? 'btn-primary' : 'btn-outline'}"
                    aria-pressed="${index === 2}" data-reg-avatar="${escapeHtml(emoji)}">${escapeHtml(emoji)}</button>`
          ).join('')}
        </div>
        <input type="hidden" id="reg-avatar-input" value="🦋" />
      </div>
      <label class="signin-age"><input type="checkbox" id="reg-age-18" required /> I am 18 or older</label>
      <button type="submit" class="btn btn-primary signin-submit">Create my account</button>
    </form>`;
}
