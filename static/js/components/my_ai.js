import { escapeHtml, state } from '../state.js';

const AVATAR_CHOICES = ['🦊', '🦦', '🐼', '🐨', '🐰', '🦋'];

const CHATGPT_DRAFT_PROMPT = 'Draft a short Wingmate profile from what I’ve chosen to share with you. Include interests, values, and activities I enjoy. Leave anything uncertain blank and omit quotes, private details, and contact info. Show me the draft first. Use Wingmate’s save_profile_draft tool only if I approve sending it.';

export const PROFILE_REVIEW_FIELDS = [
  {
    key: 'display_name',
    label: 'Name or nickname',
    type: 'text',
    placeholder: 'e.g. Maya',
    hint: 'The alias shown to people you match with on Wingmate.',
    required: true,
  },
  {
    key: 'interests',
    label: 'Interests',
    type: 'list',
    placeholder: 'e.g. Astronomy, indie films, nature walks',
    hint: 'Separate items with commas. Leave blank if you prefer not to share.',
  },
  {
    key: 'personal_values',
    label: 'Values',
    type: 'list',
    placeholder: 'e.g. Empathy, curiosity, kindness',
    hint: 'What matters most to you in how people treat each other.',
  },
  {
    key: 'preferred_shared_activities',
    label: 'Activities I enjoy',
    type: 'list',
    placeholder: 'e.g. Cooperative games, coffee walks, movie nights',
    hint: 'Fun, low-pressure things you enjoy doing with someone.',
  },
  {
    key: 'relationship_intentions',
    label: 'What I’m looking for',
    type: 'text',
    placeholder: 'e.g. A genuine, low-pressure connection that grows naturally',
    hint: 'Optional — leave blank if uncertain.',
  },
  {
    key: 'hobbies',
    label: 'Hobbies',
    type: 'list',
    placeholder: 'e.g. Sketching, cooking, hiking',
    hint: 'Optional.',
  },
  {
    key: 'user_defined_boundaries',
    label: 'Boundaries',
    type: 'list',
    placeholder: 'e.g. Keep contact details private until trust builds',
    hint: 'Optional — only include boundaries you choose to share.',
  },
  {
    key: 'dealbreakers',
    label: 'Deal-breakers',
    type: 'list',
    placeholder: 'Leave blank unless you want to add your own',
    hint: 'Never inferred by your AI — only add deal-breakers you write yourself.',
  },
];

function maskTokenValue(token) {
  if (!token) return '••••••••••••';
  const suffix = token.length >= 4 ? token.slice(-4) : '••••';
  return `••••••••••••${suffix}`;
}

function getVerifiedConnections(boot) {
  if (!boot?.authenticated) return [];
  const list = boot.connected_mcp_clients || [];
  return list.filter((c) => c.auth_method === 'oauth' && c.is_verified);
}

function getProviderVerifiedConnection(boot, providerId) {
  return getVerifiedConnections(boot).find((c) => c.provider === providerId) || null;
}

function getProviderPendingOAuth(boot, providerId) {
  if (!boot?.authenticated) return null;
  const list = boot.connected_mcp_clients || [];
  return list.find((c) => c.provider === providerId && c.auth_method === 'oauth' && !c.is_verified) || null;
}

function countApprovedFields(profile) {
  if (!profile || profile.revoked) return 0;
  const prov = profile.information_provenance || {};
  const fields = profile.sharing_permissions?.fields || {};
  return PROFILE_REVIEW_FIELDS.filter((f) => {
    const val = profile[f.key];
    const hasVal = Array.isArray(val) ? val.length > 0 : Boolean(String(val || '').trim());
    return hasVal && prov[f.key] === 'approved' && Boolean(fields[f.key]);
  }).length;
}

function getDirectConnectEnv(boot) {
  if (boot?.direct_connect_env) return boot.direct_connect_env;
  const host = window.location.hostname || '';
  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local');
  const isHttps = window.location.protocol === 'https:';
  return {
    public_origin: window.location.origin,
    mcp_endpoint: `${window.location.origin}/mcp`,
    is_localhost: isLocal,
    is_https: isHttps,
    direct_connect_ready: isHttps && !isLocal,
    unavailable_reason: isLocal
      ? 'Wingmate is currently running on localhost, so external AI apps can’t reach it directly. Bring your profile from your AI right away instead—or open Advanced for local setup.'
      : 'Direct connection requires a secure HTTPS address. Bring your profile from your AI right away instead.',
  };
}

