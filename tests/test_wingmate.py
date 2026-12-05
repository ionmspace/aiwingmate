"""End-to-end unit and integration tests for Wingmate MVP."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse

from server import WingmateApp, make_handler
from wingmate.config import Settings
from wingmate.db import WingmateDB
from wingmate.game_engine import (
    handle_bowling_action,
    handle_cinema_action,
    handle_connection_consent,
    handle_heart_to_heart_action,
)
from wingmate.gemini_orchestrator import GeminiOrchestrator
from wingmate.mcp_gateway import MCP_TOOL_DEFINITIONS, MCPGateway
from wingmate.mini_games import (
    handle_game_invite,
    handle_hooman_call,
    handle_minigame_action,
)
from wingmate.schemas import extract_approved_profile, validate_and_normalize_profile
from wingmate.seed_data import LANTERN_QUAY_LOCATIONS


def _make_settings(tmp_dir: str) -> Settings:
    return Settings(
        host="127.0.0.1",
        port=0,
        db_path=Path(tmp_dir) / "test.db",
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        max_agent_turns=6,
        adventure_threshold=5,
        demo_adventure_threshold=2,
        rate_limit_per_minute=500,
    )


class WingmateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.settings = _make_settings(self.tmp.name)
        self.db = WingmateDB(self.settings.db_path)
        self.orch = GeminiOrchestrator(self.settings)
        self.mcp = MCPGateway(self.db, self.orch, self.settings)

    def tearDown(self) -> None:
        self.db.close()
        self.tmp.cleanup()

    def test_profile_privacy_and_unapproved_isolation(self) -> None:
        raw = {
            "display_name": "Alex",
            "age_eligibility_confirmed": True,
            "interests": ["Astronomy", "Call me at 555-123-4567", "alex@example.com"],
            "hobbies": ["Sketching"],
            "conversation_history": ["secret log"],
            "information_provenance": {
                "display_name": "approved",
                "interests": "approved",
                "hobbies": "tentative",
            },
            "sharing_permissions": {
                "allow_matchmaking": True,
                "fields": {"display_name": True, "interests": True, "hobbies": False},
            },
        }
        profile, warnings = validate_and_normalize_profile(raw, user_id="user_test")
        self.assertTrue(warnings)
        approved = extract_approved_profile(profile)
        self.assertIn("interests", approved)
        self.assertNotIn("hobbies", approved)
        self.assertNotIn("conversation_history", approved)
        joined = " ".join(approved["interests"])
        self.assertNotIn("555-123-4567", joined)
        self.assertNotIn("alex@example.com", joined)

    def test_mcp_auth_and_mutual_approval_gate(self) -> None:
        list_resp = self.mcp.handle_jsonrpc({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        self.assertEqual(len(list_resp["result"]["tools"]), len(MCP_TOOL_DEFINITIONS))
        self.assertEqual(len(MCP_TOOL_DEFINITIONS), 13)

        unauth = self.mcp.handle_jsonrpc(
            {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "find_candidates", "arguments": {}}}
        )
        self.assertIn("error", unauth)

        reg_a = self.mcp.handle_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {"name": "register_wingmate", "arguments": {"user_id": "user_a", "provider": "claude"}},
            }
        )
        token_a = reg_a["result"]["structuredContent"]["session"]["token"]

        reg_b = self.mcp.handle_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "register_wingmate", "arguments": {"user_id": "user_b", "provider": "chatgpt"}},
            }
        )
        token_b = reg_b["result"]["structuredContent"]["session"]["token"]

        conv_resp = self.mcp.handle_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {"name": "start_agent_conversation", "arguments": {"candidate_user_id": "user_b"}},
            },
            auth_token=token_a,
        )
        intro = conv_resp["result"]["structuredContent"]["introduction"]
        self.assertFalse(intro["mutual_approved"])
        self.assertNotIn("compatibility_percentage", json.dumps(intro))

        # Approve only A -> joining virtual world must fail
        self.mcp.handle_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {"name": "approve_introduction", "arguments": {"intro_id": intro["intro_id"]}},
            },
            auth_token=token_a,
        )
        denied = self.mcp.handle_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": {"name": "join_virtual_world", "arguments": {"intro_id": intro["intro_id"]}},
            },
            auth_token=token_a,
        )
        self.assertIn("error", denied)

        # Approve B -> joining succeeds
        self.mcp.handle_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": {"name": "approve_introduction", "arguments": {"intro_id": intro["intro_id"]}},
            },
            auth_token=token_b,
        )
        joined = self.mcp.handle_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {"name": "join_virtual_world", "arguments": {"intro_id": intro["intro_id"]}},
            },
            auth_token=token_a,
        )
        self.assertIn("world_session", joined["result"]["structuredContent"])

    def test_bowling_roles_cinema_redaction_and_double_consent(self) -> None:
        a = self.db.get_profile("user_a")
        b = self.db.get_profile("user_b")
        assert a and b
        conv = self.orch.run_agent_conversation(a, b)
        intro = self.db.create_introduction(
            conv_id="c1",
            user_a_id="user_a",
            user_b_id="user_b",
            recommendation=conv["recommendation"],
            mode=conv["mode"],
        )
        self.db.set_introduction_approval(intro["intro_id"], "user_a", "approved")
        approved_intro = self.db.set_introduction_approval(intro["intro_id"], "user_b", "approved")
        world = self.db.get_or_create_world_session(approved_intro)

        # Navigator (user_b) cannot throw
        with self.assertRaises(PermissionError):
            handle_bowling_action(world, "user_b", "throw", {})

        # Thrower (user_a) throws, then cannot steer
        handle_bowling_action(world, "user_a", "throw", {"aim": 0.0, "power": 0.85})
        with self.assertRaises(PermissionError):
            handle_bowling_action(world, "user_a", "steer", {"direction": "left"})

        # Navigator steers & resolves
        handle_bowling_action(world, "user_b", "steer", {"direction": "left"})
        handle_bowling_action(world, "user_b", "resolve_roll", {})
        self.assertEqual(world["bowling_state"]["phase"], "round_over")

        # Heart-to-Heart gated until threshold (2) reached
        with self.assertRaises(PermissionError):
            handle_heart_to_heart_action(world, "user_a", "respond", {"text": "Hi"}, threshold=2)

        # Cinema secret pick redaction
        handle_cinema_action(world, "user_a", "lock_pick", {"movie_id": "midnight-in-seoul"}, self.orch)
        redacted_for_b = self.db.redact_world_for_viewer(world, "user_b", threshold=2)
        self.assertIsNone(redacted_for_b["cinema_state"]["picks"]["user_a"]["movie_id"])
        self.assertTrue(redacted_for_b["cinema_state"]["picks"]["user_a"]["locked"])

        # Complete second cinema round to reach threshold=2
        handle_cinema_action(world, "user_b", "lock_pick", {"movie_id": "beyond-the-stars"}, self.orch)
        self.assertTrue(world["cinema_state"]["revealed"])
        handle_cinema_action(world, "user_a", "next_round", {}, self.orch)
        handle_cinema_action(world, "user_a", "lock_pick", {"movie_id": "beyond-the-stars"}, self.orch)
        handle_cinema_action(world, "user_b", "lock_pick", {"movie_id": "beyond-the-stars"}, self.orch)

        # Heart-to-Heart now unlocked
        handle_heart_to_heart_action(
            world,
            "user_a",
            "respond",
            {"text": "Yes, I've really enjoyed our time together."},
            threshold=2,
        )
        self.assertEqual(len(world["heart_to_heart"]["messages"]), 1)

        # Positive Heart-to-Heart does NOT unlock contact exchange; double consent required
        handle_connection_consent(world, "user_a", "request_contact_exchange", contact_note="maya@example.com")
        redacted_contact = self.db.redact_world_for_viewer(world, "user_b", threshold=2)
        self.assertFalse(redacted_contact["connection_consent"]["contact_exchange_unlocked"])
        self.assertNotIn("user_a", redacted_contact["connection_consent"]["contact_cards"])

        handle_connection_consent(world, "user_b", "request_contact_exchange", contact_note="liam@example.com")
        unlocked = self.db.redact_world_for_viewer(world, "user_b", threshold=2)
        self.assertTrue(unlocked["connection_consent"]["contact_exchange_unlocked"])
        self.assertEqual(unlocked["connection_consent"]["contact_cards"]["user_a"], "maya@example.com")

    def _invoke_raw(
        self,
        handler_cls,
        method: str,
        path: str,
        raw_body: bytes = b"",
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], dict | str]:
        req_lines = [
            f"{method} {path} HTTP/1.1",
            "Host: wingmate.example.run.app",
            "X-Forwarded-Proto: https",
            f"Content-Length: {len(raw_body)}",
        ]
        for k, v in (headers or {}).items():
            req_lines.append(f"{k}: {v}")
        req_lines.append("")
        raw_req = "\r\n".join(req_lines).encode("ascii") + b"\r\n" + raw_body

        class _FakeSocket:
            def __init__(self, data: bytes) -> None:
                self._in = io.BytesIO(data)
                self._out = io.BytesIO()

            def makefile(self, mode: str, *_args, **_kwargs):
                return self._in if "r" in mode else self._out

            def sendall(self, data: bytes) -> None:
                self._out.write(data)

            def close(self) -> None:
                pass

        sock = _FakeSocket(raw_req)
        handler_cls(sock, ("127.0.0.1", 12345), None)
        raw_resp = sock._out.getvalue().decode("utf-8", errors="replace")
        head, _, resp_body = raw_resp.partition("\r\n\r\n")
        head_lines = head.splitlines()
        status_code = int(head_lines[0].split()[1])
        resp_headers: dict[str, str] = {}
        for line in head_lines[1:]:
            if ":" in line:
                hk, hv = line.split(":", 1)
                resp_headers[hk.strip().lower()] = hv.strip()
        try:
            return status_code, resp_headers, json.loads(resp_body)
        except json.JSONDecodeError:
            return status_code, resp_headers, resp_body

    def _invoke_handler(
        self,
        handler_cls,
        method: str,
        path: str,
        body: dict | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict | str]:
        raw_body = json.dumps(body).encode("utf-8") if body is not None else b""
        hdrs = dict(headers or {})
        if body is not None and "Content-Type" not in hdrs:
            hdrs["Content-Type"] = "application/json"
        status, _, parsed = self._invoke_raw(handler_cls, method, path, raw_body, hdrs)
        return status, parsed

    def test_http_handler_routes_and_static(self) -> None:
        app = WingmateApp(self.settings)
        handler_cls = make_handler(app)
        try:
            status, health = self._invoke_handler(handler_cls, "GET", "/api/health")
            self.assertEqual(status, 200)
            self.assertEqual(health["status"], "ok")

            status, boot = self._invoke_handler(handler_cls, "GET", "/api/bootstrap")
            self.assertEqual(status, 200)
            self.assertEqual(len(boot["locations"]), 10)
            self.assertIsInstance(boot["world_sessions"], list)

            status, html = self._invoke_handler(handler_cls, "GET", "/")
            self.assertEqual(status, 200)
            self.assertIn("Wingmate", html)

            # Unauthenticated /mcp must return 401 + WWW-Authenticate for OAuth discovery
            status, hdrs, _ = self._invoke_raw(
                handler_cls,
                "POST",
                "/mcp",
                json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).encode("utf-8"),
                {"Content-Type": "application/json"},
            )
            self.assertEqual(status, 401)
            self.assertIn("resource_metadata=", hdrs.get("www-authenticate", ""))

            # Mint and test authenticated MCP token via REST
            status, minted = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/mcp/token",
                {"provider": "claude", "client_name": "Claude Desktop"},
            )
            self.assertEqual(status, 200)
            tok = minted["session"]["token"]
            auth_h = {"Authorization": f"Bearer {tok}"}

            status, mcp_res = self._invoke_handler(
                handler_cls,
                "POST",
                "/mcp",
                {"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                headers=auth_h,
            )
            self.assertEqual(status, 200)
            self.assertEqual(len(mcp_res["result"]["tools"]), 13)

            # MCP notification returns 202 Accepted, ping returns 200 OK
            status, _ = self._invoke_handler(
                handler_cls,
                "POST",
                "/mcp",
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                headers=auth_h,
            )
            self.assertEqual(status, 202)
            status, ping_res = self._invoke_handler(
                handler_cls,
                "POST",
                "/mcp",
                {"jsonrpc": "2.0", "id": 99, "method": "ping"},
                headers=auth_h,
            )
            self.assertEqual(status, 200)
            self.assertEqual(ping_res["result"], {})

            status, cands_res = self._invoke_handler(
                handler_cls,
                "POST",
                "/mcp",
                {"jsonrpc": "2.0", "id": 100, "method": "tools/call", "params": {"name": "find_candidates", "arguments": {}}},
                headers=auth_h,
            )
            self.assertEqual(status, 200)
            self.assertIn("candidates", cands_res["result"]["structuredContent"])

            status, rev_res = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/mcp/revoke-token",
                {"token_prefix": tok[:12]},
            )
            self.assertEqual(status, 200)
            self.assertTrue(rev_res["revoked"])

            status, denied_after = self._invoke_handler(
                handler_cls,
                "POST",
                "/mcp",
                {"jsonrpc": "2.0", "id": 101, "method": "tools/call", "params": {"name": "find_candidates", "arguments": {}}},
                headers=auth_h,
            )
            self.assertEqual(status, 401)
            self.assertIn("error", denied_after)

            # Turn-by-turn AI-to-AI stepping + user nudge + synthesize finish
            status, step1 = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/matchmaking/step",
                {"candidate_user_id": "user_b", "max_turns": 4, "user_nudge": "Ask about weekend hikes"},
            )
            self.assertEqual(status, 200)
            self.assertFalse(step1["completed"])
            conv_id = step1["conversation"]["conv_id"]
            self.assertEqual(len(step1["conversation"]["messages"]), 1)
            self.assertTrue(step1["conversation"]["messages"][0]["nudge_applied"])

            status, step2 = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/matchmaking/step",
                {"candidate_user_id": "user_b", "conv_id": conv_id, "max_turns": 4},
            )
            self.assertEqual(status, 200)
            self.assertEqual(len(step2["conversation"]["messages"]), 2)

            status, fin = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/matchmaking/finish",
                {"conv_id": conv_id},
            )
            self.assertEqual(status, 200)
            self.assertTrue(fin["completed"])
            self.assertIsNotNone(fin["introduction"])

            # Non-technical plain text / bullet reply parsing
            status, parsed_res = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/profile/parse",
                {
                    "raw_text": "Here is your profile!\nName: Maya\nInterests: Astronomy, Korean dramas\nValues: Empathy\n",
                    "age_eligibility_confirmed": True,
                },
            )
            self.assertEqual(status, 200)
            self.assertIn("Astronomy", parsed_res["profile"]["interests"])
            self.assertEqual(parsed_res["profile"]["display_name"], "Maya")
        finally:
            app.db.close()

    def test_auth_register_login_logout_and_sqlite_persistence(self) -> None:
        app = WingmateApp(self.settings)
        handler_cls = make_handler(app)
        try:
            # Unauthenticated bootstrap
            status, boot = self._invoke_handler(handler_cls, "GET", "/api/bootstrap")
            self.assertEqual(status, 200)
            self.assertFalse(boot["authenticated"])
            self.assertGreaterEqual(boot["db_stats"]["counts"]["users"], 2)

            # Register a brand-new user
            status, reg = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/auth/register",
                {
                    "display_name": "Chloe",
                    "email": "chloe@example.com",
                    "password": "secretpassword",
                    "age_confirmed": True,
                    "avatar_emoji": "🦋",
                },
            )
            self.assertEqual(status, 200)
            token = reg["token"]
            self.assertEqual(reg["user"]["email"], "chloe@example.com")

            # Authenticated bootstrap with Bearer token
            status, auth_boot = self._invoke_handler(
                handler_cls,
                "GET",
                "/api/bootstrap",
                headers={"Authorization": f"Bearer {token}"},
            )
            self.assertEqual(status, 200)
            self.assertTrue(auth_boot["authenticated"])
            self.assertEqual(auth_boot["auth_user"]["email"], "chloe@example.com")
            self.assertEqual(auth_boot["profile"]["display_name"], "Chloe")

            # Duplicate email rejected
            status, dup = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/auth/register",
                {
                    "display_name": "Chloe 2",
                    "email": "chloe@example.com",
                    "password": "secretpassword",
                    "age_confirmed": True,
                },
            )
            self.assertEqual(status, 400)
            self.assertIn("already exists", dup["error"])

            # Wrong password rejected
            status, bad = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/auth/login",
                {"email": "chloe@example.com", "password": "wrongpassword"},
            )
            self.assertEqual(status, 403)

            # Valid login succeeds & logout invalidates token
            status, login_res = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/auth/login",
                {"email": "chloe@example.com", "password": "secretpassword"},
            )
            self.assertEqual(status, 200)
            login_token = login_res["token"]

            status, out_res = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/auth/logout",
                {},
                headers={"Authorization": f"Bearer {login_token}"},
            )
            self.assertEqual(status, 200)
            self.assertTrue(out_res["logged_out"])

            status, me_after = self._invoke_handler(
                handler_cls,
                "GET",
                "/api/auth/me",
                headers={"Authorization": f"Bearer {login_token}"},
            )
            self.assertFalse(me_after["authenticated"])
        finally:
            app.db.close()

        # Reopen SQLite DB from disk and confirm Chloe persists
        reopened = WingmateDB(self.settings.db_path)
        try:
            authed = reopened.authenticate_user("chloe@example.com", "secretpassword")
            self.assertEqual(authed["display_name"], "Chloe")
        finally:
            reopened.close()

    def test_all_10_locations_game_invites_and_minigames(self) -> None:
        self.assertEqual(len(LANTERN_QUAY_LOCATIONS), 10)
        self.assertTrue(all(loc["playable"] for loc in LANTERN_QUAY_LOCATIONS))

        a = self.db.get_profile("user_a")
        b = self.db.get_profile("user_b")
        assert a and b
        conv = self.orch.run_agent_conversation(a, b)
        intro = self.db.create_introduction(
            conv_id="c_inv",
            user_a_id="user_a",
            user_b_id="user_b",
            recommendation=conv["recommendation"],
            mode=conv["mode"],
        )
        self.db.set_introduction_approval(intro["intro_id"], "user_a", "approved")
        approved_intro = self.db.set_introduction_approval(intro["intro_id"], "user_b", "approved")
        world = self.db.get_or_create_world_session(approved_intro)

        # Person A invites Person B to Little Cafe
        handle_game_invite(world, "user_a", "send", "cafe")
        self.assertEqual(world["extra_state"]["pending_invite"]["location_id"], "cafe")
        self.assertEqual(world["extra_state"]["pending_invite"]["invited_to"], "user_b")

        # Person A cannot accept their own invite
        with self.assertRaises(PermissionError):
            handle_game_invite(world, "user_a", "accept")

        # Person B accepts -> shared session enters Little Cafe
        handle_game_invite(world, "user_b", "accept")
        self.assertEqual(world["location"], "cafe")
        self.assertIsNone(world["extra_state"]["pending_invite"])

        # Asymmetric roles in Little Cafe: user_b (Balancer) cannot step_forward
        with self.assertRaises(PermissionError):
            handle_minigame_action(world, "user_b", "cafe", "step_forward", {})
        handle_minigame_action(world, "user_a", "cafe", "step_forward", {})
        handle_minigame_action(world, "user_b", "cafe", "tilt_left", {})

        # Fluffy Meadows: gatekeeper vs shepherd
        with self.assertRaises(PermissionError):
            handle_minigame_action(world, "user_a", "meadows", "toggle_gate", {})
        handle_minigame_action(world, "user_b", "meadows", "toggle_gate", {})
        self.assertTrue(world["extra_state"]["mini_games"]["meadows"]["gate_open"])

        # Serenity Springs logs completed activity once both float a lantern
        before = len(world["completed_activities"])
        handle_minigame_action(world, "user_a", "springs", "float_lantern", {"wish": "Peaceful Sunday hike"})
        handle_minigame_action(world, "user_b", "springs", "float_lantern", {"wish": "Pour-over coffee by the lake"})
        self.assertEqual(len(world["completed_activities"]), before + 1)

        # Hooman Call requires mutual messaging consent first
        with self.assertRaises(PermissionError):
            handle_hooman_call(world, "user_a", "start", {})

        handle_connection_consent(world, "user_a", "request_messaging")
        handle_connection_consent(world, "user_b", "request_messaging")

        # Start call -> shy AI Wingmate pickup -> caller talks -> human jumps in -> end
        handle_hooman_call(world, "user_a", "start", {})
        self.assertEqual(world["extra_state"]["hooman_call"]["status"], "ringing")

        handle_hooman_call(
            world,
            "user_b",
            "ai_pickup",
            {},
            callee_profile=b,
            caller_name="Maya",
            orchestrator=self.orch,
        )
        call = world["extra_state"]["hooman_call"]
        self.assertEqual(call["status"], "ai_wingmate")
        self.assertTrue(call["transcript"][-1]["is_ai"])
        self.assertIn("AI Wingmate", call["transcript"][-1]["text"])

        handle_hooman_call(
            world,
            "user_a",
            "talk",
            {"text": "Haha hi! Tell Liam I loved our bowling game!"},
            callee_profile=b,
            caller_name="Maya",
            orchestrator=self.orch,
        )
        self.assertEqual(len(call["transcript"]), 3)
        self.assertTrue(call["transcript"][-1]["is_ai"])

        handle_hooman_call(world, "user_b", "pickup_human", {})
        self.assertEqual(call["status"], "live_human")
        handle_hooman_call(world, "user_a", "end", {})
        self.assertIsNone(world["extra_state"]["hooman_call"])

    def test_chatgpt_oauth_2_1_pkce_dcr_flow(self) -> None:
        app = WingmateApp(self.settings)
        handler_cls = make_handler(app)
        try:
            # 1. Protected resource & authorization server metadata discovery
            status, prm = self._invoke_handler(handler_cls, "GET", "/.well-known/oauth-protected-resource")
            self.assertEqual(status, 200)
            self.assertEqual(prm["resource"], "https://wingmate.example.run.app/mcp")
            self.assertEqual(prm["authorization_servers"], ["https://wingmate.example.run.app"])

            status, asm = self._invoke_handler(handler_cls, "GET", "/.well-known/oauth-authorization-server")
            self.assertEqual(status, 200)
            self.assertIn("S256", asm["code_challenge_methods_supported"])
            self.assertTrue(asm["registration_endpoint"].endswith("/oauth/register"))

            # 2. Dynamic Client Registration (RFC 7591) for ChatGPT redirect URI
            redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect"
            status, reg = self._invoke_handler(
                handler_cls,
                "POST",
                "/oauth/register",
                {"client_name": "ChatGPT", "redirect_uris": [redirect_uri]},
            )
            self.assertEqual(status, 201)
            client_id = reg["client_id"]

            # 3. Generate PKCE S256 verifier & challenge
            verifier = "wingmate-pkce-verifier-0123456789abcdef-secure"
            challenge = (
                base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest())
                .rstrip(b"=")
                .decode("ascii")
            )

            # 4. GET /oauth/authorize renders branded consent screen
            auth_qs = urlencode(
                {
                    "response_type": "code",
                    "client_id": client_id,
                    "redirect_uri": redirect_uri,
                    "state": "xyz_state_123",
                    "code_challenge": challenge,
                    "code_challenge_method": "S256",
                    "scope": "wingmate:mcp",
                }
            )
            status, _, html_page = self._invoke_raw(handler_cls, "GET", f"/oauth/authorize?{auth_qs}")
            self.assertEqual(status, 200)
            self.assertIn("Connect ChatGPT to Wingmate", html_page)

            # 5. POST /oauth/authorize with Maya's account redirects with code
            form_body = urlencode(
                {
                    "client_id": client_id,
                    "redirect_uri": redirect_uri,
                    "state": "xyz_state_123",
                    "code_challenge": challenge,
                    "code_challenge_method": "S256",
                    "scope": "wingmate:mcp",
                    "decision": "approve",
                    "email": "maya@wingmate.demo",
                    "password": "wingmate123",
                }
            ).encode("utf-8")
            status, resp_h, _ = self._invoke_raw(
                handler_cls,
                "POST",
                "/oauth/authorize",
                form_body,
                {"Content-Type": "application/x-www-form-urlencoded"},
            )
            self.assertEqual(status, 302)
            loc = urlparse(resp_h["location"])
            q = parse_qs(loc.query)
            self.assertEqual(q["state"][0], "xyz_state_123")
            auth_code = q["code"][0]

            # 6. Exchange code + PKCE verifier at /oauth/token -> access_token
            tok_body = urlencode(
                {
                    "grant_type": "authorization_code",
                    "code": auth_code,
                    "client_id": client_id,
                    "redirect_uri": redirect_uri,
                    "code_verifier": verifier,
                }
            ).encode("utf-8")
            status, _, tok_res = self._invoke_raw(
                handler_cls,
                "POST",
                "/oauth/token",
                tok_body,
                {"Content-Type": "application/x-www-form-urlencoded"},
            )
            self.assertEqual(status, 200)
            self.assertEqual(tok_res["token_type"], "Bearer")
            access_token = tok_res["access_token"]

            # 7. Call protected POST /mcp with the OAuth Bearer token
            status, mcp_cands = self._invoke_handler(
                handler_cls,
                "POST",
                "/mcp",
                {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "find_candidates", "arguments": {}}},
                headers={"Authorization": f"Bearer {access_token}"},
            )
            self.assertEqual(status, 200)
            self.assertGreaterEqual(len(mcp_cands["result"]["structuredContent"]["candidates"]), 1)
        finally:
            app.db.close()

    def test_my_ai_redesign_prompt_unapproved_parse_verify_and_revoke(self) -> None:
        app = WingmateApp(self.settings)
        handler_cls = make_handler(app)
        try:
            # Sign in as Maya
            status, login = self._invoke_handler(
                handler_cls, "POST", "/api/auth/demo-login", {"user_id": "user_a"}
            )
            self.assertEqual(status, 200)
            web_headers = {"Authorization": f"Bearer {login['token']}"}

            # 1. Bootstrap exposes exact prompt, provider order, and direct-connect capabilities
            status, boot = self._invoke_handler(handler_cls, "GET", "/api/bootstrap", headers=web_headers)
            self.assertEqual(status, 200)
            self.assertEqual(
                boot["portable_prompt"],
                "Draft a short dating profile from what I’ve chosen to tell you. "
                "Include interests, values, and activities I enjoy. "
                "Don’t infer deal-breakers or include private details, chat quotes, "
                "medical history, or contact info. Leave anything uncertain blank.",
            )
            provider_ids = [p["id"] for p in boot["providers"]]
            self.assertEqual(provider_ids, ["chatgpt", "claude", "gemini", "other"])
            direct_map = {p["id"]: p["direct_connect_supported"] for p in boot["providers"]}
            self.assertTrue(direct_map["chatgpt"])
            self.assertTrue(direct_map["claude"])
            self.assertFalse(direct_map["gemini"])
            self.assertFalse(direct_map["other"])

            # 2. Pasting a natural markdown reply parses cleanly, leaves blank dealbreakers empty,
            # redacts PII, and does NOT auto-approve or overwrite the saved profile
            before_profile = app.db.get_profile("user_a")
            pasted = (
                "### Short Dating Profile\n\n"
                "**Interests:**\n- Stargazing\n- Indie cinema\n- maya@private.org\n\n"
                "**Values:**\n- Kindness\n- Curiosity\n\n"
                "**Activities I enjoy:**\n- Weekend hikes\n- Board games\n\n"
                "**Deal-breakers:**\n(left blank)\n"
            )
            status, parsed = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/profile/parse",
                {"raw_text": pasted, "age_eligibility_confirmed": True},
                headers=web_headers,
            )
            self.assertEqual(status, 200)
            self.assertFalse(parsed["saved"])
            self.assertIn("Stargazing", parsed["profile"]["interests"])
            self.assertIn("Kindness", parsed["profile"]["personal_values"])
            self.assertIn("Weekend hikes", parsed["profile"]["preferred_shared_activities"])
            self.assertEqual(parsed["profile"]["dealbreakers"], [])
            self.assertNotIn("maya@private.org", " ".join(parsed["profile"]["interests"]))
            # Parsed fields must NOT be auto-approved or auto-shared
            self.assertNotIn("interests", parsed["approved_preview"])
            self.assertNotIn("personal_values", parsed["approved_preview"])
            # Saved profile in DB remains untouched until user explicitly approves
            self.assertEqual(app.db.get_profile("user_a")["interests"], before_profile["interests"])

            # 3. Direct connection verification:
            # 3a. Unauthenticated request rejected
            status, _ = self._invoke_handler(
                handler_cls, "POST", "/api/ai/verify-connection", {"provider": "chatgpt"}
            )
            self.assertEqual(status, 401)

            # 3b. Unsupported provider (gemini) rejected
            status, _ = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/ai/verify-connection",
                {"provider": "gemini"},
                headers=web_headers,
            )
            self.assertEqual(status, 400)

            # 3c. Before OAuth sign-in, verify returns connected=False
            status, pre_verify = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/ai/verify-connection",
                {"provider": "chatgpt"},
                headers=web_headers,
            )
            self.assertEqual(status, 200)
            self.assertFalse(pre_verify["connected"])
            self.assertEqual(pre_verify["reason"], "not_signed_in")

            # 3d. Simulate completed OAuth sign-in for ChatGPT (still unverified before check!)
            oauth_sess = app.db.create_session(
                user_id="user_a",
                provider="chatgpt",
                client_name="ChatGPT (OAuth)",
                auth_method="oauth",
            )
            status, boot_pre = self._invoke_handler(handler_cls, "GET", "/api/bootstrap", headers=web_headers)
            self.assertEqual(status, 200)
            conns_pre = [c for c in boot_pre["connected_mcp_clients"] if c["provider"] == "chatgpt"]
            self.assertEqual(len(conns_pre), 1)
            self.assertFalse(conns_pre[0]["is_verified"])
            # Masked token preview must NOT expose raw token prefix
            self.assertTrue(conns_pre[0]["token_preview"].startswith("••••••••"))
            self.assertNotIn(oauth_sess["token"][:10], json.dumps(boot_pre["connected_mcp_clients"]))

            # 3e. Verify connection succeeds now and marks session verified
            status, verified = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/ai/verify-connection",
                {"provider": "chatgpt"},
                headers=web_headers,
            )
            self.assertEqual(status, 200)
            self.assertTrue(verified["connected"])
            self.assertTrue(verified["verified"])

            status, boot_post = self._invoke_handler(handler_cls, "GET", "/api/bootstrap", headers=web_headers)
            conns_post = [c for c in boot_post["connected_mcp_clients"] if c["provider"] == "chatgpt"]
            self.assertTrue(conns_post[0]["is_verified"])

            # 3f. Revoke via opaque token_id removes access immediately
            status, rev = self._invoke_handler(
                handler_cls,
                "POST",
                "/api/mcp/revoke-token",
                {"token_id": conns_post[0]["token_id"]},
                headers=web_headers,
            )
            self.assertEqual(status, 200)
            self.assertTrue(rev["revoked"])

            status, denied = self._invoke_handler(
                handler_cls,
                "POST",
                "/mcp",
                {"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                headers={"Authorization": f"Bearer {oauth_sess['token']}"},
            )
            self.assertEqual(status, 401)
            self.assertIn("error", denied)

            # 4. Localhost requests report direct_connect_ready=False and offer profile import
            local_req = (
                "GET /api/bootstrap HTTP/1.1\r\n"
                "Host: localhost:8080\r\n"
                "Content-Length: 0\r\n\r\n"
            ).encode("ascii")

            class _LocalSock:
                def __init__(self, data: bytes) -> None:
                    self._in = io.BytesIO(data)
                    self._out = io.BytesIO()

                def makefile(self, mode: str, *_args, **_kwargs):
                    return self._in if "r" in mode else self._out

                def sendall(self, data: bytes) -> None:
                    self._out.write(data)

                def close(self) -> None:
                    pass

            lsock = _LocalSock(local_req)
            handler_cls(lsock, ("127.0.0.1", 12345), None)
            _, _, lbody = lsock._out.getvalue().decode("utf-8").partition("\r\n\r\n")
            local_boot = json.loads(lbody)
            self.assertTrue(local_boot["direct_connect_env"]["is_localhost"])
            self.assertFalse(local_boot["direct_connect_env"]["direct_connect_ready"])
            self.assertIn("localhost", local_boot["direct_connect_env"]["unavailable_reason"].lower())
        finally:
            app.db.close()


if __name__ == "__main__":
    unittest.main()
