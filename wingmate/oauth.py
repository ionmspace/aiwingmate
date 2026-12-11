"""OAuth 2.1 + PKCE (S256) + RFC 9728 / RFC 8414 / RFC 7591 for remote MCP clients (ChatGPT, Claude, etc.)."""

from __future__ import annotations

import base64
import hashlib
import html
import hmac
import re
from typing import Any
from urllib.parse import urlencode, urlparse

from .db import WingmateDB

DEFAULT_SCOPE = "wingmate:mcp"
DRAFT_SCOPE = "wingmate:profile_draft"
DRAFT_TOKEN_SECONDS = 86400


def is_chatgpt_callback(uri: str) -> bool:
    """Only accept ChatGPT's stable and per-connector callback URLs."""
    try:
        parsed = urlparse(uri)
    except ValueError:
        return False
    return bool(
        parsed.scheme == "https" and parsed.netloc == "chatgpt.com"
        and not (parsed.params or parsed.query or parsed.fragment)
        and (
            parsed.path == "/connector_platform_oauth_redirect"
            or re.fullmatch(r"/connector/oauth/[A-Za-z0-9_-]{1,200}", parsed.path)
        )
    )


def is_safe_redirect_uri(uri: str) -> bool:
    """Allow HTTPS redirect URIs (e.g. chatgpt.com, claude.ai) or localhost for dev testing."""
    try:
        parsed = urlparse(uri)
    except ValueError:
        return False
    if parsed.scheme == "https" and bool(parsed.netloc):
        return True
    if parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1"):
        return True
    return False


def build_protected_resource_metadata(origin: str, *, draft_only: bool = False) -> dict[str, Any]:
    """RFC 9728 OAuth Protected Resource Metadata for /mcp."""
    base = origin.rstrip("/")
    return {
        "resource": f"{base}/mcp",
        "authorization_servers": [base],
        "bearer_methods_supported": ["header"],
        "scopes_supported": [DRAFT_SCOPE if draft_only else DEFAULT_SCOPE],
        **({} if draft_only else {"resource_documentation": f"{base}/"}),
    }


def build_auth_server_metadata(origin: str, *, draft_only: bool = False) -> dict[str, Any]:
    """RFC 8414 OAuth 2.0 Authorization Server Metadata."""
    base = origin.rstrip("/")
    return {
        "issuer": base,
        "authorization_endpoint": f"{base}/oauth/authorize",
        "token_endpoint": f"{base}/oauth/token",
        "registration_endpoint": f"{base}/oauth/register",
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"] if draft_only else ["none", "client_secret_post"],
        "scopes_supported": [DRAFT_SCOPE if draft_only else DEFAULT_SCOPE],
        "client_id_metadata_document_supported": not draft_only,
        **({"revocation_endpoint": f"{base}/oauth/revoke"} if draft_only else {}),
    }


def verify_pkce_s256(code_verifier: str, expected_challenge: str) -> bool:
    """Verify RFC 7636 PKCE S256 challenge."""
    if not code_verifier or not expected_challenge:
        return False
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    actual = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return hmac.compare_digest(actual, expected_challenge)


def resolve_client_and_redirect(
    db: WingmateDB, client_id: str, redirect_uri: str, *, draft_only: bool = False
) -> dict[str, Any]:
    """Validate either a dynamically registered client or a CIMD HTTPS URL client_id."""
    if not client_id or not redirect_uri:
        raise ValueError("Missing client_id or redirect_uri.")
    if not is_safe_redirect_uri(redirect_uri):
        raise ValueError("redirect_uri must be HTTPS (or localhost for local development).")
    if draft_only and not is_chatgpt_callback(redirect_uri):
        raise ValueError("Use the ChatGPT callback URL registered for this connector.")

    registered = db.get_oauth_client(client_id)
    if registered:
        allowed = registered.get("redirect_uris") or []
        if redirect_uri not in allowed:
            raise ValueError("redirect_uri does not match registered client.")
        return registered

    # Support ChatGPT Client ID Metadata Documents (CIMD) where client_id is an HTTPS URL
    parsed_cid = urlparse(client_id)
    if not draft_only and parsed_cid.scheme == "https" and parsed_cid.netloc:
        return {
            "client_id": client_id,
            "client_name": parsed_cid.netloc,
            "redirect_uris": [redirect_uri],
        }

    raise ValueError("Unknown OAuth client_id. Register via /oauth/register first.")


def infer_provider_name(client_name: str, redirect_uri: str) -> str:
    combined = f"{client_name} {redirect_uri}".lower()
    if "openai" in combined or "chatgpt" in combined:
        return "chatgpt"
    if "anthropic" in combined or "claude" in combined:
        return "claude"
    if "google" in combined or "gemini" in combined:
        return "gemini"
    return "other"