export function renderMyAi(boot) {
  const providers = boot.providers || [];
  const step = state.myAiStep || 'start';
  const selectedProvider = providers.find((p) => p.id === state.myAiProvider) || null;

  let mainContent = '';
  if (step === 'mcp_review' && state.myAiDraft?.draftId) {
    const { profile, approvedFields, warnings } = state.myAiDraft;
    const filled = PROFILE_REVIEW_FIELDS.filter(({ key }) => Boolean(profile[key]?.length));
    mainContent = `
      <section class="card myai-step-card">
        <h1>Review imported draft</h1>
        <p>Fields from ChatGPT start unchecked. Other fields keep your existing settings.</p>
        ${warnings.length ? `<p class="myai-warning-box">${warnings.map(escapeHtml).join(' ')}</p>` : ''}
        ${renderFieldApprovalForm(profile, approvedFields, filled.filter(({ key }) => approvedFields[key]).length, filled.length, false, 'mcp')}
        <button type="button" class="btn btn-sm btn-outline" id="btn-exit-mcp-review">Back to My AI</button>
        <button type="button" class="btn btn-sm btn-outline" id="btn-discard-mcp-draft">Discard draft</button>
      </section>
    `;
  } else if (step === 'start') {
    mainContent = renderStartStep(boot, providers);
  } else if (step === 'choose_ai' || !selectedProvider) {
    mainContent = renderChooseAiStep(boot, providers);
  } else if (step === 'choose_path') {
    mainContent = renderChoosePathStep(boot, selectedProvider);
  } else if (step === 'connect') {
    mainContent = renderDirectConnectStep(boot, selectedProvider);
  } else {
    mainContent = renderProfileImportStep(boot, selectedProvider);
  }

  return `
    <div class="myai-shell">
      ${step !== 'mcp_review' && (boot.profile_draft || step === 'start' || step === 'connect') ? `
        <section class="card myai-step-card">
          <h2>Draft from ChatGPT</h2>
          <p>${boot.profile_draft ? 'A private draft is ready to review.' : 'Sent a draft from ChatGPT? Check here to open it.'}</p>
          <button class="btn ${boot.profile_draft ? 'btn-primary' : 'btn-outline'}" type="button" id="btn-review-mcp-draft">
            ${boot.profile_draft ? 'Review imported draft' : 'Check for a draft'}
          </button>
        </section>
      ` : ''}
      ${mainContent}
      ${renderPrivacyPromiseBanner()}
      ${renderAdvancedSection(boot, providers)}
    </div>
  `;
}

function renderStartStep(boot, providers) {
  const profile = boot.profile;
  const approvedCount = countApprovedFields(profile);
  const verifiedConns = getVerifiedConnections(boot);

  return `
    <section class="myai-hero card">
      <div class="myai-hero-inner">
        <span class="pill-badge badge-peach" style="margin-bottom:12px;">✨ My AI</span>
        <h1 class="myai-hero-title">Bring what your AI already knows — on your terms</h1>
        <p class="myai-hero-sub">
          Use ChatGPT, Claude, Gemini, or any assistant to help draft a short Wingmate profile.
          No API keys, no chat-history exports, and nothing is shared until you explicitly approve each field.
        </p>

        <div class="myai-hero-cta">
          <button type="button" class="btn btn-primary btn-lg" id="btn-bring-my-ai">
            ✨ Bring my AI
          </button>
        </div>

        <div class="myai-status-strip">
          <div class="myai-status-pill">
            <span>📝</span>
            <span>
              ${
                approvedCount > 0
                  ? `<strong>${approvedCount} profile ${approvedCount === 1 ? 'field' : 'fields'}</strong> approved to share`
                  : 'No profile fields shared yet'
              }
            </span>
          </div>
          ${
            verifiedConns.length > 0
              ? verifiedConns
                  .map((conn) => {
                    const pName =
                      providers.find((p) => p.id === conn.provider)?.name || conn.provider;
                    return `
                      <div class="myai-status-pill myai-status-connected">
                        <span>● Connected to <strong>${escapeHtml(pName)}</strong></span>
                        <button
                          type="button"
                          class="btn btn-sm btn-danger"
                          data-revoke-token-id="${escapeHtml(conn.token_id)}"
                          style="padding:3px 10px;font-size:0.78rem;"
                        >
                          Revoke
                        </button>
                      </div>
                    `;
                  })
                  .join('')
              : `<div class="myai-status-pill">
                   <span>🔒</span>
                   <span>No AI connected directly</span>
                 </div>`
          }
        </div>
      </div>
    </section>
  `;
}

