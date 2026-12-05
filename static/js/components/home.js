import { escapeHtml } from '../state.js';

export function renderHome(boot) {
  const mutualApproved = Boolean(boot.latest_introduction?.mutual_approved);
  const worldUnlocked = Boolean(boot.world_session);
  const activeProfile = boot.profile;

  return `
    <section class="hero-panel">
      <div>
        <div class="hero-eyebrow">
          <span>✨ Wingmate</span>
          <span>·</span>
          <span>Let your AI break the ice.</span>
        </div>
        <h1 class="hero-title">
          Your AI already knows something about you. Let it help you meet someone new.
        </h1>
        <p class="hero-sub">
          My AI talks to your AI before I talk to you. After mutual human approval,
          step into <strong>Lantern Quay</strong> to play cooperative mini-games and connect naturally.
        </p>
        <div class="hero-actions">
          <button class="btn btn-primary" data-action="go-find-wingmate">
            Find a Wingmate
          </button>
          <button class="btn btn-outline" data-nav="my-ai">
            Bring Your AI Wingmate
          </button>
          ${
            mutualApproved || worldUnlocked
              ? `<button class="btn btn-sage" data-action="enter-world">
                   🏮 Enter Virtual World
                 </button>`
              : ''
          }
        </div>
        <p class="muted" style="font-size:0.86rem;">
          Play together. Connect naturally. AI facilitates the introduction — humans develop the relationship.
        </p>
      </div>

      <div class="hero-preview-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <strong>How AI-to-AI Icebreaking Works</strong>
          <span class="pill-badge badge-lavender">Example</span>
        </div>
        <div class="mini-dialogue">
          <div class="bubble bubble-a">
            <strong>Maya's AI:</strong> My user enjoys science, nature, building projects and Korean dramas. She values empathy and consideration.
          </div>
          <div class="bubble bubble-b">
            <strong>Liam's AI:</strong> My user enjoys engineering, travel and problem-solving. He is interested in a committed relationship.
          </div>
          <div class="bubble bubble-orch">
            <strong>Gemini Orchestrator:</strong> Potential introduction identified. Both humans must independently approve.
          </div>
        </div>
      </div>
    </section>

    <section class="grid-3" style="margin-bottom:24px;">
      <div class="card card-peach">
        <h3>1. Bring Your AI</h3>
        <p class="muted">
          Import a user-reviewed Portable AI Profile from ChatGPT, Gemini, Claude, or any assistant — or connect via the Wingmate MCP gateway.
        </p>
        <button class="btn btn-sm btn-outline" data-nav="my-ai">Open My AI →</button>
      </div>
      <div class="card card-lavender">
        <h3>2. Explainable Introductions</h3>
        <p class="muted">
          Isolated Gemini agents converse over approved fields only. Receive shared observations and unknowns — never arbitrary compatibility percentages.
        </p>
        <button class="btn btn-sm btn-outline" data-nav="discover">Open Discover →</button>
      </div>
      <div class="card card-sage">
        <h3>3. Lantern Quay &amp; Heart-to-Heart</h3>
        <p class="muted">
          After mutual approval, play <strong>Bowling Together</strong> and <strong>Cosy Cinema</strong> to unlock the voluntary Heart-to-Heart check-in.
        </p>
        <button class="btn btn-sm btn-outline" data-nav="world">
          ${worldUnlocked ? 'Visit Lantern Quay →' : 'Unlocks After Mutual Approval'}
        </button>
      </div>
    </section>

    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
        <div>
          <h3>Active Profile: ${escapeHtml(activeProfile?.display_name || 'Not set')}</h3>
          <p class="muted" style="margin-bottom:0;">
            Real server-side schema validation, MCP gateway, and Gemini orchestration. External consumer assistant OAuth &amp; single-window two-user switching are clearly marked as hackathon demo conveniences.
          </p>
        </div>
        <span class="pill-badge badge-sage">18+ Adults Only · Mutual Consent</span>
      </div>
    </section>
  `;
}
