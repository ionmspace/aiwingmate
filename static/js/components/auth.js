import { escapeHtml, state } from '../state.js';

const AVATAR_OPTIONS = ['🦊', '🦦', '🦋', '🐼', '🐨', '🐰', '🦉', '🐬'];

export function renderAuthScreen(boot) {
  const tab = state.authTab === 'register' ? 'register' : 'login';
  const stats = boot.db_stats || { engine: 'SQLite', file: 'wingmate.db', counts: {} };

  return `
    <div class="demo-ribbon">
      <div class="demo-ribbon-left">
        <span class="pill-badge ${boot.gemini_configured ? 'badge-live' : 'badge-simulated'}">
          ${boot.gemini_configured ? '✨ Gemini API Ready' : '🧪 Simulated AI Fallback'}
        </span>
        <span class="pill-badge badge-lavender">
          🗄️ ${escapeHtml(stats.engine)} · ${stats.counts?.users ?? 0} accounts saved
        </span>
      </div>
      <div class="demo-ribbon-right">
        <span>Adults 18+ · Privacy-First AI Matchmaking</span>
      </div>
    </div>

    <main class="main-container" style="display:grid;place-items:center;padding-top:36px;">
      <section class="grid-2" style="width:100%;max-width:960px;align-items:stretch;">
        <div class="card card-peach" style="display:flex;flex-direction:column;justify-content:space-between;gap:20px;">
          <div>
            <div class="hero-eyebrow">
              <span>🏮 Wingmate</span>
              <span>·</span>
              <span>Let your AI break the ice.</span>
            </div>
            <h1 style="font-size:2rem;margin-bottom:12px;">
              My AI talks to your AI before I talk to you.
            </h1>
            <p class="muted">
              Create your own real account backed by Wingmate's SQLite database—or hop in with a 1-click demo persona to test the full AI-to-AI matchmaking, Lantern Quay, and Heart-to-Heart journey.
            </p>
          </div>

          <div style="background:#FFFFFF;border:1px solid var(--wm-border);border-radius:16px;padding:16px;">
            <strong style="display:block;margin-bottom:8px;">⚡ Quick Demo Login (for Hackathon Judging)</strong>
            <p class="muted" style="font-size:0.84rem;margin-bottom:12px;">
              Pre-seeded adult demo accounts (<code>maya@wingmate.demo</code> / <code>liam@wingmate.demo</code>, password <code>wingmate123</code>):
            </p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-secondary" data-demo-login="user_a">
                🦊 Sign in as Maya (Demo A)
              </button>
              <button type="button" class="btn btn-sm btn-sage" data-demo-login="user_b">
                🦦 Sign in as Liam (Demo B)
              </button>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="tab-bar" role="tablist" aria-label="Account Authentication" style="margin-bottom:18px;">
            <button
              type="button"
              role="tab"
              aria-selected="${tab === 'login' ? 'true' : 'false'}"
              class="tab-btn ${tab === 'login' ? 'active' : ''}"
              data-auth-tab="login"
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="${tab === 'register' ? 'true' : 'false'}"
              class="tab-btn ${tab === 'register' ? 'active' : ''}"
              data-auth-tab="register"
            >
              Create Account
            </button>
          </div>

          ${
            tab === 'login'
              ? `
                <form id="auth-login-form">
                  <div class="field-group">
                    <label class="field-label" for="login-email">Email</label>
                    <input
                      id="login-email"
                      class="input"
                      type="email"
                      placeholder="you@example.com or maya@wingmate.demo"
                      required
                    />
                  </div>
                  <div class="field-group">
                    <label class="field-label" for="login-password">Password</label>
                    <input
                      id="login-password"
                      class="input"
                      type="password"
                      placeholder="Enter your password"
                      required
                    />
                  </div>
                  <button type="submit" class="btn btn-primary" style="width:100%;">
                    Sign In to Wingmate
                  </button>
                </form>
              `
              : `
                <form id="auth-register-form">
                  <div class="field-group">
                    <label class="field-label" for="reg-name">Your Name or Nickname</label>
                    <input
                      id="reg-name"
                      class="input"
                      type="text"
                      placeholder="e.g. Chloe"
                      required
                    />
                  </div>
                  <div class="field-group">
                    <label class="field-label" for="reg-email">Email</label>
                    <input
                      id="reg-email"
                      class="input"
                      type="email"
                      placeholder="you@example.com"
                      required
                    />
                  </div>
                  <div class="field-group">
                    <label class="field-label" for="reg-password">Password (6+ characters)</label>
                    <input
                      id="reg-password"
                      class="input"
                      type="password"
                      minlength="6"
                      placeholder="Create a password"
                      required
                    />
                  </div>
                  <div class="field-group">
                    <label class="field-label">Pick Your Avatar</label>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      ${AVATAR_OPTIONS.map(
                        (em, idx) => `
                          <button
                            type="button"
                            class="btn btn-sm ${idx === 2 ? 'btn-primary' : 'btn-outline'}"
                            data-reg-avatar="${escapeHtml(em)}"
                          >
                            ${escapeHtml(em)}
                          </button>
                        `
                      ).join('')}
                    </div>
                    <input type="hidden" id="reg-avatar-input" value="🦋" />
                  </div>
                  <label style="display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:14px;font-size:0.9rem;">
                    <input type="checkbox" id="reg-age-18" required />
                    I confirm I am 18 years or older
                  </label>
                  <button type="submit" class="btn btn-primary" style="width:100%;">
                    Create Account &amp; Enter Wingmate
                  </button>
                </form>
              `
          }

          <div id="auth-error-box" style="margin-top:12px;"></div>
        </div>
      </section>
    </main>
  `;
}