function renderChooseAiStep(boot, providers) {
  return `
    <section class="card myai-step-card">
      <div class="myai-step-header">
        <div>
          <span class="pill-badge badge-lavender" style="margin-bottom:8px;">Step 1 of 2</span>
          <h1>Which AI do you use?</h1>
          <p class="muted" style="margin-bottom:0;">
            Pick the assistant you already chat with. We’ll show the simplest way to bring your profile over.
          </p>
        </div>
        <button type="button" class="btn btn-sm btn-outline" data-myai-step="start">
          ← Back
        </button>
      </div>

      <div class="myai-provider-grid">
        ${providers
          .map((p) => {
            const verifiedConn = getProviderVerifiedConnection(boot, p.id);
            const isSelected = state.myAiProvider === p.id;
            return `
              <button
                type="button"
                class="myai-provider-tile ${isSelected ? 'selected' : ''}"
                data-pick-ai="${escapeHtml(p.id)}"
              >
                <div class="myai-provider-top">
                  <span class="myai-provider-icon">${escapeHtml(p.icon)}</span>
                  ${
                    verifiedConn
                      ? `<span class="pill-badge badge-live">Connected</span>`
                      : ''
                  }
                </div>
                <div class="myai-provider-name">${escapeHtml(p.name)}</div>
                <div class="myai-provider-tagline">${escapeHtml(p.tagline || '')}</div>
              </button>
            `;
          })
          .join('')}
      </div>
    </section>
  `;
}

function renderChoosePathStep(boot, provider) {
  const env = getDirectConnectEnv(boot);
  const supportsDirect = Boolean(provider.direct_connect_supported);
  const verifiedConn = getProviderVerifiedConnection(boot, provider.id);

  return `
    <section class="card myai-step-card">
      <div class="myai-step-header">
        <div>
          <div class="myai-breadcrumb">
            <span class="pill-badge badge-lavender">Step 2 of 2</span>
            <span class="pill-badge badge-peach">${escapeHtml(provider.icon)} ${escapeHtml(provider.name)}</span>
          </div>
          <h1>How would you like to use ${escapeHtml(provider.name)}?</h1>
          <p class="muted" style="margin-bottom:0;">
            ${
              supportsDirect
                ? 'Choose the recommended profile import, or connect directly if you prefer.'
                : 'Profile import works right away with no setup in the other app.'
            }
          </p>
        </div>
        <button type="button" class="btn btn-sm btn-outline" data-myai-step="choose_ai">
          Change AI
        </button>
      </div>

      <div class="myai-path-grid ${supportsDirect ? '' : 'single-path'}">
        <article class="myai-path-card recommended">
          <div>
            <div class="myai-path-badges">
              <span class="pill-badge badge-sage">Recommended</span>
              <span class="pill-badge badge-peach">Under 1 minute</span>
            </div>
            <h3>Bring a profile from my AI</h3>
            <p class="muted">
              Copy one short prompt into ${escapeHtml(provider.name)}, paste the draft back here, edit anything you like, and approve each field before it’s shared.
            </p>
            <ul class="myai-clean-list">
              <li>No API key or chat-history export</li>
              <li>Leaves anything uncertain blank</li>
              <li>You explicitly approve every field before sharing</li>
            </ul>
          </div>
          <div>
            <button type="button" class="btn btn-primary" data-myai-step="import">
              Bring a profile from ${escapeHtml(provider.name)} →
            </button>
          </div>
        </article>

        ${
          supportsDirect
            ? `
              <article class="myai-path-card">
                <div>
                  <div class="myai-path-badges">
                    <span class="pill-badge badge-lavender">Optional</span>
                    ${
                      verifiedConn
                        ? `<span class="pill-badge badge-live">Connected</span>`
                        : !env.direct_connect_ready
                          ? `<span class="pill-badge badge-simulated">Unavailable locally</span>`
                          : `<span class="pill-badge badge-coral">Needs setup in ${escapeHtml(provider.name)}</span>`
                    }
                  </div>
                  <h3>Connect directly</h3>
                  <p class="muted">
                    ${
                      !env.direct_connect_ready
                        ? escapeHtml(env.unavailable_reason)
                        : `Link ${escapeHtml(provider.name)} directly to your Wingmate account after signing in and running a quick connection check.`
                    }
                  </p>
                  <ul class="myai-clean-list">
                    <li>Never grants access to your past chats</li>
                    <li>Never shares your profile automatically</li>
                    <li>Revoke access anytime with one click</li>
                  </ul>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  ${
                    !env.direct_connect_ready && !verifiedConn
                      ? `
                        <button type="button" class="btn btn-outline" data-myai-step="connect">
                          Why it’s unavailable
                        </button>
                      `
                      : `
                        <button type="button" class="btn btn-outline" data-myai-step="connect">
                          ${verifiedConn ? 'Manage connection →' : `Connect ${escapeHtml(provider.name)} directly →`}
                        </button>
                      `
                  }
                </div>
              </article>
            `
            : `
              <div class="myai-info-note">
                <strong>Why isn’t Connect directly shown for ${escapeHtml(provider.name)}?</strong>
                <p class="muted" style="margin:6px 0 0;">
                  ${escapeHtml(
                    provider.direct_connect_unavailable_reason ||
                      'Direct connection isn’t ready for this assistant yet. Bringing a profile works right away with no API key or chat-history export.'
                  )}
                </p>
              </div>
            `
        }
      </div>
    </section>
  `;
}

