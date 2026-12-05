import { escapeHtml, state } from '../state.js';

const AVATAR_CHOICES = ['🦊', '🦦', '🐼', '🐨', '🐰', '🦋'];

export function renderMyAi(boot) {
  const providers = boot.providers || [];
  const profile = boot.profile;
  const connected = boot.connected_mcp_clients || [];
  const activeTab = state.myAiTab === 'portable' ? 'portable' : 'mcp';

  return `
    <section style="margin-bottom:18px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;">
        <div>
          <h1>Bring your AI Wingmate</h1>
          <p class="muted" style="margin-bottom:0;">
            Choose how to bring your AI context into Wingmate. No raw chat history or personal API keys required.
          </p>
        </div>
        <span class="pill-badge badge-lavender">Layer 1 &amp; Layer 2 Interoperability</span>
      </div>
    </section>

    <div class="tab-bar" role="tablist" aria-label="AI Integration Modes">
      <button
        type="button"
        role="tab"
        aria-selected="${activeTab === 'mcp' ? 'true' : 'false'}"
        class="tab-btn ${activeTab === 'mcp' ? 'active' : ''}"
        data-myai-tab="mcp"
      >
        🔌 1) Connect by MCP
      </button>
      <button
        type="button"
        role="tab"
        aria-selected="${activeTab === 'portable' ? 'true' : 'false'}"
        class="tab-btn ${activeTab === 'portable' ? 'active' : ''}"
        data-myai-tab="portable"
      >
        💬 2) Ask Your AI &amp; Paste Reply
      </button>
    </div>

    ${
      activeTab === 'mcp'
        ? renderMcpTab(boot, providers, connected)
        : renderPortableTab(boot, profile)
    }
  `;
}

