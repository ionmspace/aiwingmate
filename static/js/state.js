/** Shared client state + event helpers */

export const state = {
  route: 'home',
  quayView: 'walk',
  authTab: 'login', // 'login' | 'register'
  profileSetup: null,
  profileImportFromProfile: false,
  myAiStep: 'start', // 'start' | 'choose_ai' | 'import' | 'connect' | 'mcp_review'
  myAiProvider: null, // 'chatgpt' | 'claude' | 'gemini' | 'other'
  myAiRawPaste: '',
  myAiDraft: null, // { profile, warnings, approvedFields, isFreshImport }
  myAiVerifyStatus: {}, // providerId -> { status, message }
  myAiAdvancedOpen: false,
  mcpRevealFreshToken: false,
  mcpLocalProvider: 'claude',
  discoverTab: 'browse', // 'browse' | 'ai_chats' | 'hooman_chats' | 'matched'
  matchedFilter: 'all', // 'all' | 'virtual_only' | 'contact_exchanged' | 'heart_to_heart' | 'messaging' | 'friends'
  bootstrap: null,
  localCoopDemo: true,
  busy: false,
  swipedIds: [],
  activeConvId: null,
  activeHoomanSessionId: null,
  callVoiceEnabled: true,
  mcpFreshToken: null,       // Shown masked by default when user mints a local token in Advanced
  mcpSelectedTool: 'find_candidates',
  mcpToolArgs: '{}',
  mcpLastResponse: '',
  runningChats: {}, // candidateId -> { convId, turnsDone, totalTurns, speakingId }
  matchmakingTurns: 6,
  matchmakingFocus: '',
  matchmakingNudge: '',
  matchmakingFallbackReason: '',
};

export function showToast(message) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  if (document.querySelector('.social-page') && root.childElementCount >= 2) {
    while (root.childElementCount >= 2) root.firstElementChild.remove();
  }
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function aiProviderLabel(provider) {
  return { openai: 'OpenAI', gemini: 'Gemini' }[provider] || '';
}

export function getPartnerUserId(boot) {
  const uid = boot?.active_user_id || 'user_a';
  const ws = boot?.world_session;
  if (ws) {
    return ws.user_a_id === uid ? ws.user_b_id : ws.user_a_id;
  }
  const convs = boot?.conversations || [];
  const activeConv = convs.find((c) => c.conv_id === state.activeConvId) || convs[0];
  if (activeConv) {
    return activeConv.user_a_id === uid ? activeConv.user_b_id : activeConv.user_a_id;
  }
  const cands = boot?.candidates || [];
  if (cands.length > 0) return cands[0].user_id;
  return uid === 'user_a' ? 'user_b' : 'user_a';
}

export function getUserLabel(boot, userId) {
  if (!boot) return userId;
  if (userId === boot.active_user_id && boot.profile) {
    return boot.profile.display_name;
  }
  const cand = (boot.candidates || []).find((c) => c.user_id === userId);
  if (cand) return cand.display_name;
  const demo = boot.demo_profiles?.[userId];
  return demo ? demo.display_name : userId;
}

export function getFirstName(label) {
  return String(label || 'them').split(/[\s(]/)[0] || 'them';
}