function renderProfileImportStep(boot, provider) {
  const existingProfile = boot.profile || {};
  const draftState = state.myAiDraft;
  const activeProfile = draftState ? draftState.profile : existingProfile;
  const showReviewForm = Boolean(draftState);

  const approvedMap = draftState
    ? draftState.approvedFields
    : buildApprovedMapFromSaved(existingProfile);

  const filledCount = PROFILE_REVIEW_FIELDS.filter((f) => {
    const val = activeProfile[f.key];
    return Array.isArray(val) ? val.length > 0 : Boolean(String(val || '').trim());
  }).length;

  const approvedCount = PROFILE_REVIEW_FIELDS.filter((f) => {
    const val = activeProfile[f.key];
    const hasVal = Array.isArray(val) ? val.length > 0 : Boolean(String(val || '').trim());
    return hasVal && Boolean(approvedMap[f.key]);
  }).length;

  return `
    <section class="card myai-step-card">
      <div class="myai-step-header">
        <div>
          <div class="myai-breadcrumb">
            <span class="pill-badge badge-sage">Recommended</span>
            <span class="pill-badge badge-peach">${escapeHtml(provider.icon)} ${escapeHtml(provider.name)}</span>
          </div>
          <h1>Bring a profile from ${escapeHtml(provider.name)}</h1>
          <p class="muted" style="margin-bottom:0;">
            No API key or chat-history export. Copy one prompt, paste the reply, edit freely, and approve each field before sharing.
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            provider.direct_connect_supported
              ? `<button type="button" class="btn btn-sm btn-outline" data-myai-step="connect">Connect directly instead</button>`
              : ''
          }
          <button type="button" class="btn btn-sm btn-outline" data-myai-step="choose_ai">Change AI</button>
        </div>
      </div>

      <div class="myai-import-steps">
        <div class="myai-subcard card-peach">
          <div class="myai-subcard-head">
            <h3>1. Copy this prompt into ${escapeHtml(provider.name)}</h3>
            <span class="pill-badge badge-sage">Private by design</span>
          </div>
          <p class="muted" style="font-size:0.9rem;">
            Paste this into a normal chat with ${escapeHtml(provider.name)}. It only uses what you’ve chosen to share and leaves anything uncertain blank.
          </p>
          <blockquote class="myai-prompt-quote" id="portable-prompt-box">${escapeHtml(boot.portable_prompt)}</blockquote>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn btn-primary" id="btn-copy-prompt">
              📋 Copy prompt
            </button>
            <span class="muted" style="font-size:0.84rem;">No API key or chat-history export required.</span>
          </div>
        </div>

        <div class="myai-subcard">
          <div class="myai-subcard-head">
            <h3>2. Paste ${escapeHtml(provider.name)}’s reply</h3>
            <span class="pill-badge badge-lavender">Nothing shared yet</span>
          </div>
          <p class="muted" style="font-size:0.9rem;">
            Paste the draft below. We’ll organize it into editable fields and strip any accidental contact info or private details automatically.
          </p>
          <textarea
            id="import-reply-input"
            class="textarea"
            style="min-height:145px;"
            placeholder="Paste what ${escapeHtml(provider.name)} wrote here...&#10;&#10;For example:&#10;Interests: astronomy, nature trails, indie films&#10;Values: empathy, curiosity, kindness&#10;Activities I enjoy: cooperative games, coffee walks, cosy movie nights"
          >${escapeHtml(state.myAiRawPaste || '')}</textarea>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:12px;">
            <button type="button" class="btn btn-secondary" id="btn-parse-reply">
              ✨ Review draft fields
            </button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-load-sample-reply">
              Try with an example
            </button>
            ${
              !showReviewForm
                ? `<button type="button" class="btn btn-sm btn-outline" id="btn-edit-current-profile">
                     Edit my current fields instead
                   </button>`
                : ''
            }
          </div>
          ${
            draftState?.warnings?.length
              ? `<div class="myai-warning-box" id="import-warnings">
                   <strong>Privacy check:</strong> ${escapeHtml(draftState.warnings.join(' '))}
                 </div>`
              : `<div id="import-warnings"></div>`
          }
        </div>
      </div>

      ${
        showReviewForm
          ? renderFieldApprovalForm(activeProfile, approvedMap, approvedCount, filledCount, draftState.isFreshImport)
          : ''
      }
    </section>
  `;
}

