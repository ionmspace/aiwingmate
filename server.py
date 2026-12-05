"""Main HTTP server for Wingmate (UI + REST API + MCP JSON-RPC endpoint)."""

from __future__ import annotations

import json
import mimetypes
import os
import threading
import time
from collections import defaultdict, deque
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from wingmate.config import BASE_DIR, Settings, load_settings
from wingmate.db import WingmateDB
from wingmate.game_engine import (
    handle_bowling_action,
    handle_cinema_action,
    handle_connection_consent,
    handle_heart_to_heart_action,
)
from wingmate.gemini_orchestrator import GeminiOrchestrator
from wingmate.mcp_gateway import MCP_TOOL_DEFINITIONS, MCPGateway
from wingmate.mini_games import handle_game_invite, handle_minigame_action
from wingmate.oauth import (
    DEFAULT_SCOPE,
    build_auth_server_metadata,
    build_protected_resource_metadata,
    build_redirect_url,
    infer_provider_name,
    is_safe_redirect_uri,
    render_oauth_consent_html,
    resolve_client_and_redirect,
    verify_pkce_s256,
)
from wingmate.schemas import extract_approved_profile, validate_and_normalize_profile
from wingmate.seed_data import (
    ASSISTANT_PROVIDERS,
    CINEMA_MOVIES,
    DEMO_USERS,
    HEART_TO_HEART_QUESTIONS,
    HEART_TO_HEART_SUGGESTIONS,
    LANTERN_QUAY_LOCATIONS,
    PORTABLE_PROFILE_PROMPT,
)


