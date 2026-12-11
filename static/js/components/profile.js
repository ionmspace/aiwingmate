import { escapeHtml } from '../state.js';
import { PROFILE_REVIEW_FIELDS } from './my_ai.js';

const PROFILE_FIELDS = [
  ...PROFILE_REVIEW_FIELDS.filter(({ key }) => key !== 'display_name'),
  { key: 'intellectual_interests', label: 'Curiosities', type: 'list' },
  { key: 'lifestyle_preferences', label: 'Lifestyle', type: 'list' },
  { key: 'communication_preferences', label: 'How I like to communicate', type: 'list' },
  { key: 'explicit_relationship_preferences', label: 'Relationship preferences', type: 'list' },
];

const PROMPTS = [
  { key: 'preferred_shared_activities', question: 'What would make a first hangout feel easy for you?', hint: 'A coffee walk, a game, a bookshop…' },
  { key: 'personal_values', question: 'What helps you feel comfortable with someone?', hint: 'Taking it slowly, kindness, a sense of humour…' },
  { key: 'relationship_intentions', question: 'What kind of connection are you looking for?', hint: 'A friendship to start, a long-term relationship, still figuring it out…' },
];

function fieldText(value) {
  return Array.isArray(value) ? value.join('\n') : (value || '');
}

function readList(text) {
  return text.split(/[,\n]+/).map((item) => item.trim()).filter(Boolean);
}

function entries(profile) {
  return PROFILE_FIELDS.filter(({ key }) => Boolean(profile?.[key]?.length));
}

function renderDetails(profile, fields) {
  return `<dl class="profile-details">${fields.map(({ key, label }) => `
    <div><dt>${escapeHtml(label)}</dt><dd>${Array.isArray(profile[key])
      ? `<ul class="profile-tags">${profile[key].map((value) => `<li>${escapeHtml(value)}</li>`).join('')}</ul>`
      : escapeHtml(profile[key])}</dd></div>`).join('')}</dl>`;
}

function renderDraftActions(boot) {
  return `
    <button type="button" class="btn btn-outline" data-profile-import>Bring a draft from my AI</button>
    ${boot.profile_draft ? '<button type="button" class="btn btn-outline" data-profile-draft-review>Review ChatGPT draft</button>' : ''}`;
}

function renderField(profile, field, text = fieldText(profile[field.key])) {
  const { key, label, type } = field;
  const approved = fieldText(profile[key]) === text
    && profile.information_provenance?.[key] === 'approved'
    && profile.sharing_permissions?.fields?.[key];
  return `<div class="profile-field">
    <label class="field-label" for="profile-${key}">${escapeHtml(label)}</label>
    ${type === 'list' ? `<textarea id="profile-${key}" class="input" rows="2" data-profile-field="${key}"
        data-field-type="list" aria-describedby="profile-list-hint">${escapeHtml(text)}</textarea>`
      : `<input id="profile-${key}" class="input" data-profile-field="${key}" maxlength="180" value="${escapeHtml(text)}" />`}
    <label class="profile-checkbox"><input type="checkbox" data-share-field="${key}" ${approved ? 'checked' : ''} /> Let my Wingmate use this</label>
  </div>`;
}

function renderAccess(permissions, guided = false) {
  if (guided) return `<label class="profile-checkbox profile-match-control">
    <input type="checkbox" id="prof-setup-match" ${permissions.allow_matchmaking && permissions.allow_agent_conversations ? 'checked' : ''} />
    <span>Show me in Discover and allow Wingmate to suggest introductions. My nickname and avatar are visible when I’m discoverable.</span>
  </label>`;
  return `<fieldset class="profile-access">
    <legend>Visibility and introductions</legend>
    <label class="profile-checkbox"><input type="checkbox" id="prof-allow-matchmaking" ${permissions.allow_matchmaking ? 'checked' : ''} /> Show my profile in Discover</label>
    <label class="profile-checkbox"><input type="checkbox" id="prof-allow-agents" ${permissions.allow_agent_conversations ? 'checked' : ''} /> Let my Wingmate start AI introductions</label>
    <p class="muted">Your nickname and avatar are visible when you’re discoverable.</p>
  </fieldset>`;
}