function buildApprovedMapFromSaved(profile) {
  const map = {};
  const prov = profile?.information_provenance || {};
  const fields = profile?.sharing_permissions?.fields || {};
  for (const f of PROFILE_REVIEW_FIELDS) {
    const val = profile?.[f.key];
    const hasVal = Array.isArray(val) ? val.length > 0 : Boolean(String(val || '').trim());
    map[f.key] = hasVal && prov[f.key] === 'approved' && Boolean(fields[f.key]);
  }
  return map;
}

function renderFieldApprovalForm(p, approvedMap, approvedCount, filledCount, isFreshImport, source = 'paste') {
  return `
    <form id="friendly-profile-form" class="myai-review-form">
      <div class="myai-review-head">
        <div>
          <h3>${source === 'paste' ? '3. ' : ''}Edit &amp; approve each field before it’s shared</h3>
          <p class="muted" style="margin-bottom:0;font-size:0.9rem;">
            ${
              isFreshImport
                ? 'Every field starts unchecked. Review and edit the text, then check only the fields you want to share with Wingmate.'
                : 'Edit any field below and choose exactly which fields are approved for sharing.'
            }
          </p>
        </div>
        <span class="pill-badge ${approvedCount > 0 ? 'badge-sage' : 'badge-peach'}" id="myai-approval-summary">
          ${approvedCount} of ${filledCount} filled ${filledCount === 1 ? 'field' : 'fields'} approved
        </span>
      </div>

      <div class="myai-avatar-row">
        <span class="field-label" style="margin:0;">Avatar icon</span>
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

      <div class="myai-field-grid">
        ${PROFILE_REVIEW_FIELDS.map((field) => {
          const rawVal = p[field.key];
          const textVal =
            field.type === 'list'
              ? Array.isArray(rawVal)
                ? rawVal.join(', ')
                : String(rawVal || '')
              : String(rawVal || '');
          const hasVal = Boolean(textVal.trim());
          const isApproved = hasVal && Boolean(approvedMap[field.key]);
          const chipClass = isApproved
            ? 'badge-sage'
            : hasVal
              ? 'badge-peach'
              : 'badge-lavender';
          const chipText = isApproved
            ? 'Approved to share'
            : hasVal
              ? 'Not shared yet'
              : 'Blank';

          return `
            <div class="myai-field-card ${isApproved ? 'is-approved' : ''}" data-field-card="${escapeHtml(field.key)}">
              <div class="field-label">
                <label for="myai-field-${escapeHtml(field.key)}">${escapeHtml(field.label)}</label>
                <span class="pill-badge ${chipClass}" data-field-badge="${escapeHtml(field.key)}">${chipText}</span>
              </div>
              <input
                id="myai-field-${escapeHtml(field.key)}"
                class="input"
                data-myai-input="${escapeHtml(field.key)}"
                data-field-type="${escapeHtml(field.type)}"
                value="${escapeHtml(textVal)}"
                placeholder="${escapeHtml(field.placeholder)}"
                ${field.required ? 'required' : ''}
              />
              <div class="myai-field-hint">${escapeHtml(field.hint)}</div>
              <label class="myai-approve-toggle">
                <input
                  type="checkbox"
                  data-myai-approve="${escapeHtml(field.key)}"
                  ${isApproved ? 'checked' : ''}
                  ${!hasVal ? 'disabled' : ''}
                />
                <span>Approve &amp; allow sharing this field</span>
              </label>
            </div>
          `;
        }).join('')}
      </div>

      <label class="myai-age-confirm">
        <input type="checkbox" id="myai-age-18" ${p.age_eligibility_confirmed !== false ? 'checked' : ''} required />
        <span>I confirm I am 18 or older and want to save only my approved fields above.</span>
      </label>

      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        <button type="submit" class="btn btn-primary" id="btn-save-approved-profile">
          ✅ Save &amp; share approved fields
        </button>
        <button type="button" class="btn btn-sage" data-nav="discover">
          Go to Discover →
        </button>
      </div>
    </form>
  `;
}

