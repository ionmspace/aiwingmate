import { escapeHtml } from '../state.js';

const EDITABLE_LIST_FIELDS = [
  ['interests', 'Interests'],
  ['hobbies', 'Hobbies'],
  ['intellectual_interests', 'Intellectual Interests'],
  ['preferred_shared_activities', 'Preferred Shared Activities'],
  ['lifestyle_preferences', 'Lifestyle Preferences'],
  ['communication_preferences', 'Communication Preferences'],
  ['personal_values', 'Personal Values'],
  ['explicit_relationship_preferences', 'Explicit Relationship Preferences'],
  ['user_defined_boundaries', 'User-Defined Boundaries'],
  ['dealbreakers', 'Dealbreakers'],
];

export function renderProfile(boot) {
  const p = boot.profile;
  if (!p) {
    return `
      <section class="card">
        <h1>Profile &amp; Privacy Controls</h1>
        <p class="muted">No active profile found for this user. Import or create one in My AI.</p>
        <button class="btn btn-primary" data-nav="my-ai">Go to My AI →</button>
      </section>
    `;
  }

  const prov = p.information_provenance || {};
  const fieldPerms = p.sharing_permissions?.fields || {};
  const perms = p.sharing_permissions || {};
  const authUser = boot.auth_user;
  const stats = boot.db_stats || { engine: 'SQLite', file: 'wingmate.db', counts: {} };
  const signIns = boot.social_login?.providers || [];
  const linked = boot.social_login?.linked || [];

  return `
    <section style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;margin-bottom:20px;">
      <div>
        <h1>Profile, Provenance &amp; Privacy</h1>
        <p class="muted" style="margin-bottom:0;">
          Only fields marked <strong>Approved</strong> with sharing enabled are exposed to Wingmate matchmaking agents.
        </p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-outline" id="btn-revoke-perms">🔒 Revoke All Sharing</button>
        <button class="btn btn-sm btn-danger" id="btn-delete-profile">🗑️ Delete My Data</button>
      </div>
    </section>

    <section class="card card-lavender" style="margin-bottom:18px;padding:16px 20px;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
        <div>
          <strong>👤 Account &amp; Database Status</strong>
          <div class="muted" style="font-size:0.86rem;margin-top:2px;">
            ${
              authUser
                ? `Email: <strong>${escapeHtml(authUser.email)}</strong> · ID: <code>${escapeHtml(authUser.user_id)}</code> · Type: ${authUser.is_demo ? 'Demo Persona' : 'Registered Account'}`
                : 'Not signed in'
            }
          </div>
        </div>
        <div class="tag-list" style="margin-top:0;">
          <span class="pill-badge badge-live">🗄️ ${escapeHtml(stats.engine)} (${escapeHtml(stats.file)})</span>
          <span class="pill-badge badge-sage">${stats.counts?.users ?? 0} Users</span>
          <span class="pill-badge badge-peach">${stats.counts?.agent_conversations ?? 0} AI Chats</span>
          <span class="pill-badge badge-coral">${stats.counts?.world_sessions ?? 0} Virtual Dates</span>
        </div>
      </div>
    </section>

    ${
      p.revoked
        ? `<div class="card card-peach" style="margin-bottom:18px;">
             <strong>⚠️ Sharing permissions are currently revoked.</strong>
             Saving below re-enables only the fields you approve.
           </div>`
        : ''
    }

    ${authUser && !authUser.is_demo && signIns.length ? `
      <section class="card signin-links">
        <h2>Sign-in methods</h2>
        <p class="muted">Link an account with the same email to use it the next time you sign in.</p>
        <div class="signin-providers">
          ${signIns.map(({ id, label }) => linked.includes(id)
            ? `<span class="pill-badge badge-sage">${escapeHtml(label)} linked</span>`
            : `<button class="btn btn-outline" type="button" data-link-signin="${escapeHtml(id)}">Link ${escapeHtml(label)}</button>`
          ).join('')}
        </div>
      </section>` : ''}

    <form id="profile-editor-form" class="card">
      <div class="grid-2">
        <div class="field-group">
          <label class="field-label" for="prof-display-name">Display Name / Approved Alias</label>
          <input id="prof-display-name" class="input" value="${escapeHtml(p.display_name)}" required />
        </div>
        <div class="field-group">
          <label class="field-label" for="prof-intentions">Relationship Intentions</label>
          <input id="prof-intentions" class="input" value="${escapeHtml(p.relationship_intentions || '')}" />
        </div>
      </div>

      <div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:18px;">
        <label style="display:flex;align-items:center;gap:8px;font-weight:700;">
          <input type="checkbox" id="prof-allow-matchmaking" ${perms.allow_matchmaking ? 'checked' : ''} />
          Allow matchmaking discovery
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-weight:700;">
          <input type="checkbox" id="prof-allow-agents" ${perms.allow_agent_conversations ? 'checked' : ''} />
          Allow AI-to-AI introductions
        </label>
      </div>

      <div class="grid-2">
        ${EDITABLE_LIST_FIELDS.map(([key, label]) => {
          const val = (p[key] || []).join(', ');
          const stateTag = prov[key] || 'unknown';
          const allowed = Boolean(fieldPerms[key]);
          return `
            <div class="field-group" style="background:var(--wm-cream);padding:12px;border-radius:12px;border:1px solid var(--wm-border);">
              <div class="field-label">
                <span>${escapeHtml(label)}</span>
                <span class="provenance-chip prov-${escapeHtml(stateTag)}">${escapeHtml(stateTag)}</span>
              </div>
              <input class="input" data-profile-field="${escapeHtml(key)}" value="${escapeHtml(val)}" />
              <label style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:0.83rem;font-weight:600;">
                <input type="checkbox" data-share-field="${escapeHtml(key)}" ${allowed ? 'checked' : ''} />
                Approve &amp; allow sharing with matchmaking AI
              </label>
            </div>
          `;
        }).join('')}
      </div>

      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:12px;">
        <button type="submit" class="btn btn-primary">Save Approved Profile</button>
        <button type="button" class="btn btn-outline" data-nav="discover">Review in Discover →</button>
      </div>
    </form>
  `;
}