function renderMcpTab(boot, providers, connected) {
  const tools = boot.mcp_tools || [];
  const selectedToolName = state.mcpSelectedTool || 'find_candidates';
  const selectedTool = tools.find((t) => t.name === selectedToolName) || tools[0];
  const tokenForConfig = state.mcpFreshToken?.token || 'YOUR_WINGMATE_MCP_TOKEN';
  const stdioPath = boot.mcp_stdio_path || 'C:/Users/USER/wingmate/mcp_stdio.py';
  const httpEndpoint = `${window.location.origin}/mcp`;

  const clientConfigJson = JSON.stringify(
    {
      mcpServers: {
        wingmate: {
          command: 'python',
          args: [stdioPath],
          env: {
            WINGMATE_MCP_TOKEN: tokenForConfig,
          },
        },
      },
    },
    null,
    2
  );

  return `
    <section class="grid-4" style="margin-bottom:22px;">
      ${providers
        .map((p) => {
          const isRealConnected = connected.some((c) => c.provider === p.id);
          return `
            <article class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:12px;">
              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
                  <span style="font-size:1.6rem;">${escapeHtml(p.icon)}</span>
                  <span class="pill-badge ${isRealConnected ? 'badge-live' : 'badge-simulated'}">
                    ${isRealConnected ? 'MCP Token Active' : escapeHtml(p.mode_a_label)}
                  </span>
                </div>
                <h3>${escapeHtml(p.name)}</h3>
                <p class="muted" style="font-size:0.86rem;">${escapeHtml(p.capabilities)}</p>
                <p style="font-size:0.8rem;margin-bottom:0;">
                  <strong>Scope:</strong> ${escapeHtml(p.sharing_scope)}
                </p>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn btn-sm btn-primary" data-mint-mcp="${escapeHtml(p.id)}">
                  ${isRealConnected ? '🔑 New MCP Token' : '🔌 Connect via MCP'}
                </button>
                <button class="btn btn-sm btn-outline" data-myai-tab="portable">
                  Use Chat Reply →
                </button>
              </div>
            </article>
          `;
        })
        .join('')}
    </section>

    <section class="grid-2" style="margin-bottom:22px;">
      <div class="card card-peach">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <h3>🔐 Remote OAuth 2.1 MCP (ChatGPT &amp; Claude Web)</h3>
          <span class="pill-badge badge-live">OAuth 2.1 + PKCE + DCR</span>
        </div>
        <p class="muted" style="font-size:0.86rem;">
          <code>/mcp</code> is protected with OAuth 2.1 (<code>401 + WWW-Authenticate</code>). Once deployed to HTTPS (e.g. Cloud Run), add <code>https://your-service.run.app/mcp</code> in <strong>ChatGPT → Custom MCP → OAuth</strong> and sign in directly—never paste tokens into chat or URLs.
        </p>
        <div style="background:#FFFFFF;border:1px solid var(--wm-border);border-radius:12px;padding:10px 12px;margin-bottom:12px;font-size:0.8rem;">
          <div><strong>MCP Resource:</strong> <code>${escapeHtml(httpEndpoint)}</code></div>
          <div><strong>Resource Metadata:</strong> <code>/.well-known/oauth-protected-resource</code></div>
          <div><strong>Auth Server Metadata:</strong> <code>/.well-known/oauth-authorization-server</code></div>
          <div><strong>Dynamic Client Reg:</strong> <code>POST /oauth/register</code></div>
        </div>

        <h4 style="margin-bottom:6px;">💻 Local Stdio MCP (Claude Desktop / Cursor / Antigravity)</h4>
        ${
          state.mcpFreshToken
            ? `<div style="background:#FFFFFF;border:1px solid var(--wm-sage);border-radius:12px;padding:10px 12px;margin-bottom:10px;font-size:0.84rem;">
                 <strong>🔑 Newly minted token (${escapeHtml(state.mcpFreshToken.provider)}):</strong>
                 <code style="word-break:break-all;">${escapeHtml(state.mcpFreshToken.token)}</code>
               </div>`
            : `<div style="margin-bottom:10px;">
                 <button class="btn btn-sm btn-primary" data-mint-mcp="claude">
                   🔑 Generate Local Stdio MCP Token
                 </button>
               </div>`
        }

        <pre class="code-box" id="mcp-client-config">${escapeHtml(clientConfigJson)}</pre>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
          <button class="btn btn-sm btn-outline" id="btn-copy-mcp-config">📋 Copy Stdio Config</button>
          <button class="btn btn-sm btn-secondary" id="btn-run-mcp-probe">⚡ Test OAuth Discovery + MCP</button>
        </div>

        ${
          connected.length
            ? `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--wm-border);">
                 <strong style="font-size:0.86rem;">Active MCP Tokens (${connected.length})</strong>
                 <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;">
                   ${connected
                     .slice(0, 6)
                     .map(
                       (c) => `
                         <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;background:#FFFFFF;padding:8px 10px;border-radius:10px;border:1px solid var(--wm-border);font-size:0.82rem;">
                           <span>
                             <strong>${escapeHtml(c.client_name)}</strong>
                             <code style="margin-left:6px;">${escapeHtml(c.token_preview || '')}</code>
                           </span>
                           <button class="btn btn-sm btn-danger" data-revoke-mcp="${escapeHtml(c.token_prefix || '')}">
                             Revoke
                           </button>
                         </div>
                       `
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }
      </div>

      <div class="card card-lavender">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <h3>🧪 Live MCP Tool Playground (${tools.length} Tools)</h3>
          <span class="pill-badge badge-lavender">POST /mcp</span>
        </div>
        <p class="muted" style="font-size:0.88rem;">
          Test any of Wingmate's 13 server-authorised MCP tools live using your current session token.
        </p>

        <div class="field-group" style="margin-bottom:10px;">
          <label class="field-label" for="mcp-tool-select" style="font-size:0.85rem;">Select MCP Tool</label>
          <select id="mcp-tool-select" class="select">
            ${tools
              .map(
                (t) =>
                  `<option value="${escapeHtml(t.name)}" ${t.name === selectedToolName ? 'selected' : ''}>${escapeHtml(
                    t.name
                  )}</option>`
              )
              .join('')}
          </select>
          ${
            selectedTool
              ? `<div class="muted" style="font-size:0.82rem;margin-top:4px;">${escapeHtml(selectedTool.description)}</div>`
              : ''
          }
        </div>

        <div class="field-group" style="margin-bottom:10px;">
          <label class="field-label" for="mcp-tool-args" style="font-size:0.85rem;">Tool Arguments (JSON)</label>
          <textarea
            id="mcp-tool-args"
            class="textarea"
            style="min-height:90px;font-family:monospace;font-size:0.82rem;"
          >${escapeHtml(state.mcpToolArgs || '{}')}</textarea>
        </div>

        <button class="btn btn-primary btn-sm" id="btn-call-mcp-tool">▶ Invoke MCP Tool (POST /mcp)</button>

        <pre
          id="mcp-probe-output"
          class="code-box"
          style="margin-top:12px;${state.mcpLastResponse ? '' : 'display:none;'}"
        >${escapeHtml(state.mcpLastResponse || '')}</pre>
      </div>
    </section>
  `;
}

function renderPortableTab(boot, profile) {
  const p = profile || boot.demo_profiles?.[boot.active_user_id] || {};
  const sampleText =
    `Name: ${p.display_name || ''}\n` +
    `Looking for: ${p.relationship_intentions || ''}\n` +
    `Interests: ${(p.interests || []).join(', ')}\n` +
    `Hobbies: ${(p.hobbies || []).join(', ')}\n` +
    `Favourite activities: ${(p.preferred_shared_activities || []).join(', ')}\n` +
    `Values: ${(p.personal_values || []).join(', ')}`;

  return `
    <section class="grid-2" style="margin-bottom:20px;">
      <div class="card card-peach">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h3>Step 1: Ask Your AI</h3>
          <span class="pill-badge badge-sage">No Tech Skills Needed</span>
        </div>
        <p style="font-size:0.95rem;">
          Click <strong>Copy Intro Question</strong> and paste it into ChatGPT, Gemini, or Claude.
          Then copy <strong>whatever it replies with</strong>—even if it writes regular sentences or bullet points!
        </p>

        <div style="display:flex;gap:10px;flex-wrap:wrap;margin:14px 0;">
          <button class="btn btn-primary" id="btn-copy-prompt">📋 Copy Intro Question</button>
          <button class="btn btn-outline" id="btn-load-sample-reply">✨ Fill Demo Example</button>
        </div>

        <details style="background:#FFFFFF;border:1px solid var(--wm-border);border-radius:12px;padding:10px 14px;">
          <summary style="cursor:pointer;font-weight:700;font-size:0.88rem;">
            👀 Peek at the question we copy for you
          </summary>
          <pre class="code-box" id="portable-prompt-box" style="margin-top:10px;max-height:180px;">${escapeHtml(
            boot.portable_prompt
          )}</pre>
        </details>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h3>Step 2: Paste Your AI's Reply</h3>
          <span class="pill-badge badge-lavender">Auto-Cleaned</span>
        </div>
        <p class="muted" style="font-size:0.9rem;">
          Paste the reply right here—don't worry about curly braces, formatting, or extra chat text. We'll tidy it up and strip private contact details automatically.
        </p>
        <textarea
          id="import-reply-input"
          class="textarea"
          style="min-height:150px;"
          placeholder="Paste what ChatGPT / Gemini / Claude replied with—or write a quick note like:&#10;Name: Maya&#10;Interests: astronomy, K-dramas, nature walks&#10;Looking for: someone kind and curious"
        >${escapeHtml(sampleText)}</textarea>
        <div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap;">
          <button class="btn btn-secondary" id="btn-parse-reply">✨ Turn Reply into My Profile</button>
        </div>
        <div id="import-warnings" style="margin-top:10px;"></div>
      </div>
    </section>

    <form id="friendly-profile-form" class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div>
          <h3>Step 3: Review &amp; Approve What Gets Shared</h3>
          <p class="muted" style="margin-bottom:0;font-size:0.88rem;">
            Edit anything in plain English before your Wingmate AI uses it.
          </p>
        </div>
        <span class="pill-badge badge-coral">You're in Control</span>
      </div>

      <div class="grid-2">
        <div class="field-group">
          <label class="field-label" for="myai-display-name">Your Name or Nickname</label>
          <input id="myai-display-name" class="input" value="${escapeHtml(p.display_name || '')}" required />
        </div>
        <div class="field-group">
          <label class="field-label">Pick Your Little Avatar</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${AVATAR_CHOICES.map(
              (em) => `
                <button
                  type="button"
                  class="btn btn-sm ${(p.avatar_emoji || '🦊') === em ? 'btn-primary' : 'btn-outline'}"
                  data-pick-avatar="${escapeHtml(em)}"
                >
                  ${escapeHtml(em)}
                </button>
              `
            ).join('')}
          </div>
          <input type="hidden" id="myai-avatar-emoji" value="${escapeHtml(p.avatar_emoji || '🦊')}" />
        </div>
      </div>

      <div class="field-group">
        <label class="field-label" for="myai-intentions">What You're Looking For</label>
        <input
          id="myai-intentions"
          class="input"
          value="${escapeHtml(p.relationship_intentions || '')}"
          placeholder="e.g. A genuine, low-pressure connection with someone curious"
        />
      </div>

      <div class="grid-2">
        <div class="field-group">
          <label class="field-label" for="myai-interests">Interests (comma-separated)</label>
          <input id="myai-interests" class="input" value="${escapeHtml((p.interests || []).join(', '))}" />
        </div>
        <div class="field-group">
          <label class="field-label" for="myai-hobbies">Hobbies</label>
          <input id="myai-hobbies" class="input" value="${escapeHtml((p.hobbies || []).join(', '))}" />
        </div>
        <div class="field-group">
          <label class="field-label" for="myai-activities">Favourite Activities to Do Together</label>
          <input
            id="myai-activities"
            class="input"
            value="${escapeHtml((p.preferred_shared_activities || []).join(', '))}"
          />
        </div>
        <div class="field-group">
          <label class="field-label" for="myai-values">Personal Values</label>
          <input id="myai-values" class="input" value="${escapeHtml((p.personal_values || []).join(', '))}" />
        </div>
        <div class="field-group">
          <label class="field-label" for="myai-boundaries">Boundaries</label>
          <input
            id="myai-boundaries"
            class="input"
            value="${escapeHtml((p.user_defined_boundaries || []).join(', '))}"
          />
        </div>
        <div class="field-group">
          <label class="field-label" for="myai-dealbreakers">Dealbreakers</label>
          <input id="myai-dealbreakers" class="input" value="${escapeHtml((p.dealbreakers || []).join(', '))}" />
        </div>
      </div>

      <label style="display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:14px;">
        <input type="checkbox" id="myai-age-18" ${p.age_eligibility_confirmed !== false ? 'checked' : ''} required />
        I confirm I am 18 or older
      </label>

      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        <button type="submit" class="btn btn-primary">✅ Approve &amp; Save My Profile</button>
        <button type="button" class="btn btn-sage" data-nav="discover">Next: Let Our AIs Chat →</button>
      </div>

      <details style="margin-top:16px;">
        <summary class="muted" style="cursor:pointer;font-size:0.84rem;font-weight:700;">
          ⚙️ Advanced: View structured profile data
        </summary>
        <pre class="code-box" style="margin-top:8px;">${escapeHtml(JSON.stringify(p, null, 2))}</pre>
      </details>
    </form>
  `;
}