function renderDirectConnectStep(boot, provider) {
  const env = getDirectConnectEnv(boot);
  const verifiedConn = getProviderVerifiedConnection(boot, provider.id);
  const pendingConn = getProviderPendingOAuth(boot, provider.id);
  const verifyFeedback = state.myAiVerifyStatus?.[provider.id] || null;

  if (!provider.direct_connect_supported) {
    return renderChoosePathStep(boot, provider);
  }

  return `
    <section class="card myai-step-card">
      <div class="myai-step-header">
        <div>
          <div class="myai-breadcrumb">
            <span class="pill-badge badge-lavender">Optional</span>
            <span class="pill-badge badge-peach">${escapeHtml(provider.icon)} ${escapeHtml(provider.name)}</span>
            ${
              verifiedConn
                ? `<span class="pill-badge badge-live">● Connected</span>`
                : pendingConn
                  ? `<span class="pill-badge badge-simulated">Waiting for connection check</span>`
                  : `<span class="pill-badge badge-coral">Not connected</span>`
            }
          </div>
          <h1>Connect ${escapeHtml(provider.name)} directly</h1>
          <p class="muted" style="margin-bottom:0;">
            ${provider.id === 'chatgpt'
              ? 'Connect Wingmate in ChatGPT to send a private profile draft for review.'
              : `Link ${escapeHtml(provider.name)} to use Wingmate actions in your assistant.`}
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-outline" data-myai-step="import">
            Bring a profile instead
          </button>
          <button type="button" class="btn btn-sm btn-outline" data-myai-step="choose_ai">
            Change AI
          </button>
        </div>
      </div>

      ${provider.id === 'chatgpt' && (verifiedConn || env.direct_connect_ready) ? `
        <div class="myai-connected-box">
          <h3>Draft in ChatGPT</h3>
          <p>After connecting, use this prompt in your ChatGPT conversation. Review the draft there and tell ChatGPT to send it only when it looks right.</p>
          <blockquote class="myai-prompt-quote" id="chatgpt-draft-prompt">${escapeHtml(CHATGPT_DRAFT_PROMPT)}</blockquote>
          <button class="btn btn-sm btn-outline" type="button" id="btn-copy-chatgpt-draft-prompt">Copy draft prompt</button>
        </div>
      ` : ''}

      ${
        verifiedConn
          ? `
            <div class="myai-connected-box">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
                    <span class="pill-badge badge-live">● Connected</span>
                    <strong>${escapeHtml(verifiedConn.client_name || provider.name)}</strong>
                  </div>
                  <div class="muted" style="font-size:0.86rem;">
                    Verified connection · Token <code>${escapeHtml(verifiedConn.token_preview || '••••••••')}</code>
                  </div>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button
                    type="button"
                    class="btn btn-sm btn-outline"
                    id="btn-verify-connection"
                    data-verify-provider="${escapeHtml(provider.id)}"
                  >
                    Re-verify connection
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-danger"
                    data-revoke-token-id="${escapeHtml(verifiedConn.token_id)}"
                  >
                    Revoke access
                  </button>
                </div>
              </div>
              <p class="muted" style="font-size:0.86rem;margin:12px 0 0;">
                Reminder: connecting ${escapeHtml(provider.name)} never grants access to your past chats or shares your profile automatically.
              </p>
            </div>
          `
          : !env.direct_connect_ready
            ? `
              <div class="myai-unavailable-box">
                <h3>${env.is_localhost ? 'Direct connection isn’t available on localhost' : 'Direct connection isn’t ready right now'}</h3>
                <p>
                  ${escapeHtml(env.unavailable_reason)}
                </p>
                <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px;">
                  <button type="button" class="btn btn-primary" data-myai-step="import">
                    ✨ Bring a profile from ${escapeHtml(provider.name)} instead
                  </button>
                  <button type="button" class="btn btn-sm btn-outline" id="btn-open-advanced-local">
                    Open Advanced local setup
                  </button>
                </div>
              </div>
            `
            : `
              <div class="myai-checklist-box">
                <h3>Setup checklist for ${escapeHtml(provider.name)}</h3>
                <p class="muted" style="font-size:0.9rem;">
                  ${escapeHtml(provider.name)} requires adding Wingmate inside its own settings first. Wingmate only marks this as <strong>Connected</strong> after you sign in and verify the connection.
                </p>

                <ol class="myai-checklist">
                  ${(provider.setup_steps || [])
                    .map((stepText) => `<li>${escapeHtml(stepText)}</li>`)
                    .join('')}
                </ol>

                <div class="myai-checklist-actions">
                  <button type="button" class="btn btn-secondary" id="btn-copy-setup-link">
                    📋 Copy setup link
                  </button>
                  <a
                    class="btn btn-outline"
                    href="${escapeHtml(provider.setup_url || '#')}"
                    target="_blank"
                    rel="noopener noreferrer"
                    id="btn-open-setup"
                  >
                    Open setup ↗
                  </a>
                  <button
                    type="button"
                    class="btn btn-primary"
                    id="btn-verify-connection"
                    data-verify-provider="${escapeHtml(provider.id)}"
                  >
                    ${verifyFeedback?.status === 'checking' ? 'Checking…' : 'Verify connection'}
                  </button>
                </div>

                ${
                  verifyFeedback?.message
                    ? `<div class="myai-verify-feedback ${
                        verifyFeedback.status === 'connected' ? 'is-ok' : 'is-warn'
                      }">
                         ${escapeHtml(verifyFeedback.message)}
                       </div>`
                    : ''
                }

                <div class="myai-fallback-row">
                  <span class="muted">Want the fastest option with zero app setup?</span>
                  <button type="button" class="btn btn-sm btn-outline" data-myai-step="import">
                    Bring a profile from ${escapeHtml(provider.name)} instead →
                  </button>
                </div>
              </div>
            `
      }
    </section>
  `;
}