class RateLimiter:
    """Simple in-memory sliding-window rate limiter per client IP."""

    def __init__(self, max_per_minute: int) -> None:
        self.max_per_minute = max_per_minute
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        cutoff = now - 60.0
        with self._lock:
            q = self._hits[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= self.max_per_minute:
                return False
            q.append(now)
            return True


class WingmateApp:
    """Shared application state wired into HTTP handler."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or load_settings()
        self.db = WingmateDB(self.settings.db_path)
        self.orchestrator = GeminiOrchestrator(self.settings)
        self.mcp = MCPGateway(self.db, self.orchestrator, self.settings)
        self.limiter = RateLimiter(self.settings.rate_limit_per_minute)
        self.static_dir = BASE_DIR / "static"


def make_handler(app: WingmateApp) -> type[BaseHTTPRequestHandler]:
    class WingmateHandler(BaseHTTPRequestHandler):
        server_version = "WingmateHTTP/0.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep server output concise
            pass

        def _send_json(self, status: int, payload: Any, extra_headers: dict[str, str] | None = None) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            for k, v in (extra_headers or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _send_html(self, status: int, markup: str) -> None:
            body = markup.encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _send_redirect(self, location: str) -> None:
            self.send_response(302)
            self.send_header("Location", location)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def _public_origin(self) -> str:
            override = os.environ.get("PUBLIC_BASE_URL", "").strip().rstrip("/")
            if override:
                return override
            proto = (
                self.headers.get("X-Forwarded-Proto", "").split(",")[0].strip()
                or "http"
            )
            host = (
                self.headers.get("X-Forwarded-Host", "").split(",")[0].strip()
                or self.headers.get("Host", "").strip()
                or f"127.0.0.1:{app.settings.port}"
            )
            return f"{proto}://{host}"

        def _read_raw_body(self) -> bytes:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length > 1_000_000:
                raise ValueError("Payload too large.")
            return self.rfile.read(length) if length > 0 else b""

        def _read_form_or_json(self) -> dict[str, Any]:
            raw = self._read_raw_body()
            ctype = (self.headers.get("Content-Type", "") or "").lower()
            if "application/x-www-form-urlencoded" in ctype:
                parsed = parse_qs(raw.decode("utf-8", errors="ignore"), keep_blank_values=True)
                return {k: (v[0] if v else "") for k, v in parsed.items()}
            if not raw:
                return {}
            try:
                parsed_json = json.loads(raw.decode("utf-8"))
            except json.JSONDecodeError as exc:
                raise ValueError("Invalid request body.") from exc
            if not isinstance(parsed_json, dict):
                raise ValueError("Request body must be a JSON object.")
            return parsed_json

        def _send_mcp_unauthorized(self) -> None:
            origin = self._public_origin()
            meta_url = f"{origin}/.well-known/oauth-protected-resource"
            self._send_json(
                401,
                {
                    "error": "unauthorized",
                    "error_description": "Valid OAuth 2.1 Bearer token required for /mcp.",
                },
                extra_headers={
                    "WWW-Authenticate": f'Bearer resource_metadata="{meta_url}", scope="{DEFAULT_SCOPE}"',
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id",
                },
            )

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Mcp-Session-Id, X-Wingmate-User")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def _read_json_body(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length > 1_000_000:
                raise ValueError("Payload too large.")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                parsed = json.loads(raw.decode("utf-8"))
            except json.JSONDecodeError as exc:
                raise ValueError("Invalid JSON request body.") from exc
            if not isinstance(parsed, dict):
                raise ValueError("Request body must be a JSON object.")
            return parsed

        def _bearer_token(self) -> str:
            auth = self.headers.get("Authorization", "")
            if auth.startswith("Bearer "):
                return auth[7:].strip()
            return ""

        def _authenticated_session(self) -> dict[str, Any] | None:
            token = self._bearer_token()
            if not token:
                return None
            return app.db.get_session_by_token(token)

        def _active_user_id(self) -> str:
            sess = self._authenticated_session()
            if sess:
                return sess["user_id"]
            demo_user = self.headers.get("X-Wingmate-User", "").strip()
            if demo_user in ("user_a", "user_b"):
                return demo_user
            if demo_user:
                prof = app.db.get_profile(demo_user)
                if prof:
                    return demo_user
            return "user_a"

        def _check_rate_limit(self) -> bool:
            ip = self.client_address[0] if self.client_address else "local"
            if not app.limiter.allow(ip):
                self._send_json(
                    HTTPStatus.TOO_MANY_REQUESTS,
                    {"error": "Rate limit exceeded. Please pause briefly."},
                )
                return False
            return True

        def do_GET(self) -> None:
            if not self._check_rate_limit():
                return
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/api/health":
                self._send_json(
                    200,
                    {
                        "status": "ok",
                        "gemini_configured": app.settings.gemini_enabled,
                        "gemini_model": app.settings.gemini_model,
                        "demo_threshold": app.settings.demo_adventure_threshold,
                        "standard_threshold": app.settings.adventure_threshold,
                    },
                )
                return

            if path == "/api/auth/me":
                sess = self._authenticated_session()
                user = app.db.get_user_by_id(sess["user_id"]) if sess else None
                self._send_json(
                    200,
                    {
                        "authenticated": bool(user),
                        "user": user,
                        "db_stats": app.db.get_db_stats(),
                    },
                )
                return

            if path == "/api/bootstrap":
                sess = self._authenticated_session()
                user_id = self._active_user_id()
                auth_user = app.db.get_user_by_id(sess["user_id"]) if sess else None
                profile = app.db.get_profile(user_id, include_revoked=True)
                intros = app.db.list_introductions_for_user(user_id)
                convs = app.db.list_conversations_for_user(user_id)
                intro = intros[0] if intros else None
                conv = convs[0] if convs else None
                if conv and intro and intro["conv_id"] != conv["conv_id"]:
                    intro = None
                world = app.db.get_active_world_for_user(user_id)
                all_worlds = app.db.list_world_sessions_for_user(user_id)
                threshold = app.settings.demo_adventure_threshold
                world_view = (
                    app.db.redact_world_for_viewer(world, user_id, threshold)
                    if world
                    else None
                )
                world_views = [
                    app.db.redact_world_for_viewer(w, user_id, threshold)
                    for w in all_worlds
                ]
                candidates = app.db.list_candidates(user_id)
                self._send_json(
                    200,
                    {
                        "authenticated": bool(auth_user),
                        "auth_user": auth_user,
                        "db_stats": app.db.get_db_stats(),
                        "active_user_id": user_id,
                        "gemini_configured": app.settings.gemini_enabled,
                        "gemini_model": app.settings.gemini_model,
                        "adventure_threshold": threshold,
                        "standard_threshold": app.settings.adventure_threshold,
                        "max_agent_turns": app.settings.max_agent_turns,
                        "providers": ASSISTANT_PROVIDERS,
                        "connected_mcp_clients": app.db.get_connected_providers(user_id),
                        "mcp_tools": MCP_TOOL_DEFINITIONS,
                        "mcp_stdio_path": str((BASE_DIR / "mcp_stdio.py").resolve()).replace("\\", "/"),
                        "portable_prompt": PORTABLE_PROFILE_PROMPT,
                        "demo_profiles": DEMO_USERS,
                        "profile": profile,
                        "approved_preview": extract_approved_profile(profile)
                        if profile
                        else None,
                        "candidates": candidates,
                        "conversations": convs,
                        "introductions": intros,
                        "latest_conversation": conv,
                        "latest_introduction": intro,
                        "world_session": world_view,
                        "world_sessions": world_views,
                        "locations": LANTERN_QUAY_LOCATIONS,
                        "cinema_movies": CINEMA_MOVIES,
                        "heart_to_heart_suggestions": HEART_TO_HEART_SUGGESTIONS,
                        "heart_to_heart_questions": HEART_TO_HEART_QUESTIONS,
                    },
                )
                return

            if path in (
                "/.well-known/oauth-protected-resource",
                "/.well-known/oauth-protected-resource/mcp",
            ):
                self._send_json(
                    200,
                    build_protected_resource_metadata(self._public_origin()),
                    extra_headers={"Access-Control-Allow-Origin": "*"},
                )
                return

            if path in (
                "/.well-known/oauth-authorization-server",
                "/.well-known/openid-configuration",
            ):
                self._send_json(
                    200,
                    build_auth_server_metadata(self._public_origin()),
                    extra_headers={"Access-Control-Allow-Origin": "*"},
                )
                return

            if path == "/oauth/authorize":
                qs = parse_qs(parsed.query)
                client_id = (qs.get("client_id") or [""])[0].strip()
                redirect_uri = (qs.get("redirect_uri") or [""])[0].strip()
                response_type = (qs.get("response_type") or ["code"])[0].strip()
                state_param = (qs.get("state") or [""])[0]
                code_challenge = (qs.get("code_challenge") or [""])[0].strip()
                code_challenge_method = (qs.get("code_challenge_method") or ["S256"])[0].strip()
                scope = (qs.get("scope") or [DEFAULT_SCOPE])[0].strip() or DEFAULT_SCOPE
                resource = (qs.get("resource") or [f"{self._public_origin()}/mcp"])[0].strip()

                if response_type != "code":
                    self._send_json(400, {"error": "unsupported_response_type"})
                    return
                if not code_challenge or code_challenge_method != "S256":
                    self._send_json(
                        400,
                        {"error": "invalid_request", "error_description": "PKCE S256 code_challenge is required."},
                    )
                    return
                try:
                    client = resolve_client_and_redirect(app.db, client_id, redirect_uri)
                except ValueError as exc:
                    self._send_json(400, {"error": "invalid_client", "error_description": str(exc)})
                    return

                self._send_html(
                    200,
                    render_oauth_consent_html(
                        client_name=client.get("client_name", client_id),
                        client_id=client_id,
                        redirect_uri=redirect_uri,
                        state=state_param,
                        code_challenge=code_challenge,
                        code_challenge_method=code_challenge_method,
                        scope=scope,
                        resource=resource,
                    ),
                )
                return

            if path == "/mcp":
                sess = self._authenticated_session()
                if not sess:
                    self._send_mcp_unauthorized()
                    return
                self._send_json(
                    200,
                    {
                        "name": "wingmate-mcp",
                        "transport": "streamable-http",
                        "authenticated_user_id": sess["user_id"],
                    },
                    extra_headers={"Access-Control-Allow-Origin": "*"},
                )
                return

            if path == "/api/mcp/tools":
                self._send_json(200, {"tools": MCP_TOOL_DEFINITIONS})
                return

            self._serve_static(path)

        def do_POST(self) -> None:
            if not self._check_rate_limit():
                return
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/oauth/register":
                try:
                    reg_body = self._read_json_body()
                    client_name = str(reg_body.get("client_name", "Remote MCP Client")).strip() or "Remote MCP Client"
                    raw_uris = reg_body.get("redirect_uris")
                    if not isinstance(raw_uris, list) or not raw_uris:
                        raise ValueError("redirect_uris must be a non-empty list.")
                    clean_uris = [str(u).strip() for u in raw_uris if str(u).strip()]
                    if not clean_uris or not all(is_safe_redirect_uri(u) for u in clean_uris):
                        raise ValueError("All redirect_uris must be valid HTTPS or localhost URLs.")
                    created = app.db.register_oauth_client(
                        client_name=client_name, redirect_uris=clean_uris
                    )
                    self._send_json(
                        201,
                        created,
                        extra_headers={"Access-Control-Allow-Origin": "*"},
                    )
                except ValueError as exc:
                    self._send_json(
                        400,
                        {"error": "invalid_client_metadata", "error_description": str(exc)},
                        extra_headers={"Access-Control-Allow-Origin": "*"},
                    )
                return

            if path == "/oauth/authorize":
                try:
                    form = self._read_form_or_json()
                    client_id = str(form.get("client_id", "")).strip()
                    redirect_uri = str(form.get("redirect_uri", "")).strip()
                    state_param = str(form.get("state", ""))
                    code_challenge = str(form.get("code_challenge", "")).strip()
                    code_challenge_method = str(form.get("code_challenge_method", "S256")).strip()
                    scope = str(form.get("scope", DEFAULT_SCOPE)).strip() or DEFAULT_SCOPE
                    resource = str(form.get("resource", f"{self._public_origin()}/mcp")).strip()
                    decision = str(form.get("decision", "deny")).strip()

                    client = resolve_client_and_redirect(app.db, client_id, redirect_uri)
                except ValueError as exc:
                    self._send_json(400, {"error": "invalid_request", "error_description": str(exc)})
                    return

                if decision == "deny":
                    params = {"error": "access_denied"}
                    if state_param:
                        params["state"] = state_param
                    self._send_redirect(build_redirect_url(redirect_uri, params))
                    return

                try:
                    if decision == "demo_approve":
                        demo_id = str(form.get("demo_user_id", "user_a")).strip()
                        user = app.db.get_user_by_id(demo_id)
                        if not user or not user.get("is_demo"):
                            raise PermissionError("Invalid demo account.")
                    else:
                        user = app.db.authenticate_user(
                            email=str(form.get("email", "")),
                            password=str(form.get("password", "")),
                        )
                except PermissionError as exc:
                    self._send_html(
                        400,
                        render_oauth_consent_html(
                            client_name=client.get("client_name", client_id),
                            client_id=client_id,
                            redirect_uri=redirect_uri,
                            state=state_param,
                            code_challenge=code_challenge,
                            code_challenge_method=code_challenge_method,
                            scope=scope,
                            resource=resource,
                            error_message=str(exc),
                        ),
                    )
                    return

                code = app.db.create_oauth_code(
                    client_id=client_id,
                    user_id=user["user_id"],
                    redirect_uri=redirect_uri,
                    code_challenge=code_challenge,
                    code_challenge_method=code_challenge_method,
                    scope=scope,
                    resource=resource,
                )
                params = {"code": code}
                if state_param:
                    params["state"] = state_param
                self._send_redirect(build_redirect_url(redirect_uri, params))
                return

            if path == "/oauth/token":
                cors = {"Access-Control-Allow-Origin": "*"}
                try:
                    form = self._read_form_or_json()
                    grant_type = str(form.get("grant_type", "")).strip()
                    if grant_type != "authorization_code":
                        self._send_json(400, {"error": "unsupported_grant_type"}, extra_headers=cors)
                        return
                    code = str(form.get("code", "")).strip()
                    redirect_uri = str(form.get("redirect_uri", "")).strip()
                    client_id = str(form.get("client_id", "")).strip()
                    code_verifier = str(form.get("code_verifier", "")).strip()

                    record = app.db.consume_oauth_code(code)
                    if not record:
                        self._send_json(
                            400,
                            {"error": "invalid_grant", "error_description": "Code expired or invalid."},
                            extra_headers=cors,
                        )
                        return
                    if client_id and record["client_id"] != client_id:
                        self._send_json(400, {"error": "invalid_grant", "error_description": "client_id mismatch."}, extra_headers=cors)
                        return
                    if redirect_uri and record["redirect_uri"] != redirect_uri:
                        self._send_json(400, {"error": "invalid_grant", "error_description": "redirect_uri mismatch."}, extra_headers=cors)
                        return
                    if not verify_pkce_s256(code_verifier, record["code_challenge"]):
                        self._send_json(
                            400,
                            {"error": "invalid_grant", "error_description": "PKCE code_verifier mismatch."},
                            extra_headers=cors,
                        )
                        return

                    client = app.db.get_oauth_client(record["client_id"])
                    client_name = (client or {}).get("client_name") or record["client_id"]
                    provider = infer_provider_name(client_name, record["redirect_uri"])
                    sess = app.db.create_session(
                        user_id=record["user_id"],
                        provider=provider,
                        client_name=f"{client_name} (OAuth)",
                    )
                    self._send_json(
                        200,
                        {
                            "access_token": sess["token"],
                            "token_type": "Bearer",
                            "expires_in": 86400,
                            "scope": record["scope"] or DEFAULT_SCOPE,
                        },
                        extra_headers=cors,
                    )
                except ValueError as exc:
                    self._send_json(400, {"error": "invalid_request", "error_description": str(exc)}, extra_headers=cors)
                return

            try:
                body = self._read_json_body()
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
                return

            if path == "/mcp":
                sess = self._authenticated_session()
                if not sess:
                    self._send_mcp_unauthorized()
                    return
                token = sess["token"]
                resp = app.mcp.handle_jsonrpc(body, auth_token=token)
                cors = {
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id",
                }
                if resp is None:
                    self.send_response(202)
                    for k, v in cors.items():
                        self.send_header(k, v)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                self._send_json(200, resp, extra_headers=cors)
                return

            user_id = self._active_user_id()

            try:
                if path == "/api/mcp/token":
                    provider = str(body.get("provider", "claude")).strip().lower()
                    if provider not in ("chatgpt", "gemini", "claude", "other"):
                        provider = "other"
                    client_name = str(body.get("client_name", f"{provider.title()} MCP Client")).strip()[:60]
                    session = app.db.create_session(
                        user_id=user_id,
                        provider=provider,
                        client_name=client_name or "External MCP Client",
                    )
                    self._send_json(
                        200,
                        {
                            "session": session,
                            "mcp_stdio_path": str((BASE_DIR / "mcp_stdio.py").resolve()).replace("\\", "/"),
                        },
                    )
                    return

                if path == "/api/mcp/revoke-token":
                    prefix = str(body.get("token_prefix", "")).strip()
                    revoked = app.db.revoke_mcp_token_by_prefix(user_id, prefix)
                    self._send_json(200, {"revoked": revoked})
                    return

                if path == "/api/auth/register":
                    user = app.db.register_user(
                        email=str(body.get("email", "")),
                        password=str(body.get("password", "")),
                        display_name=str(body.get("display_name", "")),
                        age_confirmed=bool(body.get("age_confirmed", False)),
                        avatar_emoji=str(body.get("avatar_emoji", "🦋")),
                    )
                    session = app.db.create_session(
                        user_id=user["user_id"],
                        provider="web_auth",
                        client_name="Wingmate Web",
                    )
                    self._send_json(
                        200,
                        {"token": session["token"], "user": user},
                    )
                    return

                if path == "/api/auth/login":
                    user = app.db.authenticate_user(
                        email=str(body.get("email", "")),
                        password=str(body.get("password", "")),
                    )
                    session = app.db.create_session(
                        user_id=user["user_id"],
                        provider="web_auth",
                        client_name="Wingmate Web",
                    )
                    self._send_json(
                        200,
                        {"token": session["token"], "user": user},
                    )
                    return

                if path == "/api/auth/demo-login":
                    target_id = str(body.get("user_id", "user_a")).strip()
                    user = app.db.get_user_by_id(target_id)
                    if not user or not user.get("is_demo"):
                        raise ValueError("Unknown demo account.")
                    session = app.db.create_session(
                        user_id=user["user_id"],
                        provider="web_demo",
                        client_name="Wingmate Demo Switcher",
                    )
                    self._send_json(
                        200,
                        {"token": session["token"], "user": user},
                    )
                    return

                if path == "/api/auth/logout":
                    token = self._bearer_token()
                    app.db.delete_session(token)
                    self._send_json(200, {"logged_out": True})
                    return

                if path == "/api/profile/parse":
                    raw_text = str(body.get("raw_text", ""))
                    age_confirmed = bool(body.get("age_eligibility_confirmed", True))
                    existing = app.db.get_profile(user_id, include_revoked=True)
                    draft, parse_source = app.orchestrator.parse_ai_reply_to_profile(
                        raw_text, existing=existing, age_confirmed=age_confirmed
                    )
                    normalized, warnings = validate_and_normalize_profile(
                        draft, user_id=user_id, existing=existing
                    )
                    saved = app.db.save_profile(normalized)
                    self._send_json(
                        200,
                        {
                            "profile": saved,
                            "approved_preview": extract_approved_profile(saved),
                            "warnings": warnings,
                            "parse_source": parse_source,
                        },
                    )
                    return

                if path == "/api/profile/import":
                    raw_profile = body.get("profile")
                    if isinstance(raw_profile, str):
                        raw_profile = json.loads(raw_profile)
                    existing = app.db.get_profile(user_id, include_revoked=True)
                    normalized, warnings = validate_and_normalize_profile(
                        raw_profile, user_id=user_id, existing=existing
                    )
                    saved = app.db.save_profile(normalized)
                    self._send_json(
                        200,
                        {
                            "profile": saved,
                            "approved_preview": extract_approved_profile(saved),
                            "warnings": warnings,
                        },
                    )
                    return

                if path == "/api/profile/revoke":
                    ok = app.db.revoke_permissions(user_id)
                    self._send_json(200, {"revoked": ok})
                    return

                if path == "/api/profile/delete":
                    app.db.delete_user_data(user_id)
                    self._send_json(200, {"deleted": True})
                    return

                if path == "/api/demo/reset":
                    for demo_id in DEMO_USERS:
                        app.db.delete_user_data(demo_id)
                    self._send_json(200, {"reset": True})
                    return

                if path == "/api/matchmaking/start":
                    candidate_id = str(body.get("candidate_user_id", "")).strip()
                    if not candidate_id:
                        candidate_id = "user_b" if user_id == "user_a" else "user_a"
                    if candidate_id in app.db.get_blocked_user_ids(user_id):
                        raise PermissionError("Cannot match with a blocked user.")
                    own = app.db.get_profile(user_id)
                    cand = app.db.get_profile(candidate_id)
                    if not own or not cand:
                        raise ValueError(
                            "Both users need an active approved profile first."
                        )
                    max_turns = body.get("max_turns")
                    focus_topic = str(body.get("focus_topic", "")).strip()
                    result = app.orchestrator.run_agent_conversation(
                        own,
                        cand,
                        max_turns=int(max_turns) if max_turns else None,
                        focus_topic=focus_topic,
                    )
                    conv = app.db.save_agent_conversation(
                        user_a_id=user_id,
                        user_b_id=candidate_id,
                        messages=result["messages"],
                        mode=result["mode"],
                    )
                    intro = app.db.create_introduction(
                        conv_id=conv["conv_id"],
                        user_a_id=user_id,
                        user_b_id=candidate_id,
                        recommendation=result["recommendation"],
                        mode=result["mode"],
                    )
                    self._send_json(
                        200,
                        {
                            "conversation": conv,
                            "introduction": intro,
                            "mode": result["mode"],
                            "fallback_reason": result.get("fallback_reason"),
                        },
                    )
                    return

                if path == "/api/matchmaking/step":
                    candidate_id = str(body.get("candidate_user_id", "")).strip()
                    if not candidate_id:
                        candidate_id = "user_b" if user_id == "user_a" else "user_a"
                    if candidate_id in app.db.get_blocked_user_ids(user_id):
                        raise PermissionError("Cannot match with a blocked user.")
                    conv_id = str(body.get("conv_id", "")).strip()
                    max_turns = max(2, min(10, int(body.get("max_turns") or app.settings.max_agent_turns)))
                    focus_topic = str(body.get("focus_topic", "")).strip()
                    user_nudge = str(body.get("user_nudge", "")).strip()

                    existing_conv = app.db.get_agent_conversation(conv_id) if conv_id else None
                    if existing_conv:
                        if user_id not in (existing_conv["user_a_id"], existing_conv["user_b_id"]):
                            raise PermissionError("Conversation not accessible.")
                        user_a_id = existing_conv["user_a_id"]
                        user_b_id = existing_conv["user_b_id"]
                        messages = list(existing_conv["messages"])
                    else:
                        user_a_id = user_id
                        user_b_id = candidate_id
                        messages = []

                    prof_a = app.db.get_profile(user_a_id)
                    prof_b = app.db.get_profile(user_b_id)
                    if not prof_a or not prof_b:
                        raise ValueError("Both users need an active approved profile first.")

                    step = app.orchestrator.generate_single_turn(
                        prof_a,
                        prof_b,
                        messages,
                        total_turns=max_turns,
                        focus_topic=focus_topic,
                        user_nudge=user_nudge,
                    )
                    messages.append(step["message"])

                    if len(messages) >= max_turns:
                        finalized = app.orchestrator.finalize_introduction(prof_a, prof_b, messages)
                        conv = app.db.save_agent_conversation(
                            conv_id=conv_id or None,
                            user_a_id=user_a_id,
                            user_b_id=user_b_id,
                            messages=finalized["messages"],
                            mode=finalized["mode"],
                            status="completed",
                        )
                        intro = app.db.create_introduction(
                            conv_id=conv["conv_id"],
                            user_a_id=user_a_id,
                            user_b_id=user_b_id,
                            recommendation=finalized["recommendation"],
                            mode=finalized["mode"],
                        )
                        self._send_json(
                            200,
                            {
                                "conversation": conv,
                                "introduction": intro,
                                "completed": True,
                                "mode": finalized["mode"],
                                "fallback_reason": finalized.get("fallback_reason") or step.get("fallback_reason"),
                            },
                        )
                    else:
                        conv = app.db.save_agent_conversation(
                            conv_id=conv_id or None,
                            user_a_id=user_a_id,
                            user_b_id=user_b_id,
                            messages=messages,
                            mode=step["mode"],
                            status="in_progress",
                        )
                        self._send_json(
                            200,
                            {
                                "conversation": conv,
                                "introduction": None,
                                "completed": False,
                                "mode": step["mode"],
                                "fallback_reason": step.get("fallback_reason"),
                            },
                        )
                    return

                if path == "/api/matchmaking/finish":
                    conv_id = str(body.get("conv_id", "")).strip()
                    existing_conv = app.db.get_agent_conversation(conv_id)
                    if not existing_conv or user_id not in (existing_conv["user_a_id"], existing_conv["user_b_id"]):
                        raise PermissionError("Conversation not found or inaccessible.")
                    prof_a = app.db.get_profile(existing_conv["user_a_id"])
                    prof_b = app.db.get_profile(existing_conv["user_b_id"])
                    if not prof_a or not prof_b:
                        raise ValueError("Active profiles required.")
                    finalized = app.orchestrator.finalize_introduction(
                        prof_a, prof_b, existing_conv["messages"]
                    )
                    conv = app.db.save_agent_conversation(
                        conv_id=conv_id,
                        user_a_id=existing_conv["user_a_id"],
                        user_b_id=existing_conv["user_b_id"],
                        messages=finalized["messages"],
                        mode=finalized["mode"],
                        status="completed",
                    )
                    intro = app.db.create_introduction(
                        conv_id=conv["conv_id"],
                        user_a_id=existing_conv["user_a_id"],
                        user_b_id=existing_conv["user_b_id"],
                        recommendation=finalized["recommendation"],
                        mode=finalized["mode"],
                    )
                    self._send_json(
                        200,
                        {
                            "conversation": conv,
                            "introduction": intro,
                            "completed": True,
                            "mode": finalized["mode"],
                            "fallback_reason": finalized.get("fallback_reason"),
                        },
                    )
                    return

                if path == "/api/introduction/decide":
                    intro_id = str(body.get("intro_id", "")).strip()
                    decision = str(body.get("decision", "")).strip()
                    actor = str(body.get("actor_user_id", user_id)).strip() or user_id
                    updated = app.db.set_introduction_approval(intro_id, actor, decision)
                    world = (
                        app.db.get_active_world_for_user(user_id)
                        if updated.get("mutual_approved")
                        else None
                    )
                    world_view = (
                        app.db.redact_world_for_viewer(
                            world, user_id, app.settings.demo_adventure_threshold
                        )
                        if world
                        else None
                    )
                    self._send_json(
                        200, {"introduction": updated, "world_session": world_view}
                    )
                    return

                if path == "/api/world/invite":
                    session_id = str(body.get("session_id", "")).strip()
                    action = str(body.get("action", "")).strip()
                    location_id = str(body.get("location_id", "")).strip()
                    actor = str(body.get("actor_user_id", user_id)).strip() or user_id
                    session = app.db.get_world_session(session_id)
                    if not session or user_id not in (
                        session["user_a_id"],
                        session["user_b_id"],
                    ):
                        raise PermissionError("Virtual world session not accessible.")
                    updated = handle_game_invite(session, actor, action, location_id)
                    saved = app.db.update_world_session(updated)
                    self._send_json(
                        200,
                        {
                            "world_session": app.db.redact_world_for_viewer(
                                saved, user_id, app.settings.demo_adventure_threshold
                            )
                        },
                    )
                    return

                if path == "/api/world/minigame":
                    session_id = str(body.get("session_id", "")).strip()
                    game_id = str(body.get("game_id", "")).strip()
                    action = str(body.get("action", "")).strip()
                    actor = str(body.get("actor_user_id", user_id)).strip() or user_id
                    session = app.db.get_world_session(session_id)
                    if not session or user_id not in (
                        session["user_a_id"],
                        session["user_b_id"],
                    ):
                        raise PermissionError("Session not accessible.")
                    updated = handle_minigame_action(session, actor, game_id, action, body)
                    saved = app.db.update_world_session(updated)
                    self._send_json(
                        200,
                        {
                            "world_session": app.db.redact_world_for_viewer(
                                saved, user_id, app.settings.demo_adventure_threshold
                            )
                        },
                    )
                    return

                if path == "/api/world/navigate":
                    session_id = str(body.get("session_id", "")).strip()
                    location = str(body.get("location", "quay")).strip()
                    session = app.db.get_world_session(session_id)
                    if not session or user_id not in (
                        session["user_a_id"],
                        session["user_b_id"],
                    ):
                        raise PermissionError("Virtual world session not accessible.")
                    session["location"] = location
                    session["current_game"] = location
                    saved = app.db.update_world_session(session)
                    self._send_json(
                        200,
                        {
                            "world_session": app.db.redact_world_for_viewer(
                                saved, user_id, app.settings.demo_adventure_threshold
                            )
                        },
                    )
                    return

                if path == "/api/world/bowling":
                    session_id = str(body.get("session_id", "")).strip()
                    action = str(body.get("action", "")).strip()
                    actor = str(body.get("actor_user_id", user_id)).strip() or user_id
                    session = app.db.get_world_session(session_id)
                    if not session or user_id not in (
                        session["user_a_id"],
                        session["user_b_id"],
                    ):
                        raise PermissionError("Session not accessible.")
                    updated = handle_bowling_action(session, actor, action, body)
                    saved = app.db.update_world_session(updated)
                    self._send_json(
                        200,
                        {
                            "world_session": app.db.redact_world_for_viewer(
                                saved, user_id, app.settings.demo_adventure_threshold
                            )
                        },
                    )
                    return

                if path == "/api/world/cinema":
                    session_id = str(body.get("session_id", "")).strip()
                    action = str(body.get("action", "")).strip()
                    actor = str(body.get("actor_user_id", user_id)).strip() or user_id
                    session = app.db.get_world_session(session_id)
                    if not session or user_id not in (
                        session["user_a_id"],
                        session["user_b_id"],
                    ):
                        raise PermissionError("Session not accessible.")
                    updated = handle_cinema_action(
                        session, actor, action, body, app.orchestrator
                    )
                    saved = app.db.update_world_session(updated)
                    self._send_json(
                        200,
                        {
                            "world_session": app.db.redact_world_for_viewer(
                                saved, user_id, app.settings.demo_adventure_threshold
                            )
                        },
                    )
                    return

                if path == "/api/world/heart-to-heart":
                    session_id = str(body.get("session_id", "")).strip()
                    action = str(body.get("action", "")).strip()
                    actor = str(body.get("actor_user_id", user_id)).strip() or user_id
                    session = app.db.get_world_session(session_id)
                    if not session or user_id not in (
                        session["user_a_id"],
                        session["user_b_id"],
                    ):
                        raise PermissionError("Session not accessible.")
                    updated = handle_heart_to_heart_action(
                        session,
                        actor,
                        action,
                        body,
                        app.settings.demo_adventure_threshold,
                    )
                    saved = app.db.update_world_session(updated)
                    self._send_json(
                        200,
                        {
                            "world_session": app.db.redact_world_for_viewer(
                                saved, user_id, app.settings.demo_adventure_threshold
                            )
                        },
                    )
                    return

                if path == "/api/world/consent":
                    session_id = str(body.get("session_id", "")).strip()
                    choice = str(body.get("choice", "")).strip()
                    actor = str(body.get("actor_user_id", user_id)).strip() or user_id
                    note = str(body.get("contact_note", ""))
                    msg = str(body.get("message_text", ""))
                    session = app.db.get_world_session(session_id)
                    if not session or user_id not in (
                        session["user_a_id"],
                        session["user_b_id"],
                    ):
                        raise PermissionError("Session not accessible.")
                    updated = handle_connection_consent(
                        session, actor, choice, contact_note=note, message_text=msg
                    )
                    saved = app.db.update_world_session(updated)
                    self._send_json(
                        200,
                        {
                            "world_session": app.db.redact_world_for_viewer(
                                saved, user_id, app.settings.demo_adventure_threshold
                            )
                        },
                    )
                    return

                if path == "/api/safety/report":
                    target_id = str(body.get("target_user_id", "")).strip()
                    action = str(body.get("action", "report")).strip()
                    reason = str(body.get("reason", "User requested safety action")).strip()[:240]
                    if action not in ("block", "report"):
                        action = "report"
                    record = app.db.record_safety_action(user_id, target_id, action, reason)
                    self._send_json(200, {"record": record})
                    return

                self._send_json(404, {"error": f"Unknown endpoint: {path}"})
            except PermissionError as exc:
                self._send_json(403, {"error": str(exc)})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

        def _serve_static(self, req_path: str) -> None:
            clean = req_path.lstrip("/") or "index.html"
            target = (app.static_dir / clean).resolve()
            if not str(target).startswith(str(app.static_dir.resolve())):
                self._send_json(403, {"error": "Forbidden"})
                return
            if target.is_dir():
                target = target / "index.html"
            if not target.exists():
                target = app.static_dir / "index.html"
            mime, _ = mimetypes.guess_type(str(target))
            content = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(content)

    return WingmateHandler


def create_server(settings: Settings | None = None) -> tuple[ThreadingHTTPServer, WingmateApp]:
    app = WingmateApp(settings=settings)
    handler = make_handler(app)
    httpd = ThreadingHTTPServer((app.settings.host, app.settings.port), handler)
    return httpd, app


def main() -> None:
    httpd, app = create_server()
    print(
        f"Wingmate running at http://127.0.0.1:{app.settings.port} "
        f"(Gemini: {'LIVE' if app.settings.gemini_enabled else 'SIMULATED FALLBACK'})"
    )
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        app.db.close()


if __name__ == "__main__":
    main()
