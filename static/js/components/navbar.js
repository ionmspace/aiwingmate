import { escapeHtml } from '../state.js';

const NAV_ITEMS = [
  { id: 'home', label: 'Home' },
  { id: 'my-ai', label: 'My AI' },
  { id: 'discover', label: 'Discover' },
  { id: 'world', label: 'Virtual World' },
  { id: 'connections', label: 'Connections' },
  { id: 'profile', label: 'Profile' },
];

export function renderHeader(boot, currentRoute) {
  const activeId = boot.active_user_id;
  const geminiLive = boot.gemini_configured;
  const worldUnlocked = Boolean(boot.world_session);

  return `
    <div class="demo-ribbon">
      <div class="demo-ribbon-left">
        <span class="pill-badge ${geminiLive ? 'badge-live' : 'badge-simulated'}">
          ${geminiLive ? '✨ Gemini API Configured' : '🧪 Simulated AI Fallback (Add GEMINI_API_KEY in .env)'}
        </span>
        <span>Demo Mode (Fictional Personas · Threshold: ${boot.adventure_threshold} activities)</span>
      </div>
      <div class="demo-ribbon-right">
        <span>Viewing as:</span>
        <div class="persona-switch" role="group" aria-label="Switch Demo User">
          <button class="persona-btn ${activeId === 'user_a' ? 'active' : ''}" data-switch-user="user_a">
            🦊 Maya (User A)
          </button>
          <button class="persona-btn ${activeId === 'user_b' ? 'active' : ''}" data-switch-user="user_b">
            🦦 Liam (User B)
          </button>
        </div>
        <button class="btn btn-sm btn-outline" id="btn-reset-demo" title="Reset demo conversation and world session">
          Reset Demo
        </button>
      </div>
    </div>

    <header class="topbar">
      <div class="topbar-inner">
        <button class="brand-mark" data-nav="home" aria-label="Wingmate Home">
          <span class="brand-icon">🏮</span>
          <span>Wingmate</span>
        </button>
        <nav class="nav-links" aria-label="Primary Navigation">
          ${NAV_ITEMS.map((item) => {
            const isActive = currentRoute === item.id;
            const locked = item.id === 'world' && !worldUnlocked;
            return `
              <button
                class="nav-btn ${isActive ? 'active' : ''} ${locked ? 'locked' : ''}"
                data-nav="${escapeHtml(item.id)}"
                aria-current="${isActive ? 'page' : 'false'}"
              >
                ${escapeHtml(item.label)}${locked ? ' 🔒' : ''}
              </button>
            `;
          }).join('')}
        </nav>
      </div>
    </header>
  `;
}
