/** API client for Wingmate backend with Bearer session auth */

const returnedFromProvider = ['connected', 'linked'].includes(new URLSearchParams(location.search).get('social'));
if (returnedFromProvider) localStorage.removeItem('wingmate_auth_token');
let authToken = localStorage.getItem('wingmate_auth_token') || '';
let activeUserId = localStorage.getItem('wingmate_active_user') || 'user_a';

export function getAuthToken() {
  return authToken;
}

export function setAuthSession(token, userId) {
  authToken = token || '';
  if (authToken) {
    localStorage.setItem('wingmate_auth_token', authToken);
  } else {
    localStorage.removeItem('wingmate_auth_token');
  }
  if (userId) {
    activeUserId = userId;
    localStorage.setItem('wingmate_active_user', userId);
  }
}

export function clearAuthSession() {
  authToken = '';
  localStorage.removeItem('wingmate_auth_token');
}

export function getActiveUserId() {
  return activeUserId;
}

export function setActiveUserId(userId) {
  activeUserId = userId;
  localStorage.setItem('wingmate_active_user', userId);
}

function buildHeaders(extra = {}) {
  const headers = { ...extra };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  } else if (activeUserId) {
    headers['X-Wingmate-User'] = activeUserId;
  }
  return headers;
}

export async function apiGet(path) {
  const res = await fetch(path, {
    headers: buildHeaders(),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function apiPost(path, body = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function apiMcp(method, params = {}, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch('/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method,
      params,
    }),
  });
  return res.json();
}