export function renderProfile(boot) {
  const profile = boot.profile || {};
  const name = profile.display_name || boot.auth_user?.display_name || 'Your profile';
  const permissions = profile.sharing_permissions || {};
  const fields = entries(profile);
  const canIntroduce = !profile.revoked && permissions.allow_matchmaking && permissions.allow_agent_conversations;
  const approved = canIntroduce ? entries(boot.approved_preview) : [];
  const providers = boot.social_login?.providers || [];
  const linked = boot.social_login?.linked || [];

  return `<div class="profile-page social-page">
    <header class="profile-hero">
      <span class="profile-avatar" aria-hidden="true">${escapeHtml(profile.avatar_emoji || '🦋')}</span>
      <div><p>Your profile</p><h1>${escapeHtml(name)}</h1></div>
      <div class="profile-hero-actions">
        <button type="button" class="btn btn-primary" data-nav="profile-setup">${fields.length ? 'Update with Wingmate' : 'Set up with Wingmate'}</button>
        ${renderDraftActions(boot)}
      </div>
    </header>
    <div class="profile-columns">
      <section class="profile-panel" aria-labelledby="profile-details-title">
        <h2 id="profile-details-title">About me</h2>
        ${fields.length ? renderDetails(profile, fields) : '<p class="muted">Add a few things you enjoy or what you’re looking for whenever you’re ready.</p>'}
      </section>
      <section class="profile-panel profile-sharing" aria-labelledby="profile-sharing-title">
        <h2 id="profile-sharing-title">What my Wingmate can use</h2>
        ${canIntroduce ? `<p class="muted">Your Wingmate can use your nickname and the details you’ve approved below in introductions.</p>
          ${approved.length ? renderDetails(boot.approved_preview, approved) : '<p class="muted">No other details approved yet.</p>'}` :
          `<p class="muted">${profile.revoked ? 'You’ve paused sharing.' : 'AI introductions are off.'} You can change this under Edit profile and sharing.</p>`}
      </section>
    </div>
    <details class="profile-disclosure">
      <summary>Edit profile and sharing</summary>
      <form id="profile-editor-form">
        <label class="field-label" for="prof-display-name">Name or nickname</label>
        <input class="input" id="prof-display-name" value="${escapeHtml(name)}" maxlength="60" required />
        ${renderAccess(permissions)}
        <p class="muted" id="profile-list-hint">Put each item on its own line. Choose which details your Wingmate can use.</p>
        <div class="profile-editor-grid">${PROFILE_FIELDS.map((field) => renderField(profile, field)).join('')}</div>
        <button type="submit" class="btn btn-primary">Save profile</button>
      </form>
    </details>
    <details class="profile-disclosure">
      <summary>Account and privacy</summary>
      <div class="profile-account">
        ${boot.auth_user?.email ? `<p>${escapeHtml(boot.auth_user.email)}</p>` : ''}
        ${boot.auth_user && !boot.auth_user.is_demo && providers.length ? `<div>
          <h3>Sign-in methods</h3>
          <div class="profile-actions">${providers.map(({ id, label }) => linked.includes(id)
            ? `<span>${escapeHtml(label)} linked</span>`
            : `<button class="btn btn-outline" type="button" data-link-signin="${escapeHtml(id)}">Link ${escapeHtml(label)}</button>`).join('')}</div>
        </div>` : ''}
        <div class="profile-actions">
          <button class="btn btn-outline" id="btn-revoke-perms">Pause all sharing</button>
          <button class="btn btn-danger" id="btn-delete-profile">Delete my data</button>
        </div>
      </div>
    </details>
  </div>`;
}

