"""Main HTTP server for Wingmate (UI + REST API + MCP JSON-RPC endpoint)."""

from __future__ import annotations

import calendar
import json
import math
import mimetypes
import os
import re
import threading
import time
from collections import defaultdict, deque
from http import HTTPStatus
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from wingmate.app_workshop import WORKSHOP_CATALOG
from wingmate.config import BASE_DIR, Settings, load_settings
from wingmate.date_wingmates import date_wingmate_view, handle_date_wingmate
from wingmate.db import WingmateDB
from wingmate.game_engine import (
    handle_bowling_action,
    handle_cinema_action,
    handle_connection_consent,
    handle_heart_to_heart_action,
)
from wingmate.gemini_orchestrator import WingmateOrchestrator
from wingmate.mcp_gateway import MCP_TOOL_DEFINITIONS, MCPGateway
from wingmate.mini_games import (
    handle_game_invite,
    handle_hooman_call,
    handle_minigame_action,
)
from wingmate.oauth import (
    DEFAULT_SCOPE,
    DRAFT_SCOPE,
    DRAFT_TOKEN_SECONDS,
    build_auth_server_metadata,
    build_protected_resource_metadata,
    build_redirect_url,
    infer_provider_name,
    is_chatgpt_callback,
    is_safe_redirect_uri,
    render_oauth_consent_html,
    resolve_client_and_redirect,
    verify_pkce_s256,
)
from wingmate.schemas import (
    SHAREABLE_FIELDS,
    extract_approved_profile,
    validate_and_normalize_profile,
)
from wingmate.seed_data import (
    ASSISTANT_PROVIDERS,
    CINEMA_MOVIES,
    DEMO_USERS,
    HEART_TO_HEART_QUESTIONS,
    HEART_TO_HEART_SUGGESTIONS,
    LANTERN_QUAY_LOCATIONS,
    PORTABLE_PROFILE_PROMPT,
)
from wingmate.social_auth import SocialSignIn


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
        if self.settings.mcp_draft_connector:
            origin = urlparse(self.settings.public_base_url)
            if origin.scheme != "https" or not origin.hostname or origin.path or origin.query or origin.fragment or origin.username:
                raise ValueError("The draft connector requires a canonical HTTPS PUBLIC_BASE_URL.")
        self.db = WingmateDB(self.settings.db_path, database_url=self.settings.database_url)
        self.orchestrator = WingmateOrchestrator(self.settings)
        self.mcp = MCPGateway(self.db, self.orchestrator, self.settings)
        self.limiter = RateLimiter(self.settings.rate_limit_per_minute)
        self.profile_chat_limiter = RateLimiter(12)
        self.quay_limiter = RateLimiter(240)
        self.static_dir = BASE_DIR / "static"
        self.social = SocialSignIn(self.settings)
        self._quay_positions: dict[tuple[str, str], tuple[float, dict[str, float]]] = {}
        self._quay_lock = threading.Lock()

    def update_quay_position(
        self, session_id: str, user_id: str, partner_id: str,
        x: float, z: float, heading: float, side: int,
    ) -> dict[str, Any]:
        now = time.monotonic()
        with self._quay_lock:
            self._quay_positions = {
                key: position for key, position in self._quay_positions.items()
                if now - position[0] < 5
            }
            entry = self._quay_positions.get((session_id, partner_id))
            partner = entry[1] if entry else None
            # The first player to opt in follows. The other keeps their own controls.
            if partner is None or partner["side"]:
                side = 0
            pose = {"x": x, "z": z, "heading": heading, "side": side}
            self._quay_positions[session_id, user_id] = (now, pose)
        return {"partner": partner, "side": side}


