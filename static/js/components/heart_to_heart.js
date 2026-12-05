import { escapeHtml, getUserLabel } from '../state.js';

export function renderHeartToHeart(boot, session) {
  const h = session.heart_to_heart;
  const activeId = boot.active_user_id;
  const nameA = getUserLabel(boot, session.user_a_id);
  const nameB = getUserLabel(boot, session.user_b_id);
  const suggestions = boot.heart_to_heart_suggestions || [];
  const questions = boot.heart_to_heart_questions || [];
  const messages = h.messages || [];

  return `
    <section class="hth-scene">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <span class="pill-badge badge-peach">Human-to-Human Only · No AI Impersonation</span>
          <h2 style="margin-top:8px;">💫 Heart-to-Heart by the Alpine Lake</h2>
        </div>
        <span style="font-size:0.85rem;color:#E2DAF5;">
          No timers · Answer at your own pace · Postpone anytime
        </span>
      </div>

      <svg class="hth-lake-svg" viewBox="0 0 800 180" role="img" aria-label="Starry alpine lake with both avatars sitting together">
        <defs>
          <linearGradient id="nightLake" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#1E1B3A" />
            <stop offset="60%" stop-color="#322C5A" />
            <stop offset="100%" stop-color="#1D334A" />
          </linearGradient>
        </defs>
        <rect width="800" height="180" fill="url(#nightLake)" />
        <!-- Stars -->
        <circle cx="95" cy="30" r="2" fill="#FFD89C" />
        <circle cx="180" cy="48" r="1.5" fill="#FFF8EF" />
        <circle cx="290" cy="24" r="2.2" fill="#FFD89C" />
        <circle cx="510" cy="34" r="2" fill="#FFF8EF" />
        <circle cx="640" cy="26" r="2.2" fill="#FFD89C" />
        <circle cx="720" cy="52" r="1.5" fill="#FFF8EF" />
        <!-- Mountains -->
        <polygon points="0,120 140,54 290,120" fill="#2A264E" />
        <polygon points="210,120 390,44 580,120" fill="#322D5B" />
        <polygon points="480,120 650,56 800,120" fill="#272348" />
        <!-- Lake -->
        <rect x="0" y="120" width="800" height="60" fill="#25415C" />
        <ellipse cx="400" cy="148" rx="180" ry="6" fill="rgba(255,216,156,0.22)" />
        <!-- Pier & avatars sitting together -->
        <rect x="330" y="106" width="140" height="16" rx="6" fill="#8C6B4E" />
        <circle cx="378" cy="96" r="16" fill="#FFE7E3" />
        <text x="378" y="102" text-anchor="middle" font-size="16">🦊</text>
        <circle cx="422" cy="96" r="16" fill="#E8F4ED" />
        <text x="422" y="102" text-anchor="middle" font-size="16">🦦</text>
        <text x="400" y="168" text-anchor="middle" font-size="12" fill="#FFD89C" font-family="Nunito Sans, sans-serif">
          ${escapeHtml(nameA.split(' ')[0])} &amp; ${escapeHtml(nameB.split(' ')[0])} sitting together under the stars
        </text>
      </svg>

      <div style="margin-bottom:16px;">
        <label style="display:block;font-weight:700;color:#FFD89C;margin-bottom:6px;">
          Choose a gentle check-in question to ask:
        </label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${questions
            .map(
              (q) => `
                <button
                  class="hth-suggestion"
                  style="${h.active_question === q ? 'background:rgba(255,216,156,0.34);border-color:#FFD89C;' : ''}"
                  data-hth-question="${escapeHtml(q)}"
                >
                  ${escapeHtml(q)}
                </button>
              `
            )
            .join('')}
        </div>
      </div>

      <div style="background:rgba(255,255,255,0.08);border-radius:16px;padding:18px;margin-bottom:16px;">
        <div style="font-size:0.84rem;color:#C8B6E8;margin-bottom:4px;">Current Check-in Prompt</div>
        <h3 style="margin-bottom:12px;font-size:1.35rem;">"${escapeHtml(h.active_question)}"</h3>

        ${
          messages.length
            ? messages
                .map(
                  (m) => `
                    <div class="hth-bubble">
                      <div style="font-size:0.8rem;color:#FFD89C;font-weight:700;margin-bottom:3px;">
                        ${escapeHtml(getUserLabel(boot, m.sender_id))} · Prompt: "${escapeHtml(m.question)}"
                      </div>
                      <div>${escapeHtml(m.text)}</div>
                    </div>
                  `
                )
                .join('')
            : `<p style="color:#E2DAF5;margin-bottom:0;">No reply yet—take all the time you need. Only humans write here.</p>`
        }
      </div>

      <div style="margin-bottom:12px;">
        <div style="font-size:0.86rem;color:#FFD89C;font-weight:700;margin-bottom:8px;">
          Voluntary response ideas for ${escapeHtml(getUserLabel(boot, activeId))} (or write your own):
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          ${suggestions
            .map(
              (s) => `
                <button class="hth-suggestion" data-hth-suggest="${escapeHtml(s)}">
                  ${escapeHtml(s)}
                </button>
              `
            )
            .join('')}
        </div>
        <textarea
          id="hth-reply-input"
          class="textarea"
          placeholder="Share honestly in your own words..."
          style="background:rgba(255,255,255,0.95);color:#343047;"
        ></textarea>
      </div>

      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        <button class="btn btn-primary" id="btn-hth-send">Send Human Reply</button>
        <button class="btn btn-secondary" id="btn-hth-postpone">I'd rather answer later</button>
        <button class="btn btn-outline" id="btn-hth-decline" style="background:rgba(255,255,255,0.9);">
          Skip Check-in
        </button>
        <button class="btn btn-sage" data-nav="connections">Continue to Connection Choices →</button>
      </div>
    </section>
  `;
}