function renderPrivacyPromiseBanner() {
  return `
    <section class="myai-privacy-banner" aria-label="Privacy and consent rules">
      <div class="myai-privacy-item">
        <strong>🔒 Past chats stay private</strong>
        <span class="muted">Connecting an AI never grants Wingmate access to your past conversations or chat history.</span>
      </div>
      <div class="myai-privacy-item">
        <strong>✋ Nothing shared automatically</strong>
        <span class="muted">Every profile field requires your explicit approval before it is shared for matchmaking.</span>
      </div>
      <div class="myai-privacy-item">
        <strong>🚫 No API keys needed</strong>
        <span class="muted">You never need to paste an API key or export your chat history, and you can revoke access anytime.</span>
      </div>
    </section>
  `;
}

function renderAdvancedSection(boot, providers) {
  const isOpen = Boolean(state.myAiAdvancedOpen);
  const connected = boot.connected_mcp_clients || [];
  const tools = boot.mcp_tools || [];
  const selectedToolName = state.mcpSelectedTool || 'find_candidates';
  const selectedTool = tools.find((t) => t.name === selectedToolName) || tools[0];
  const env = getDirectConnectEnv(boot);
  const stdioPath = boot.mcp_stdio_path || 'C:/Users/USER/wingmate/mcp_stdio.py';
  const freshToken = state.mcpFreshToken;
  const revealFresh = Boolean(state.mcpRevealFreshToken);

  const displayedConfigToken = freshToken
    ? revealFresh
      ? freshToken.token
      : `${maskTokenValue(freshToken.token)} (hidden — click Reveal or Copy)`
    : 'YOUR_WINGMATE_TOKEN';

  const clientConfigJson = JSON.stringify(
    {
      mcpServers: {
        wingmate: {
          command: 'python',
          args: [stdioPath],
          env: {
            WINGMATE_MCP_TOKEN: displayedConfigToken,
          },
        },
      },
    },
    null,
    2
  );

  return `
    <section class="card myai-advanced-shell">
      <button
        type="button"
        class="myai-advanced-toggle"
        id="btn-toggle-advanced"
        aria-expanded="${isOpen ? 'true' : 'false'}"
      >
        <div>
          <strong>⚙️ Advanced</strong>
          <span class="muted" style="font-size:0.86rem;margin-left:8px;">
            Endpoint details, local setup, access tokens, and tool playground
          </span>
        </div>
        <span class="pill-badge badge-lavender">${isOpen ? 'Hide' : 'Show'}</span>
      </button>

      ${
        isOpen
          ? `
            <div class="myai-advanced-body">
              <div class="grid-2" style="margin-bottom:18px;">
                <div class="card card-peach">
                  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
                    <h3>Endpoint details (Remote MCP &amp; OAuth 2.1)</h3>
                    <span class="pill-badge ${env.direct_connect_ready ? 'badge-live' : 'badge-simulated'}">
                      ${env.direct_connect_ready ? 'HTTPS Ready' : 'Localhost / HTTP'}
                    </span>
                  </div>
                  <p class="muted" style="font-size:0.85rem;">
                    <code>/mcp</code> is protected with OAuth 2.1 (PKCE + Dynamic Client Registration).
                  </p>
                  <div class="myai-endpoint-list">
                    <div><strong>MCP Endpoint:</strong> <code>${escapeHtml(env.mcp_endpoint)}</code></div>
                    <div><strong>Protected Resource:</strong> <code>/.well-known/oauth-protected-resource</code></div>
                    <div><strong>Auth Server Metadata:</strong> <code>/.well-known/oauth-authorization-server</code></div>
                    <div><strong>Client Registration:</strong> <code>POST /oauth/register</code></div>
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
                    <button type="button" class="btn btn-sm btn-outline" id="btn-copy-endpoint">
                      📋 Copy Endpoint
                    </button>
                    <button type="button" class="btn btn-sm btn-secondary" id="btn-run-mcp-probe">
                      ⚡ Test OAuth Discovery + MCP
                    </button>
                  </div>
                </div>

                <div class="card">
                  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
                    <h3>Local setup (Stdio MCP &amp; Tokens)</h3>
                    <span class="pill-badge badge-lavender">Tokens masked by default</span>
                  </div>
                  <p class="muted" style="font-size:0.85rem;">
                    For local desktop MCP clients (Claude Desktop, Cursor, Antigravity). Tokens are always masked until you explicitly reveal them.
                  </p>

                  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">
                    <select id="mcp-local-provider" class="select" style="width:auto;min-width:140px;">
                      ${providers
                        .map(
                          (p) =>
                            `<option value="${escapeHtml(p.id)}" ${
                              (state.mcpLocalProvider || 'claude') === p.id ? 'selected' : ''
                            }>${escapeHtml(p.name)}</option>`
                        )
                        .join('')}
                    </select>
                    <button
                      type="button"
                      class="btn btn-sm btn-primary"
                      id="btn-mint-local-token"
                    >
                      🔑 Generate Local Token
                    </button>
                  </div>

                  ${
                    freshToken
                      ? `
                        <div class="myai-token-box">
                          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                            <div>
                              <strong style="font-size:0.84rem;">Newly generated token (${escapeHtml(freshToken.provider)}):</strong>
                              <code id="mcp-fresh-token-display" style="margin-left:6px;word-break:break-all;">${escapeHtml(
                                revealFresh ? freshToken.token : maskTokenValue(freshToken.token)
                              )}</code>
                            </div>
                            <div style="display:flex;gap:6px;flex-wrap:wrap;">
                              <button type="button" class="btn btn-sm btn-outline" id="btn-toggle-fresh-token">
                                ${revealFresh ? '🙈 Hide' : '👁️ Reveal'}
                              </button>
                              <button type="button" class="btn btn-sm btn-outline" id="btn-copy-fresh-token">
                                📋 Copy
                              </button>
                              <button
                                type="button"
                                class="btn btn-sm btn-danger"
                                data-revoke-token-id="${escapeHtml(freshToken.token_id || '')}"
                                data-revoke-mcp="${escapeHtml((freshToken.token || '').slice(0, 12))}"
                              >
                                Revoke
                              </button>
                            </div>
                          </div>
                        </div>
                      `
                      : ''
                  }

                  <pre class="code-box" id="mcp-client-config" style="margin-top:10px;">${escapeHtml(clientConfigJson)}</pre>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
                    <button type="button" class="btn btn-sm btn-outline" id="btn-copy-mcp-config">
                      📋 Copy Stdio Config
                    </button>
                  </div>
                </div>
              </div>

              <div class="card" style="margin-bottom:18px;">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
                  <h3>Active Tokens &amp; Connections (${connected.length})</h3>
                  <span class="muted" style="font-size:0.84rem;">All tokens are masked by default. Revoking takes effect immediately.</span>
                </div>
                ${
                  connected.length
                    ? `
                      <div class="myai-token-list">
                        ${connected
                          .map(
                            (c) => `
                              <div class="myai-token-row">
                                <div>
                                  <strong>${escapeHtml(c.client_name)}</strong>
                                  <span class="pill-badge ${c.is_verified ? 'badge-live' : 'badge-lavender'}" style="margin-left:6px;">
                                    ${
                                      c.auth_method === 'oauth'
                                        ? c.is_verified
                                          ? 'Verified OAuth'
                                          : 'OAuth (unverified)'
                                        : 'Local token'
                                    }
                                  </span>
                                  <code style="margin-left:8px;">${escapeHtml(c.token_preview || '••••••••')}</code>
                                </div>
                                <button
                                  type="button"
                                  class="btn btn-sm btn-danger"
                                  data-revoke-token-id="${escapeHtml(c.token_id || '')}"
                                >
                                  Revoke
                                </button>
                              </div>
                            `
                          )
                          .join('')}
                      </div>
                    `
                    : `<p class="muted" style="margin-bottom:0;font-size:0.88rem;">No active AI tokens or direct connections.</p>`
                }
              </div>

              <div class="card card-lavender">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
                  <h3>🧪 MCP Tool Playground (${tools.length} Tools)</h3>
                  <span class="pill-badge badge-lavender">POST /mcp</span>
                </div>
                <p class="muted" style="font-size:0.86rem;">
                  Test Wingmate’s server-authorised MCP tools directly using your current session token.
                </p>

                <div class="field-group" style="margin-bottom:10px;">
                  <label class="field-label" for="mcp-tool-select" style="font-size:0.85rem;">Select MCP Tool</label>
                  <select id="mcp-tool-select" class="select">
                    ${tools
                      .map(
                        (t) =>
                          `<option value="${escapeHtml(t.name)}" ${
                            t.name === selectedToolName ? 'selected' : ''
                          }>${escapeHtml(t.name)}</option>`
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

                <button type="button" class="btn btn-primary btn-sm" id="btn-call-mcp-tool">
                  ▶ Invoke MCP Tool (POST /mcp)
                </button>

                <pre
                  id="mcp-probe-output"
                  class="code-box"
                  style="margin-top:12px;${state.mcpLastResponse ? '' : 'display:none;'}"
                >${escapeHtml(state.mcpLastResponse || '')}</pre>
              </div>
            </div>
          `
          : ''
      }
    </section>
  `;
}
