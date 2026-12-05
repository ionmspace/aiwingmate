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
  const authUser = boot.auth_user;
  const geminiLive = boot.gemini_configured;
  const worldUnlocked = Boolean(boot.world_session);
  const incomingInvite =
    boot.world_session?.extra_state?.pending_invite?.invited_to === activeId;
  const stats = boot.db_stats || { counts: {} };

  return `
    <div class="demo-ribbon">
      <div class="demo-ribbon-left">
        <span class="pill-badge ${geminiLive ? 'badge-live' : 'badge-simulated'}">
          ${geminiLive ? '✨ Gemini Live' : '🧪 Simulated Fallback'}
        </span>
        <span class="pill-badge badge-lavender" title="Persisted in SQLite database">
          🗄️ SQLite (${stats.counts?.users ?? 0} users · ${stats.counts?.agent_conversations ?? 0} chats)
        </span>
        ${
          authUser
            ? `<span>Signed in: <strong>${escapeHtml(authUser.display_name)}</strong> (${escapeHtml(authUser.email)})</span>`
            : ''
        }
      </div>
      <div class="demo-ribbon-right">
        <span>Quick Switch:</span>
        <div class="persona-switch" role="group" aria-label="Quick Demo Login Switch">
          <button class="persona-btn ${activeId === 'user_a' ? 'active' : ''}" data-switch-user="user_a">
            🦊 Maya
          </button>
          <button class="persona-btn ${activeId === 'user_b' ? 'active' : ''}" data-switch-user="user_b">
            🦦 Liam
          </button>
        </div>
        <button class="btn btn-sm btn-outline" id="btn-reset-demo" title="Reset demo conversation and world session">
          Reset Demo
        </button>
        <button class="btn btn-sm btn-danger" id="btn-logout">
          Sign Out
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
                ${escapeHtml(item.label)}${locked ? ' 🔒' : item.id === 'world' && incomingInvite ? ' 💌' : ''}
              </button>
            `;
          }).join('')}
        </nav>
      </div>
    </header>
  `;
}