function renderGuidedChat(profile, setup) {
  const prompt = PROMPTS[setup.step];
  const answer = setup.answers[prompt.key] ?? fieldText(profile[prompt.key]).replace(/\n/g, ', ');
  return `
        <p class="profile-step">Question ${setup.step + 1} of ${PROMPTS.length}</p>
        <ol class="profile-chat-history" aria-label="Your introduction chat">
          ${PROMPTS.slice(0, setup.step).filter(({ key }) => setup.answers[key]).map(({ key, question }) =>
            `<li><p class="profile-bubble">${escapeHtml(question)}</p><p class="profile-bubble profile-answer">${escapeHtml(setup.answers[key])}</p></li>`).join('')}
          <li><p class="profile-bubble" id="setup-question">${escapeHtml(prompt.question)}</p></li>
        </ol>
        ${setup.guidedNote ? `<details class="profile-chat-note">
          <summary>Your last chat reply</summary>
          <p>${escapeHtml(setup.guidedNote)}</p>
        </details>` : ''}
        <form id="profile-chat-form" class="profile-chat-form" data-field="${prompt.key}">
          <label class="visually-hidden" for="profile-chat-answer">Your answer</label>
          <input id="profile-chat-answer" class="input" maxlength="${Math.max(180, answer.length)}" aria-describedby="setup-question"
                 placeholder="${escapeHtml(prompt.hint)}" value="${escapeHtml(answer)}" required />
          <div class="profile-actions">
            <button class="btn btn-primary" type="submit">Continue</button>
            <button class="btn btn-outline" type="button" data-profile-skip="${prompt.key}">Skip question</button>
            ${setup.step ? '<button class="btn btn-outline" type="button" data-profile-back>Back</button>' : ''}
          </div>
        </form>`;
}

function renderLiveChat(boot, setup) {
  const provider = boot.ai_provider === 'openai' ? 'OpenAI' : 'Gemini';
  return `
    <p class="profile-step" id="profile-chat-privacy">This setup chat sends your messages to ${provider} for replies. Your profile is saved when you review and confirm it.</p>
    <ol class="profile-chat-history" aria-label="Your introduction chat">
      <li><p class="profile-bubble">${escapeHtml(PROMPTS[0].question)}</p></li>
      ${setup.messages.map(({ role, text }) => `<li>
        <p class="profile-bubble ${role === 'user' ? 'profile-answer' : ''}">${escapeHtml(text)}</p>
      </li>`).join('')}
    </ol>
    ${setup.error ? `<p class="profile-chat-error" role="alert">${escapeHtml(setup.error)}</p>` : ''}
    ${setup.messages.length < 10 ? `<form id="profile-live-form" class="profile-chat-form">
      <label class="visually-hidden" for="profile-chat-answer">Your message for Wingmate</label>
      <input id="profile-chat-answer" class="input" maxlength="400" autocomplete="off" aria-describedby="profile-chat-privacy"
             placeholder="Write a message…" value="${escapeHtml(setup.input)}" ${setup.pending ? 'disabled' : ''} required />
      <div class="profile-actions">
        <button class="btn btn-primary" type="submit" ${setup.pending ? 'disabled' : ''}>${setup.pending ? 'Wingmate is thinking…' : 'Send'}</button>
        ${setup.messages.length ? '<button class="btn btn-outline" type="button" data-profile-review>Review my draft</button>' : ''}
      </div>
    </form>` : '<button class="btn btn-primary" type="button" data-profile-review>Review my draft</button>'}`;
}