def render_oauth_consent_html(
    *,
    client_name: str,
    client_id: str,
    redirect_uri: str,
    state: str,
    code_challenge: str,
    code_challenge_method: str,
    scope: str,
    resource: str,
    error_message: str = "",
    signed_in_name: str = "",
    draft_only: bool = False,
) -> str:
    """Render a warm, branded Wingmate OAuth 2.1 sign-in & consent page."""
    esc = html.escape
    err_html = (
        f'<div class="err">{esc(error_message)}</div>' if error_message else ""
    )
    hidden_fields = "".join(
        f'<input type="hidden" name="{esc(k)}" value="{esc(v)}" />'
        for k, v in (
            ("client_id", client_id),
            ("redirect_uri", redirect_uri),
            ("state", state),
            ("code_challenge", code_challenge),
            ("code_challenge_method", code_challenge_method),
            ("scope", scope),
            ("resource", resource),
        )
    )

    web_approval = f"""
    <form method="POST" action="/oauth/authorize">
      {hidden_fields}
      <input type="hidden" name="decision" value="approve_signed_in" />
      <button type="submit" class="btn btn-primary">Authorize as {esc(signed_in_name)}</button>
    </form>
    <hr class="divider" />
    """ if signed_in_name and not draft_only else ""
    demo_approval = f"""
    <hr class="divider" />
    <form method="POST" action="/oauth/authorize" style="display:flex;gap:8px;">
      {hidden_fields}
      <input type="hidden" name="decision" value="demo_approve" />
      <button type="submit" name="demo_user_id" value="user_a" class="btn btn-secondary">🦊 Demo: Authorize as Maya</button>
      <button type="submit" name="demo_user_id" value="user_b" class="btn btn-secondary">🦦 Demo: Authorize as Liam</button>
    </form>
    """ if not draft_only else ""
    permissions = (
        "<p>Sign in with your Wingmate email and password. ChatGPT can send a draft for you to review in Wingmate. "
        "Your draft stays private until you choose what to share.</p>"
        if draft_only else (
            f"<p>Sign in to link {esc(client_name)} with Wingmate. Choose exactly which profile fields to share in My AI.</p>"
            "<ul><li>Access is limited to approved profile fields</li>"
            "<li>You can verify or revoke this connection in My AI</li></ul>"
        )
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Authorize Wingmate MCP</title>
  <style>
    body {{
      margin: 0; font-family: 'Segoe UI', system-ui, sans-serif;
      background: #FFF8EF; color: #343047; display: grid; place-items: center;
      min-height: 100vh; padding: 20px; box-sizing: border-box;
    }}
    .card {{
      width: 100%; max-width: 460px; background: #FFFFFF; border-radius: 22px;
      border: 1px solid #EAE1D5; padding: 28px; box-shadow: 0 12px 32px rgba(52,48,71,0.1);
    }}
    .badge {{
      display: inline-block; background: #F1ECFB; color: #5E4B8B; font-weight: 700;
      font-size: 12px; padding: 4px 12px; border-radius: 999px; margin-bottom: 10px;
    }}
    h1 {{ margin: 0 0 8px; font-size: 22px; }}
    p {{ margin: 0 0 14px; color: #5C5773; font-size: 14px; line-height: 1.5; }}
    ul {{ margin: 0 0 16px 18px; padding: 0; font-size: 13px; color: #343047; }}
    label {{ display: block; font-size: 13px; font-weight: 700; margin-bottom: 4px; }}
    input[type="email"], input[type="password"] {{
      width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 10px;
      border: 1px solid #EAE1D5; margin-bottom: 12px; font-size: 14px;
    }}
    .btn {{
      width: 100%; border: none; border-radius: 999px; padding: 11px 16px; font-weight: 700;
      cursor: pointer; font-size: 14px; margin-bottom: 8px;
    }}
    .btn-primary {{ background: #D95346; color: #FFFFFF; }}
    .btn-secondary {{ background: #FFD89C; color: #343047; }}
    .btn-outline {{ background: #FFFFFF; border: 1px solid #EAE1D5; color: #343047; }}
    .err {{
      background: #FFF0EE; color: #9E2A20; border: 1px solid #F4B8B1;
      padding: 10px 12px; border-radius: 10px; font-size: 13px; margin-bottom: 12px;
    }}
    .divider {{ border: none; border-top: 1px solid #EAE1D5; margin: 14px 0; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">🏮 Wingmate Connection Consent</div>
    <h1>Connect {esc(client_name)} to Wingmate</h1>
    {permissions}
    {err_html}
    {web_approval}
    <form method="POST" action="/oauth/authorize">
      {hidden_fields}
      <input type="hidden" name="decision" value="approve" />
      <label for="email">Wingmate Email</label>
      <input id="email" name="email" type="email" autocomplete="username" required />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required />
      <button type="submit" class="btn btn-primary">{'Allow private drafts' if draft_only else 'Sign In &amp; Authorize MCP Access'}</button>
    </form>
    {demo_approval}
    <form method="POST" action="/oauth/authorize">
      {hidden_fields}
      <input type="hidden" name="decision" value="deny" />
      <button type="submit" class="btn btn-outline">Cancel &amp; Deny</button>
    </form>
  </div>
</body>
</html>"""


def build_redirect_url(redirect_uri: str, params: dict[str, str]) -> str:
    sep = "&" if "?" in redirect_uri else "?"
    return f"{redirect_uri}{sep}{urlencode(params)}"