def make_handler(app: WingmateApp) -> type[BaseHTTPRequestHandler]:
    draft_only = app.settings.mcp_draft_connector
    oauth_scope = DRAFT_SCOPE if draft_only else DEFAULT_SCOPE
    draft_get_paths = {
        "/healthz", "/mcp", "/oauth/authorize",
        "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp",
        "/.well-known/oauth-authorization-server",
    }
    draft_post_paths = {"/mcp", "/oauth/register", "/oauth/authorize", "/oauth/token", "/oauth/revoke"}

    class WingmateHandler(BaseHTTPRequestHandler):
        server_version = "WingmateHTTP/0.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep server output concise
            pass

        def _send_json(
            self, status: int, payload: Any,
            extra_headers: dict[str, str] | list[tuple[str, str]] | None = None,
        ) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            headers = extra_headers.items() if isinstance(extra_headers, dict) else extra_headers or ()
            for k, v in headers:
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _send_html(self, status: int, markup: str) -> None:
            body = markup.encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if draft_only:
                self.send_header("Referrer-Policy", "no-referrer")
                self.send_header(
                    "Content-Security-Policy",
                    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; "
                    "frame-ancestors 'none'; form-action 'self' https://chatgpt.com",
                )
            self.end_headers()
            self.wfile.write(body)

        def _send_redirect(self, location: str, cookies: tuple[str, ...] = ()) -> None:
            self.send_response(302)
            self.send_header("Location", location)
            self.send_header("Content-Length", "0")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            for cookie in cookies:
                self.send_header("Set-Cookie", cookie)
            self.end_headers()

        def _cookie(self, name: str) -> str:
            try:
                cookies = SimpleCookie(self.headers.get("Cookie", ""))
                return cookies[name].value if name in cookies else ""
            except CookieError:
                return ""

        def _make_cookie(self, name: str, value: str, max_age: int, path: str = "/") -> str:
            cookies = SimpleCookie()
            cookies[name] = value
            item = cookies[name]
            item["httponly"] = True
            item["samesite"] = "Lax"
            item["path"] = path
            item["max-age"] = max_age
            if app.social.secure:
                item["secure"] = True
            return item.OutputString()

        def _issue_social_session(self, user: dict[str, Any]) -> str:
            app.db.delete_session(self._cookie("wingmate_session"))
            session = app.db.create_session(
                user_id=user["user_id"], provider="web_auth", client_name="Wingmate Web",
                auth_method="web_auth",
            )
            return self._make_cookie("wingmate_session", session["token"], 604800)

        def _public_origin(self) -> str:
            override = app.settings.public_base_url or os.environ.get("PUBLIC_BASE_URL", "").strip().rstrip("/")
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

        def _connection_environment(self) -> dict[str, Any]:
            origin = self._public_origin()
            parsed_origin = urlparse(origin)
            hostname = (parsed_origin.hostname or "").lower()
            is_localhost = hostname in (
                "localhost",
                "127.0.0.1",
                "0.0.0.0",
                "::1",
            ) or hostname.endswith(".local")
            is_https = parsed_origin.scheme == "https"
            direct_connect_ready = is_https and not is_localhost and app.settings.mcp_public_enabled
            if is_localhost:
                unavailable_reason = (
                    "ChatGPT cannot reach the Wingmate preview on localhost. "
                    "Use copy-and-paste import for this preview."
                )
            elif not is_https:
                unavailable_reason = (
                    "Direct connection requires a secure HTTPS address. "
                    "Bring your profile from your AI right away instead."
                )
            elif not app.settings.mcp_public_enabled:
                unavailable_reason = (
                    "This deployment does not have a direct link configured for ChatGPT. "
                    "A private Cloud Run URL needs an authorized connection before ChatGPT can reach it. "
                    "Use copy-and-paste import in the meantime."
                )
            else:
                unavailable_reason = ""
            return {
                "public_origin": origin,
                "mcp_endpoint": f"{origin}/mcp",
                "is_localhost": is_localhost,
                "is_https": is_https,
                "direct_connect_ready": direct_connect_ready,
                "unavailable_reason": unavailable_reason,
            }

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
                    "WWW-Authenticate": f'Bearer resource_metadata="{meta_url}", scope="{oauth_scope}"',
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id",
                },
            )

        def do_OPTIONS(self) -> None:
            if draft_only and urlparse(self.path).path not in draft_get_paths | draft_post_paths:
                self._send_json(404, {"error": "Not found."})
                return
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id, X-Wingmate-User")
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

        def _cookie_session(self) -> dict[str, Any] | None:
            cookie = self._cookie("wingmate_session")
            session = app.db.get_session_by_token(cookie) if cookie else None
            if not session or session["auth_method"] != "web_auth":
                return None
            created = time.strptime(session["created_at"], "%Y-%m-%dT%H:%M:%SZ")
            if time.time() - calendar.timegm(created) >= 604800:
                return None
            return session

        def _authenticated_session(self) -> dict[str, Any] | None:
            token = self._bearer_token()
            return app.db.get_session_by_token(token) if token else self._cookie_session()

        def _web_session(self) -> dict[str, Any] | None:
            session = self._authenticated_session()
            return session if session and session["auth_method"] in ("web_auth", "web_demo") else None

        def _signed_in_cookie_name(self) -> str:
            if not self._cookie("wingmate_session"):
                return ""
            session = self._web_session()
            user = app.db.get_user_by_id(session["user_id"]) if session else None
            return user["display_name"] if user else ""

        def _active_user_id(self) -> str:
            sess = self._authenticated_session()
            if sess:
                return sess["user_id"]
            demo_user = self.headers.get("X-Wingmate-User", "").strip()
            if demo_user in ("user_a", "user_b"):
                return demo_user
            return "user_a"

        def _check_rate_limit(self, limiter: RateLimiter | None = None) -> bool:
            ip = self.client_address[0] if self.client_address else "local"
            if not (limiter or app.limiter).allow(ip):
                self._send_json(
                    HTTPStatus.TOO_MANY_REQUESTS,
                    {"error": "Rate limit exceeded. Please pause briefly."},
                )
                return False
            return True

        def _check_draft_authorization(self, scope: str, resource: str, challenge: str, method: str) -> None:
            if not draft_only:
                if scope == DRAFT_SCOPE:
                    raise ValueError("Use the Wingmate draft connector for that scope.")
                return
            if scope != DRAFT_SCOPE or resource != f"{self._public_origin()}/mcp":
                raise ValueError("This authorization must be for the Wingmate draft connector.")
            if method != "S256" or not re.fullmatch(r"[A-Za-z0-9_-]{43}", challenge):
                raise ValueError("A valid PKCE S256 code challenge is required.")

        def _draft_bearer_user(self) -> str | None:
            return app.db.get_draft_connector_user(self._bearer_token(), f"{self._public_origin()}/mcp")

        def do_GET(self) -> None:
            if not self._check_rate_limit():
                return
            parsed = urlparse(self.path)
            path = parsed.path
            if draft_only:
                if path not in draft_get_paths:
                    self._send_json(404, {"error": "Not found."})
                    return
                if path == "/healthz":
                    self._send_json(200, {"status": "ok"})
                    return
            if path.startswith("/api/auth/social/"):
                prefix, provider, action = path.rsplit("/", 2)
                if prefix != "/api/auth/social":
                    self._send_json(404, {"error": "Unknown sign-in route."})
                    return
                params = parse_qs(parsed.query)
                short_path = "/api/auth/social"
                attempt = None
                try:
                    if action == "start":
                        authorization_url, browser_key = app.social.begin(provider)
                        self._send_redirect(authorization_url, (
                            self._make_cookie("wingmate_pending", "", 0, "/api"),
                            self._make_cookie("wingmate_oidc", browser_key, app.social.attempt_lifetime, short_path),
                        ))
                        return
                    if action != "callback":
                        self._send_json(404, {"error": "Unknown sign-in route."})
                        return
                    attempt = app.social.take_attempt(
                        provider, self._cookie("wingmate_oidc"), params.get("state", [""])[0]
                    )
                    remove_attempt = self._make_cookie("wingmate_oidc", "", 0, short_path)
                    if "error" in params:
                        location = "/?social=link-cancelled" if attempt.link_user_id else "/sign-in?social=cancelled"
                        self._send_redirect(location, (remove_attempt,))
                        return
                    identity = app.social.exchange(attempt, params.get("code", [""])[0])
                    user = (
                        app.db.link_social_user(identity, attempt.link_user_id)
                        if attempt.link_user_id else app.db.get_social_user(identity)
                    )
                    if user:
                        self._send_redirect("/?social=linked" if attempt.link_user_id else "/?social=connected", (
                            remove_attempt,
                            self._make_cookie("wingmate_pending", "", 0, "/api"),
                            self._issue_social_session(user),
                        ))
                    elif app.db.email_in_use(identity.email):
                        self._send_redirect("/sign-in?social=link-needed", (remove_attempt,))
                    else:
                        key = app.social.prepare_new_account(identity)
                        self._send_redirect("/sign-in", (
                            remove_attempt, self._make_cookie("wingmate_pending", key, app.social.attempt_lifetime, "/api"),
                        ))
                except (PermissionError, ValueError):
                    location = "/?social=link-failed" if attempt and attempt.link_user_id else "/sign-in?social=failed"
                    cookies = (self._make_cookie("wingmate_oidc", "", 0, short_path),) if attempt else ()
                    self._send_redirect(location, cookies)
                return

            if path == "/api/health":
                self._send_json(
                    200,
                    {
                        "status": "ok",
                        "gemini_configured": app.settings.gemini_enabled,
                        "gemini_model": app.settings.gemini_model,
                        **app.settings.ai_status(),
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
                signed_in_for_visit = sess and sess["auth_method"] in ("web_auth", "web_demo")
                user_id = self._active_user_id()
                auth_user = app.db.get_user_by_id(sess["user_id"]) if sess else None
                profile = app.db.get_profile(user_id, include_revoked=True)
                intros = app.db.list_introductions_for_user(user_id)
                convs = app.db.list_conversations_for_user(user_id)
                intro = intros[0] if intros else None
                conv = convs[0] if convs else None
                if conv and intro and intro["conv_id"] != conv["conv_id"]:
                    intro = None
                world = app.db.get_active_world_for_user(user_id) if signed_in_for_visit else None
                all_worlds = app.db.list_world_sessions_for_user(user_id) if signed_in_for_visit else []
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
                private_draft = app.db.get_profile_draft(user_id) if signed_in_for_visit else None
                pending_sign_in = app.social.pending_account(self._cookie("wingmate_pending"))
                self._send_json(
                    200,
                    {
                        "authenticated": bool(auth_user),
                        "social_login": {
                            "providers": [
                                {"id": provider.key, "label": provider.name}
                                for provider in app.social.providers.values()
                            ],
                            "linked": app.db.get_social_providers(user_id) if signed_in_for_visit else [],
                            "pending": pending_sign_in.provider if pending_sign_in else "",
                        },
                        "auth_user": auth_user,
                        "db_stats": app.db.get_db_stats(),
                        "active_user_id": user_id,
                        "gemini_configured": app.settings.gemini_enabled,
                        "gemini_model": app.settings.gemini_model,
                        **app.settings.ai_status(),
                        "adventure_threshold": threshold,
                        "standard_threshold": app.settings.adventure_threshold,
                        "max_agent_turns": app.settings.max_agent_turns,
                        "providers": ASSISTANT_PROVIDERS,
                        "direct_connect_env": self._connection_environment(),
                        "connected_mcp_clients": app.db.get_connected_providers(user_id),
                        "mcp_tools": MCP_TOOL_DEFINITIONS,
                        "mcp_stdio_path": str((BASE_DIR / "mcp_stdio.py").resolve()).replace("\\", "/"),
                        "portable_prompt": PORTABLE_PROFILE_PROMPT,
                        "demo_profiles": DEMO_USERS,
                        "profile": profile,
                        "profile_draft": (
                            {key: private_draft[key] for key in ("draft_id", "received_at")}
                            if private_draft else None
                        ),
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
                        "server_time": time.time(),
                        "locations": LANTERN_QUAY_LOCATIONS,
                        "workshop_catalog": WORKSHOP_CATALOG,
                        "cinema_movies": CINEMA_MOVIES,
                        "heart_to_heart_suggestions": HEART_TO_HEART_SUGGESTIONS,
                        "heart_to_heart_questions": HEART_TO_HEART_QUESTIONS,
                    },
                )
                return

            if path == "/api/profile/draft":
                web_session = self._web_session()
                if not web_session:
                    self._send_json(401, {"error": "Sign in to review your private draft."})
                    return
                self._send_json(
                    200, {"draft": app.db.get_profile_draft(web_session["user_id"])},
                    extra_headers={"Cache-Control": "no-store"},
                )
                return

            if path in (
                "/.well-known/oauth-protected-resource",
                "/.well-known/oauth-protected-resource/mcp",
            ):
                self._send_json(
                    200,
                    build_protected_resource_metadata(self._public_origin(), draft_only=draft_only),
                    extra_headers={"Access-Control-Allow-Origin": "*"},
                )
                return

            if path in (
                "/.well-known/oauth-authorization-server",
                "/.well-known/openid-configuration",
            ):
                self._send_json(
                    200,
                    build_auth_server_metadata(self._public_origin(), draft_only=draft_only),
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
                scope = (qs.get("scope") or [oauth_scope])[0].strip() or oauth_scope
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
                    self._check_draft_authorization(scope, resource, code_challenge, code_challenge_method)
                    client = resolve_client_and_redirect(app.db, client_id, redirect_uri, draft_only=draft_only)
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
                        signed_in_name="" if draft_only else self._signed_in_cookie_name(),
                        draft_only=draft_only,
                    ),
                )
                return

            if path == "/mcp":
                if draft_only:
                    if not self._draft_bearer_user():
                        self._send_mcp_unauthorized()
                    else:
                        self._send_json(405, {"error": "Use POST for MCP requests."}, extra_headers={"Allow": "POST"})
                    return
                sess = app.db.get_session_by_token(self._bearer_token())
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
            parsed = urlparse(self.path)
            path = parsed.path
            if draft_only and path not in draft_post_paths:
                self._send_json(404, {"error": "Not found."})
                return
            if not self._check_rate_limit(app.quay_limiter if path == "/api/world/presence" else None):
                return
            if not draft_only and self._cookie_session() and self.headers.get("Origin") != app.social.origin:
                self._send_json(403, {"error": "This request must come from the Wingmate website."})
                return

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
                    if draft_only:
                        if len(clean_uris) > 4 or not all(is_chatgpt_callback(uri) for uri in clean_uris):
                            raise ValueError("Register a ChatGPT callback URL for the draft connector.")
                        if reg_body.get("token_endpoint_auth_method", "none") != "none":
                            raise ValueError("The draft connector uses public OAuth clients with PKCE.")
                        client_name = "ChatGPT"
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
                if draft_only and self.headers.get("Origin") != self._public_origin():
                    self._send_json(403, {"error": "Submit authorization from the Wingmate draft sign-in page."})
                    return
                try:
                    form = self._read_form_or_json()
                    client_id = str(form.get("client_id", "")).strip()
                    redirect_uri = str(form.get("redirect_uri", "")).strip()
                    state_param = str(form.get("state", ""))
                    code_challenge = str(form.get("code_challenge", "")).strip()
                    code_challenge_method = str(form.get("code_challenge_method", "S256")).strip()
                    scope = str(form.get("scope", oauth_scope)).strip() or oauth_scope
                    resource = str(form.get("resource", f"{self._public_origin()}/mcp")).strip()
                    decision = str(form.get("decision", "deny")).strip()

                    self._check_draft_authorization(scope, resource, code_challenge, code_challenge_method)
                    client = resolve_client_and_redirect(app.db, client_id, redirect_uri, draft_only=draft_only)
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
                    if draft_only:
                        if decision != "approve":
                            raise PermissionError("Use your Wingmate email and password to approve a private draft.")
                        user = app.db.authenticate_user(
                            email=str(form.get("email", "")),
                            password=str(form.get("password", "")),
                        )
                        if user["is_demo"]:
                            raise PermissionError("Use a registered Wingmate account for private drafts.")
                    elif decision == "approve_signed_in":
                        if self._bearer_token() or not self._cookie("wingmate_session"):
                            raise PermissionError("Sign in to Wingmate first.")
                        signed_in = self._web_session()
                        user = app.db.get_user_by_id(signed_in["user_id"]) if signed_in else None
                        if not user:
                            raise PermissionError("Sign in to Wingmate first.")
                    elif decision == "demo_approve":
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
                            signed_in_name="" if draft_only else self._signed_in_cookie_name(),
                            draft_only=draft_only,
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
                    resource = str(form.get("resource", "")).strip()
                    if draft_only and (
                        not client_id or not is_chatgpt_callback(redirect_uri)
                        or resource != f"{self._public_origin()}/mcp"
                        or not re.fullmatch(r"[A-Za-z0-9_.~-]{43,128}", code_verifier)
                    ):
                        self._send_json(400, {"error": "invalid_request"}, extra_headers=cors)
                        return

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

                    if draft_only:
                        user = app.db.get_user_by_id(record["user_id"])
                        if record["scope"] != DRAFT_SCOPE or record["resource"] != resource or not user or user["is_demo"]:
                            self._send_json(400, {"error": "invalid_grant"}, extra_headers=cors)
                            return
                        token = app.db.issue_draft_connector_token(user["user_id"], resource, DRAFT_TOKEN_SECONDS)
                        self._send_json(
                            200,
                            {"access_token": token, "token_type": "Bearer", "expires_in": DRAFT_TOKEN_SECONDS, "scope": DRAFT_SCOPE},
                            extra_headers=cors,
                        )
                        return
                    if record["scope"] == DRAFT_SCOPE:
                        self._send_json(400, {"error": "invalid_grant"}, extra_headers=cors)
                        return

                    client = app.db.get_oauth_client(record["client_id"])
                    client_name = (client or {}).get("client_name") or record["client_id"]
                    provider = infer_provider_name(client_name, record["redirect_uri"])
                    sess = app.db.create_session(
                        user_id=record["user_id"],
                        provider=provider,
                        client_name=f"{client_name} (OAuth)",
                        auth_method="oauth",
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

            if draft_only and path == "/oauth/revoke":
                try:
                    form = self._read_form_or_json()
                except ValueError:
                    self._send_json(400, {"error": "invalid_request"})
                    return
                app.db.revoke_draft_connector_token(str(form.get("token", "")), f"{self._public_origin()}/mcp")
                self._send_json(200, {})
                return

            if draft_only and path == "/mcp" and not self._draft_bearer_user():
                self._send_mcp_unauthorized()
                return

            try:
                body = self._read_json_body()
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
                return

            if path == "/mcp":
                token = self._bearer_token()
                if not draft_only:
                    sess = app.db.get_session_by_token(token)
                    if not sess:
                        self._send_mcp_unauthorized()
                        return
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

            if path.startswith("/api/world/"):
                visit_auth = self._web_session()
                if not visit_auth:
                    self._send_json(401, {"error": "Sign in to join the shared visit."})
                    return
                user_id = visit_auth["user_id"]
            else:
                user_id = self._active_user_id()

            try:
                if path == "/api/auth/social/complete":
                    if not app.social.origin or self.headers.get("Origin") != app.social.origin:
                        raise PermissionError("Complete sign-in from the Wingmate website.")
                    name = str(body.get("display_name", "")).strip()
                    if not name or body.get("age_confirmed") is not True:
                        raise ValueError("Choose a display name and confirm you’re 18 or older.")
                    identity = app.social.pending_account(self._cookie("wingmate_pending"), consume=True)
                    if not identity:
                        raise PermissionError("Your sign-in has expired. Please start again.")
                    user = app.db.register_social_user(identity, name, True)
                    session_cookie = self._issue_social_session(user)
                    self._send_json(200, {"user": user}, extra_headers=[
                        ("Set-Cookie", self._make_cookie("wingmate_pending", "", 0, "/api")),
                        ("Set-Cookie", session_cookie),
                    ])
                    return

                if path == "/api/auth/social/link":
                    current = self._web_session()
                    user = app.db.get_user_by_id(current["user_id"]) if current else None
                    if not user or user["is_demo"]:
                        raise PermissionError("Sign in to your Wingmate account before linking.")
                    authorization_url, browser_key = app.social.begin(
                        str(body.get("provider", "")), link_user_id=user["user_id"],
                    )
                    self._send_json(
                        200, {"url": authorization_url}, extra_headers={
                            "Set-Cookie": self._make_cookie(
                                "wingmate_oidc", browser_key, app.social.attempt_lifetime, "/api/auth/social"
                            )
                        },
                    )
                    return

                if path == "/api/mcp/token":
                    provider = str(body.get("provider", "claude")).strip().lower()
                    if provider not in ("chatgpt", "gemini", "claude", "other"):
                        provider = "other"
                    client_name = str(body.get("client_name", f"{provider.title()} MCP Client")).strip()[:60]
                    session = app.db.create_session(
                        user_id=user_id,
                        provider=provider,
                        client_name=client_name or "External MCP Client",
                        auth_method="manual_token",
                    )
                    self._send_json(
                        200,
                        {
                            "session": session,
                            "mcp_stdio_path": str((BASE_DIR / "mcp_stdio.py").resolve()).replace("\\", "/"),
                        },
                    )
                    return

                if path == "/api/ai/verify-connection":
                    auth_sess = self._authenticated_session()
                    if not auth_sess:
                        self._send_json(
                            401,
                            {
                                "connected": False,
                                "verified": False,
                                "error": "Please sign in to Wingmate before verifying a connection.",
                            },
                        )
                        return
                    provider = str(body.get("provider", "")).strip().lower()
                    prov_meta = next(
                        (p for p in ASSISTANT_PROVIDERS if p["id"] == provider), None
                    )
                    if not prov_meta or not prov_meta.get("direct_connect_supported"):
                        self._send_json(
                            400,
                            {
                                "connected": False,
                                "verified": False,
                                "error": "Direct connection is not available for this AI provider.",
                            },
                        )
                        return

                    env = self._connection_environment()
                    conn_sess = app.db.get_latest_provider_session(
                        auth_sess["user_id"], provider, auth_method="oauth"
                    )
                    if not conn_sess:
                        if not env["direct_connect_ready"]:
                            self._send_json(
                                200,
                                {
                                    "connected": False,
                                    "verified": False,
                                    "reason": "localhost" if env["is_localhost"] else "not_ready",
                                    "message": env["unavailable_reason"],
                                },
                            )
                            return
                        self._send_json(
                            200,
                            {
                                "connected": False,
                                "verified": False,
                                "reason": "not_signed_in",
                                "message": (
                                    f"We haven’t seen a sign-in from {prov_meta['name']} yet. "
                                    f"Add the setup link in {prov_meta['name']}, sign in to Wingmate when prompted, "
                                    "then click Verify connection again."
                                ),
                            },
                        )
                        return

                    # Run a live, read-only connection check with the OAuth token
                    init_res = app.mcp.handle_jsonrpc(
                        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
                        auth_token=conn_sess["token"],
                    )
                    tools_res = app.mcp.handle_jsonrpc(
                        {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
                        auth_token=conn_sess["token"],
                    )
                    perm_res = app.mcp.handle_jsonrpc(
                        {
                            "jsonrpc": "2.0",
                            "id": 3,
                            "method": "tools/call",
                            "params": {"name": "get_sharing_permissions", "arguments": {}},
                        },
                        auth_token=conn_sess["token"],
                    )
                    perm_uid = (
                        ((perm_res or {}).get("result") or {})
                        .get("structuredContent", {})
                        .get("user_id")
                    )
                    check_ok = (
                        bool(init_res and "result" in init_res)
                        and bool(tools_res and "result" in tools_res)
                        and bool(perm_res and "result" in perm_res)
                        and perm_uid == auth_sess["user_id"]
                    )
                    if not check_ok:
                        self._send_json(
                            200,
                            {
                                "connected": False,
                                "verified": False,
                                "reason": "check_failed",
                                "message": (
                                    f"The connection check for {prov_meta['name']} didn’t succeed. "
                                    "Try revoking access and signing in again, or bring your profile instead."
                                ),
                            },
                        )
                        return

                    verified_at = app.db.mark_session_verified(conn_sess["token"])
                    self._send_json(
                        200,
                        {
                            "connected": True,
                            "verified": True,
                            "provider": provider,
                            "client_name": conn_sess["client_name"],
                            "verified_at": verified_at,
                            "token_id": app.db._token_id(conn_sess["token"]),
                            "token_preview": app.db._mask_token(conn_sess["token"]),
                            "message": f"{prov_meta['name']} is connected and verified.",
                        },
                    )
                    return

                if path == "/api/mcp/revoke-token":
                    token_id = str(body.get("token_id", "")).strip()
                    prefix = str(body.get("token_prefix", "")).strip()
                    provider = str(body.get("provider", "")).strip().lower()
                    if token_id:
                        revoked = app.db.revoke_mcp_token_by_id(user_id, token_id)
                    elif prefix:
                        revoked = app.db.revoke_mcp_token_by_prefix(user_id, prefix)
                    elif provider:
                        revoked = app.db.revoke_provider_sessions(user_id, provider) > 0
                    else:
                        revoked = False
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
                        auth_method="web_auth",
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
                        auth_method="web_auth",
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
                        auth_method="web_demo",
                    )
                    self._send_json(
                        200,
                        {"token": session["token"], "user": user},
                    )
                    return

                if path == "/api/auth/logout":
                    token = self._bearer_token()
                    app.db.delete_session(token)
                    app.db.delete_session(self._cookie("wingmate_session"))
                    self._send_json(
                        200, {"logged_out": True},
                        extra_headers={"Set-Cookie": self._make_cookie("wingmate_session", "", 0)},
                    )
                    return

                if path == "/api/profile/chat":
                    session = self._web_session()
                    if not session:
                        self._send_json(401, {"error": "Sign in to chat with your Wingmate."})
                        return
                    if not app.settings.ai_status()["ai_configured"]:
                        self._send_json(503, {"error": "Live chat is unavailable here. You can use the guided questions."})
                        return
                    if not app.profile_chat_limiter.allow(session["user_id"]):
                        self._send_json(429, {"error": "Please pause briefly before sending another message."})
                        return
                    try:
                        draft = app.orchestrator.chat_about_profile(body.get("messages"))
                    except RuntimeError:
                        self._send_json(503, {"error": "Live chat couldn’t reply. Your answer is still here. Try again or use the guided questions."})
                        return
                    self._send_json(200, draft)
                    return

                if path == "/api/profile/parse":
                    raw_text = str(body.get("raw_text", ""))
                    age_confirmed = bool(body.get("age_eligibility_confirmed", True))
                    existing = app.db.get_profile(user_id, include_revoked=True)
                    draft, parse_source = app.orchestrator.parse_ai_reply_to_profile(
                        raw_text, existing=existing, age_confirmed=age_confirmed
                    )
                    # Keep every parsed field unapproved & unshared until the user edits and explicitly approves it
                    draft_prov: dict[str, str] = {}
                    draft_field_perms: dict[str, bool] = {}
                    for field in SHAREABLE_FIELDS:
                        has_val = bool(draft.get(field))
                        draft_prov[field] = "tentative" if has_val else "unknown"
                        draft_field_perms[field] = False
                    draft["information_provenance"] = draft_prov
                    draft["sharing_permissions"] = {
                        "allow_matchmaking": True,
                        "allow_agent_conversations": True,
                        "allow_virtual_world": True,
                        "fields": draft_field_perms,
                    }
                    normalized, warnings = validate_and_normalize_profile(
                        draft, user_id=user_id, existing=existing
                    )
                    self._send_json(
                        200,
                        {
                            "profile": normalized,
                            "approved_preview": extract_approved_profile(normalized),
                            "warnings": warnings,
                            "parse_source": parse_source,
                            "saved": False,
                        },
                    )
                    return

                if path == "/api/profile/import":
                    draft_id = body.get("draft_id", "")
                    if not isinstance(draft_id, str):
                        raise ValueError("Invalid draft ID.")
                    if draft_id and not self._web_session():
                        self._send_json(401, {"error": "Sign in to approve your draft."})
                        return
                    raw_profile = body.get("profile")
                    if isinstance(raw_profile, str):
                        raw_profile = json.loads(raw_profile)
                    existing = app.db.get_profile(user_id, include_revoked=True)
                    normalized, warnings = validate_and_normalize_profile(
                        raw_profile, user_id=user_id, existing=existing
                    )
                    saved = app.db.save_profile(normalized, draft_id=draft_id)
                    self._send_json(
                        200,
                        {
                            "profile": saved,
                            "approved_preview": extract_approved_profile(saved),
                            "warnings": warnings,
                        },
                    )
                    return

                if path == "/api/profile/draft/discard":
                    web_session = self._web_session()
                    if not web_session:
                        self._send_json(401, {"error": "Sign in to discard your draft."})
                        return
                    draft_id = str(body.get("draft_id", ""))
                    if not app.db.discard_profile_draft(web_session["user_id"], draft_id):
                        self._send_json(409, {"error": "This draft has changed. Check for the latest draft."})
                        return
                    self._send_json(200, {"discarded": True})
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
                        if updated.get("mutual_approved") and self._web_session()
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

                if path == "/api/world/presence":
                    actor = user_id
                    session_id = str(body.get("session_id", ""))
                    world = app.db.get_world_session(session_id)
                    if (
                        not world
                        or world["status"] != "active"
                        or actor not in (world["user_a_id"], world["user_b_id"])
                    ):
                        raise PermissionError("This visit is unavailable.")
                    if world["location"] != "quay":
                        self._send_json(409, {"error": "This visit has moved away from the quay."})
                        return
                    x, z = body.get("x"), body.get("z")
                    if (
                        type(x) not in (int, float)
                        or type(z) not in (int, float)
                        or not (-19 <= x <= 19 and -4.6 <= z <= 4.6)
                        or not (math.isfinite(x) and math.isfinite(z))
                    ):
                        raise ValueError("Position is outside the quay.")
                    heading, side = body.get("heading", 0), body.get("side", 0)
                    if (
                        type(heading) not in (int, float)
                        or not -math.pi <= heading <= math.pi
                        or type(side) is not int
                        or side not in (-1, 0, 1)
                    ):
                        raise ValueError("Invalid walking direction.")
                    partner = world["user_b_id"] if actor == world["user_a_id"] else world["user_a_id"]
                    self._send_json(
                        200, app.update_quay_position(session_id, actor, partner, x, z, heading, side)
                    )
                    return

                if path == "/api/world/invite":
                    session_id = str(body.get("session_id", "")).strip()
                    action = str(body.get("action", "")).strip()
                    location_id = str(body.get("location_id", "")).strip()
                    actor = str(body.get("actor_user_id", user_id)).strip() or user_id
                    saved = app.db.update_shared_visit(
                        session_id, user_id,
                        lambda session: handle_game_invite(session, actor, action, location_id),
                    )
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
                    if game_id == "workshop" and actor != user_id:
                        raise PermissionError("Each builder must contribute from their own account.")
                    if game_id == "typing" and actor != user_id:
                        raise PermissionError("Each racer must play from their own account.")
                    if game_id == "kayak" and actor != user_id:
                        raise PermissionError("Each paddler must play from their own account.")
                    saved = app.db.update_shared_visit(
                        session_id, user_id,
                        lambda session: handle_minigame_action(session, actor, game_id, action, body),
                    )
                    self._send_json(
                        200,
                        {
                            "world_session": app.db.redact_world_for_viewer(
                                saved, user_id, app.settings.demo_adventure_threshold
                            ),
                            "server_time": time.time(),
                        },
                    )
                    return

                if path == "/api/world/wingmate":
                    session_id = str(body.get("session_id", "")).strip()
                    saved = app.db.update_shared_visit(
                        session_id, user_id,
                        lambda session: handle_date_wingmate(session, user_id, body, time.time()),
                    )
                    self._send_json(200, {"date_wingmate": date_wingmate_view(saved, user_id, time.time())})
                    return

                if path == "/api/world/navigate":
                    session_id = str(body.get("session_id", "")).strip()
                    location = str(body.get("location", "quay")).strip()
                    saved = app.db.update_shared_visit(
                        session_id, user_id,
                        lambda session: {**session, "location": location, "current_game": location},
                    )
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
                    saved = app.db.update_shared_visit(
                        session_id, user_id,
                        lambda session: handle_bowling_action(session, actor, action, body),
                    )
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
                    saved = app.db.update_shared_visit(
                        session_id, user_id,
                        lambda session: handle_cinema_action(
                            session, actor, action, body, app.orchestrator,
                        ),
                    )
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
                    if body.get("actor_user_id", user_id) != user_id:
                        raise PermissionError("Each person sends their own reply.")
                    saved = app.db.update_shared_visit(
                        session_id, user_id,
                        lambda session: handle_heart_to_heart_action(
                            session, user_id, action, body, app.settings.demo_adventure_threshold
                        ),
                    )
                    self._send_json(
                        200,
                        {
                            "world_session": app.db.redact_world_for_viewer(
                                saved, user_id, app.settings.demo_adventure_threshold
                            )
                        },
                    )
                    return

                if path == "/api/world/call":
                    session_id = str(body.get("session_id", "")).strip()
                    action = str(body.get("action", "")).strip()
                    actor = str(body.get("actor_user_id", user_id)).strip() or user_id
                    session = app.db.get_world_session(session_id)
                    if not session or user_id not in (
                        session["user_a_id"],
                        session["user_b_id"],
                    ):
                        raise PermissionError("Session not accessible.")
                    existing_call = session.get("extra_state", {}).get("hooman_call")
                    callee_id = (
                        existing_call["callee_id"]
                        if existing_call
                        else (
                            session["user_b_id"]
                            if actor == session["user_a_id"]
                            else session["user_a_id"]
                        )
                    )
                    caller_id = (
                        existing_call["caller_id"] if existing_call else actor
                    )
                    callee_prof = app.db.get_profile(callee_id)
                    caller_prof = app.db.get_profile(caller_id)
                    caller_name = (caller_prof or {}).get("display_name", caller_id)
                    updated = handle_hooman_call(
                        session,
                        actor,
                        action,
                        body,
                        callee_profile=callee_prof,
                        caller_name=caller_name,
                        orchestrator=app.orchestrator,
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
                    if body.get("actor_user_id", user_id) != user_id:
                        raise PermissionError("Each person makes their own choice.")
                    note = str(body.get("contact_note", ""))
                    msg = str(body.get("message_text", ""))
                    saved = app.db.update_shared_visit(
                        session_id, user_id,
                        lambda session: handle_connection_consent(
                            session, user_id, choice, contact_note=note, message_text=msg
                        ),
                    )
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
        f"(AI provider: {app.settings.active_ai_provider})"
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