function renderSetupReview(profile, setup) {
  const draft = setup.live ? setup.draft : setup.answers;
  return `
    <h2 id="profile-setup-review" tabindex="-1">Review your profile</h2>
    <p class="muted" id="profile-list-hint">Edit the draft and choose what your Wingmate can use. You can save privately and turn on introductions later.</p>
    ${setup.live && setup.warnings.length ? `<p class="muted">${setup.warnings.map(escapeHtml).join(' ')}</p>` : ''}
    <form id="profile-editor-form" data-guided="true">
      ${entries(draft).map((field) => {
        const answer = draft[field.key];
        const text = field.type === 'list' && typeof answer === 'string' ? readList(answer).join('\n') : fieldText(answer);
        return renderField(profile, field, text);
      }).join('')}
      ${renderAccess(profile.sharing_permissions || {}, true)}
      <div class="profile-actions">
        <button type="submit" class="btn btn-primary">Save and view profile</button>
        <button type="button" class="btn btn-outline" data-profile-back>Back to chat</button>
      </div>
    </form>`;
}

export function renderProfileSetup(boot, setup) {
  const profile = boot.profile || {};
  const reviewing = setup.live ? setup.review : !PROMPTS[setup.step];
  const safeName = escapeHtml(profile.display_name || boot.auth_user?.display_name || 'there');
  const content = reviewing ? renderSetupReview(profile, setup)
    : setup.live ? renderLiveChat(boot, setup) : renderGuidedChat(profile, setup);
  return `<div class="profile-page profile-setup social-page">
    <header class="profile-hero profile-setup-hero">
      <span class="profile-avatar" aria-hidden="true">${escapeHtml(profile.avatar_emoji || '🦋')}</span>
      <div><p>Meet your Wingmate</p><h1>${reviewing ? 'Make it yours.' : `Hi, ${safeName}.`}</h1></div>
    </header>
    <section class="profile-panel profile-chat">
      ${content}
    </section>
    <div class="profile-actions profile-setup-alternatives">
      ${setup.live && !setup.pending ? '<button class="btn btn-outline" type="button" data-profile-use-guided>Use guided questions</button>' : ''}
      ${renderDraftActions(boot)}
      <button class="btn btn-outline" type="button" data-nav="profile">Finish later</button>
    </div>
  </div>`;
}

export function readProfileForm(form, boot) {
  const profile = structuredClone(boot.profile || { display_name: boot.auth_user.display_name });
  profile.age_eligibility_confirmed = true;
  profile.information_provenance ||= {};
  const sharing = profile.sharing_permissions ||= {};
  sharing.fields ||= {};
  const previouslyEnabled = Boolean(sharing.allow_matchmaking && sharing.allow_agent_conversations);
  const name = form.querySelector('#prof-display-name');
  if (name) profile.display_name = name.value.trim();
  profile.information_provenance.display_name = 'approved';
  sharing.fields.display_name = true;

  for (const input of form.querySelectorAll('[data-profile-field]')) {
    const key = input.dataset.profileField;
    const text = input.value.trim();
    if (text !== fieldText(profile[key])) profile[key] = input.dataset.fieldType === 'list' ? readList(text) : text;
    profile[key] ??= input.dataset.fieldType === 'list' ? [] : '';
    const approved = Boolean(profile[key].length) && form.querySelector(`[data-share-field="${key}"]`).checked;
    profile.information_provenance[key] = approved ? 'approved' : profile[key].length ? 'explicit' : 'unknown';
    sharing.fields[key] = approved;
  }

  if (form.dataset.guided) {
    const enabled = form.querySelector('#prof-setup-match').checked;
    if (enabled !== previouslyEnabled) {
      sharing.allow_matchmaking = enabled;
      sharing.allow_agent_conversations = enabled;
    }
  } else {
    sharing.allow_matchmaking = form.querySelector('#prof-allow-matchmaking').checked;
    sharing.allow_agent_conversations = form.querySelector('#prof-allow-agents').checked;
  }
  const introductionsEnabled = Boolean(sharing.allow_matchmaking && sharing.allow_agent_conversations);
  if (introductionsEnabled !== previouslyEnabled) sharing.allow_virtual_world = introductionsEnabled;
  return profile;
}
