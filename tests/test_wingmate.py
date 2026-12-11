"""End-to-end unit and integration tests for Wingmate MVP."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import io
import json
import tempfile
import time
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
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

    @unittest.skipUnless(importlib.util.find_spec("jwt") and importlib.util.find_spec("cryptography"), "OIDC dependencies")
    def test_social_sign_in_and_explicit_account_linking(self) -> None:
        import jwt
        from cryptography.hazmat.primitives.asymmetric import rsa

        origin = "https://wingmate.example.run.app"
        app = WingmateApp(replace(
            self.settings, public_base_url=origin, google_client_id="google-client",
            google_client_secret="test-google-secret", chatgpt_client_id="oaiapp_test",
        ))
        handler = make_handler(app)
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        try:
            with (
                patch("wingmate.social_auth._keys") as keys,
                patch("wingmate.social_auth._TOKEN_OPENER.open") as provider,
            ):
                keys.return_value.get_signing_key_from_jwt.return_value.key = key.public_key()

                def provider_callback(name: str, start_headers: dict[str, str], *, wrong_nonce: bool = False):
                    method = "POST" if "authorization" in start_headers else "GET"
                    path = "/api/auth/social/link" if method == "POST" else f"/api/auth/social/{name}/start"
                    payload = json.dumps({"provider": name}).encode() if method == "POST" else b""
                    status, hdrs, body = self._invoke_raw(handler, method, path, payload, start_headers)
                    self.assertEqual(status, 200 if method == "POST" else 302)
                    self.assertIn("HttpOnly", hdrs["set-cookie"])
                    self.assertIn("Secure", hdrs["set-cookie"])
                    cookies = [item.split(";", 1)[0] for item in hdrs["set-cookie"].split(",") if "wingmate_oidc" in item]
                    self.assertTrue(cookies)
                    supplied = {"Cookie": cookies[0]}
                    query = parse_qs(urlparse(body["url"] if method == "POST" else hdrs["location"]).query)
                    self.assertEqual(query["code_challenge_method"], ["S256"])
                    config = app.social.providers[name]
                    token = jwt.encode({
                        "iss": config.issuer, "aud": config.client_id, "sub": "identity-" + name,
                        "iat": int(time.time()), "exp": int(time.time()) + 300,
                        "nonce": "wrong" if wrong_nonce else query["nonce"][0],
                        "email": "visitor@example.com", "email_verified": True,
                    }, key, algorithm="RS256", headers={"kid": "test-key"})
                    provider.return_value = io.BytesIO(json.dumps({"id_token": token}).encode())
                    callback = f"/api/auth/social/{name}/callback?" + urlencode({"code": "demo", "state": query["state"][0]})
                    return callback, supplied

                # State is bound to the browser and the signed nonce is mandatory.
                callback, cookies = provider_callback("google", {}, wrong_nonce=True)
                _, mismatch, _ = self._invoke_raw(handler, "GET", callback)
                self.assertEqual(mismatch["location"], "/sign-in?social=failed")
                provider.assert_not_called()
                _, wrong_nonce, _ = self._invoke_raw(handler, "GET", callback, headers=cookies)
                self.assertEqual(wrong_nonce["location"], "/sign-in?social=failed")
                provider.assert_called_once()

                callback, cookies = provider_callback("google", {})
                _, pending, _ = self._invoke_raw(handler, "GET", callback, headers=cookies)
                self.assertEqual(pending["location"], "/sign-in")
                pending_headers = {"Cookie": pending["set-cookie"].split(";", 1)[0], "Origin": origin}
                _, replay, _ = self._invoke_raw(handler, "GET", callback, headers=cookies)
                self.assertEqual(replay["location"], "/sign-in?social=failed")
                status, _ = self._invoke_handler(
                    handler, "POST", "/api/auth/social/complete", {"display_name": "Hana"}, headers=pending_headers,
                )
                self.assertEqual(status, 400)
                status, signed_in, created = self._invoke_raw(
                    handler, "POST", "/api/auth/social/complete",
                    b'{"display_name":"Hana","age_confirmed":true}', pending_headers,
                )
                self.assertEqual(status, 200)
                self.assertNotIn("token", created)
                cookie = signed_in["set-cookie"].split(";", 1)[0]
                _, boot = self._invoke_handler(handler, "GET", "/api/bootstrap", headers={"Cookie": cookie})
                user_id = created["user"]["user_id"]
                self.assertEqual(boot["active_user_id"], user_id)
                self.assertEqual(boot["social_login"]["linked"], ["google"])
                self.assertFalse(boot["profile"]["sharing_permissions"]["allow_matchmaking"])

                callback, cookies = provider_callback("chatgpt", {})
                _, different_provider, _ = self._invoke_raw(handler, "GET", callback, headers=cookies)
                self.assertEqual(different_provider["location"], "/sign-in?social=link-needed")

                # Link from the signed-in account, then verify the same user can return through ChatGPT.
                token = app.db.create_session(user_id, auth_method="web_auth")["token"]
                callback, cookies = provider_callback("chatgpt", {"authorization": f"Bearer {token}"})
                _, linked, _ = self._invoke_raw(handler, "GET", callback, headers=cookies)
                self.assertEqual(linked["location"], "/?social=linked")
                _, boot = self._invoke_handler(
                    handler, "GET", "/api/bootstrap", headers={"Cookie": linked["set-cookie"].split(";", 1)[0]},
                )
                self.assertEqual(boot["active_user_id"], user_id)
                self.assertCountEqual(boot["social_login"]["linked"], ["google", "chatgpt"])

                status, _ = self._invoke_handler(
                    handler, "POST", "/api/auth/logout", {}, headers={"Cookie": cookie, "Origin": "https://elsewhere.example"},
                )
                self.assertEqual(status, 403)
                status, _ = self._invoke_handler(
                    handler, "POST", "/api/auth/logout", {}, headers={"Cookie": cookie, "Origin": origin},
                )
                self.assertEqual(status, 200)
                _, boot = self._invoke_handler(handler, "GET", "/api/bootstrap", headers={"Cookie": cookie})
                self.assertFalse(boot["authenticated"])
        finally:
            app.db.close()

    def test_quay_presence_is_shared_by_signed_in_partners(self) -> None:
        app = WingmateApp(self.settings)
        handler = make_handler(app)
        try:
            headers = {}
            for user_id in ("user_a", "user_b"):
                status, login = self._invoke_handler(
                    handler, "POST", "/api/auth/demo-login", {"user_id": user_id}
                )
                self.assertEqual(status, 200)
                headers[user_id] = {"Authorization": f"Bearer {login['token']}"}
            status, match = self._invoke_handler(
                handler, "POST", "/api/matchmaking/start",
                {"candidate_user_id": "user_b", "max_turns": 2}, headers=headers["user_a"],
            )
            self.assertEqual(status, 200)
            introduction_id = match["introduction"]["intro_id"]
            for user_id in headers:
                decision = app.db.set_introduction_approval(introduction_id, user_id, "approved")
            self.assertTrue(decision["mutual_approved"])
            world = app.db.get_active_world_for_user("user_a")
            pose = {"session_id": world["session_id"], "x": -7.5, "z": 2.85}
            endpoint = "/api/world/presence"
            status, _ = self._invoke_handler(handler, "POST", endpoint, pose)
            self.assertEqual(status, 401)
            status, first = self._invoke_handler(handler, "POST", endpoint, pose, headers=headers["user_a"])
            self.assertEqual(status, 200)
            self.assertIsNone(first["partner"])
            status, second = self._invoke_handler(
                handler, "POST", endpoint, {**pose, "x": 0, "side": 1, "actor_user_id": "user_a"},
                headers=headers["user_b"],
            )
            self.assertEqual(status, 200)
            self.assertEqual(second["partner"], {"x": -7.5, "z": 2.85, "heading": 0, "side": 0})
            self.assertEqual(second["side"], 1)
            status, leader = self._invoke_handler(
                handler, "POST", endpoint, {**pose, "side": -1, "heading": 1.2}, headers=headers["user_a"]
            )
            self.assertEqual(status, 200)
            self.assertEqual(leader["side"], 0)
            self.assertEqual(leader["partner"]["side"], 1)
            status, _ = self._invoke_handler(
                handler, "POST", endpoint, {**pose, "x": 500}, headers=headers["user_a"]
            )
            self.assertEqual(status, 400)
            self.assertEqual(app.db.get_world_session(world["session_id"])["location"], "quay")
        finally:
            app.db.close()

    def test_typing_race_requires_two_players_and_records_both_finishes(self) -> None:
        app = WingmateApp(self.settings)
        handler = make_handler(app)
        try:
            headers = {}
            for player in ("user_a", "user_b"):
                status, login = self._invoke_handler(
                    handler, "POST", "/api/auth/demo-login", {"user_id": player},
                )
                self.assertEqual(status, 200)
                headers[player] = {"Authorization": f"Bearer {login['token']}"}
            status, match = self._invoke_handler(
                handler, "POST", "/api/matchmaking/start",
                {"candidate_user_id": "user_b", "max_turns": 2}, headers=headers["user_a"],
            )
            self.assertEqual(status, 200)
            for player in headers:
                app.db.set_introduction_approval(match["introduction"]["intro_id"], player, "approved")
            world = app.db.get_active_world_for_user("user_a")

            def invite(player, action):
                return self._invoke_handler(
                    handler, "POST", "/api/world/invite",
                    {"session_id": world["session_id"], "action": action, "location_id": "typing"},
                    headers=headers[player],
                )[0]

            def race(player, action, expected=200, **fields):
                status, response = self._invoke_handler(
                    handler, "POST", "/api/world/minigame",
                    {"session_id": world["session_id"], "game_id": "typing",
                     "action": action, "round": 1, **fields}, headers=headers[player],
                )
                self.assertEqual(status, expected, response)
                return response.get("world_session")

            self.assertEqual(invite("user_a", "send"), 200)
            self.assertEqual(invite("user_b", "accept"), 200)
            race("user_a", "ready", expected=403, actor_user_id="user_b")
            with patch("wingmate.mini_games.time.time", return_value=100):
                race("user_a", "ready")
                race("user_a", "ready")
                ready = race("user_b", "ready")["extra_state"]["mini_games"]["typing"]
                self.assertEqual(ready["starts_at"], 104)
                race("user_a", "finish", expected=400, text=ready["passage"])
            with patch("wingmate.mini_games.time.time", return_value=109):
                race("user_b", "finish", expected=400, text="wrong line")
                first = race("user_b", "finish", text=ready["passage"])
                self.assertEqual(first["extra_state"]["mini_games"]["typing"]["winner"], "user_b")
                self.assertEqual(first["completed_activities"], [])
                race("user_b", "next_round", expected=400)
            with patch("wingmate.mini_games.time.time", return_value=112):
                race("user_a", "finish", text=ready["passage"])
                final = race("user_a", "finish", text=ready["passage"])
                self.assertEqual([activity["type"] for activity in final["completed_activities"]], ["typing"])
                self.assertEqual(final["extra_state"]["mini_games"]["typing"]["finishes"], {"user_b": 5, "user_a": 8})
            rematch = race("user_b", "next_round")["extra_state"]["mini_games"]["typing"]
            self.assertEqual(rematch["round"], 2)
            self.assertNotEqual(rematch["passage"], ready["passage"])
            race("user_a", "ready", expected=400)
        finally:
            app.db.close()

    def test_date_wingmates_cross_nudges_and_keep_replies_private_until_shared(self) -> None:
        temporary_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_dir.cleanup)
        app = WingmateApp(_make_settings(temporary_dir.name))
        self.addCleanup(app.db.close)
        handler = make_handler(app)
        headers = {}
        for player in ("user_a", "user_b"):
            status, login = self._invoke_handler(handler, "POST", "/api/auth/demo-login", {"user_id": player})
            self.assertEqual(status, 200)
            headers[player] = {"Authorization": f"Bearer {login['token']}"}
        status, match = self._invoke_handler(
            handler, "POST", "/api/matchmaking/start",
            {"candidate_user_id": "user_b", "max_turns": 2}, headers=headers["user_a"],
        )
        self.assertEqual(status, 200)
        for player in headers:
            app.db.set_introduction_approval(match["introduction"]["intro_id"], player, "approved")
        session_id = app.db.get_active_world_for_user("user_a")["session_id"]

        def post(player, path, expected=200, **fields):
            status, body = self._invoke_handler(
                handler, "POST", "/api/world/" + path, {"session_id": session_id, **fields},
                headers=headers.get(player),
            )
            self.assertEqual(status, expected, body)
            return body

        def view(player):
            status, body = self._invoke_handler(handler, "GET", "/api/bootstrap", headers=headers[player])
            self.assertEqual(status, 200)
            self.assertNotIn("date_wingmates", body["world_session"]["extra_state"])
            return body["world_session"]["date_wingmate"]

        post("user_a", "invite", action="send", location_id="kayak")
        post("user_b", "invite", action="accept")
        round_id = view("user_a")["round_id"]

        def wingmate(player, action, expected=200, **fields):
            return post(player, "wingmate", expected, round_id=round_id, action=action, **fields)

        wingmate("anonymous", "nudge", 401)
        wingmate("user_a", "reply", 400, text="Too early")
        wingmate("user_a", "nudge", actor_user_id="user_b")
        wingmate("user_a", "nudge")
        self.assertTrue(view("user_a")["nudge_sent"])
        self.assertIsNone(view("user_a")["nudge"])
        self.assertIn("taking turns", view("user_b")["nudge"])
        self.assertFalse(view("user_b")["nudge_sent"])
        for player in headers:
            post(player, "minigame", game_id="kayak", action="ready", trip=1)
        deadline = app.db.get_world_session(session_id)["extra_state"]["mini_games"]["kayak"]["deadline_at"]
        with patch("wingmate.date_wingmates.kayak_has_timed_out", return_value=True):
            self.assertTrue(view("user_a")["finished"])
            self.assertIsNone(view("user_b")["nudge"])
            wingmate("user_b", "nudge", 400)
            wingmate("user_a", "reply", text="I liked it better when we took turns.")
            self.assertEqual(view("user_b")["partner_shared_reply"], "")
            self.assertEqual(view("user_b")["reply"], "")
            wingmate("user_a", "share", 400, text="Different text")
            wingmate("user_a", "share", text=view("user_a")["reply"])
            self.assertEqual(view("user_b")["partner_shared_reply"], "I liked it better when we took turns.")
            wingmate("user_a", "reply", text="This thought is still private.")
            self.assertEqual(view("user_b")["partner_shared_reply"], "I liked it better when we took turns.")
        with patch("wingmate.mini_games.time.time", return_value=deadline):
            post("user_b", "minigame", game_id="kayak", action="new_trip", trip=1)
        self.assertNotEqual(view("user_a")["round_id"], round_id)
        self.assertEqual(view("user_b")["partner_shared_reply"], "")
        wingmate("user_a", "nudge", 400)
        post("user_a", "navigate", location="heart_to_heart")
        self.assertIsNone(view("user_a"))

    def test_kayak_course_requires_both_paddlers_and_logs_one_completion(self) -> None:
        world = {"user_a_id": "user_a", "user_b_id": "user_b", "location": "quay"}
        with self.assertRaises(ValueError):
            handle_minigame_action(world, "user_a", "kayak", "paddle", {"trip": 1, "stroke": 1})
        world["extra_state"]["mini_games"].pop("kayak")
        handle_game_invite(world, "user_a", "send", "kayak")
        handle_game_invite(world, "user_b", "accept")
        game = world["extra_state"]["mini_games"]["kayak"]

        def stroke(side, count=None, trip=1):
            player = "user_a" if side == "left" else "user_b"
            return handle_minigame_action(
                world, player, "kayak", "paddle",
                {"trip": trip, "stroke": game["strokes"][side] + 1 if count is None else count},
            )

        def ready(player, trip=1):
            return handle_minigame_action(world, player, "kayak", "ready", {"trip": trip})

        ready("user_a")
        ready("user_a")
        self.assertEqual(game["ready_sides"], ["left"])
        self.assertIsNone(game["deadline_at"])
        with self.assertRaisesRegex(ValueError, "Both paddlers"):
            stroke("left")
        ready("user_b")
        deadline = game["deadline_at"]
        self.assertEqual(deadline - game["started_at"], 60)
        ready("user_b")
        self.assertEqual(game["deadline_at"], deadline)

        with self.assertRaises(ValueError):
            stroke("left", count=2)
        with self.assertRaises(PermissionError):
            handle_minigame_action(world, "visitor", "kayak", "paddle", {"trip": 1, "stroke": 1})
        stroke("left")
        first_glide = (game["distance"], game["offset"], game["heading"])
        self.assertGreater(game["distance"], 0)
        self.assertGreater(game["offset"], 0)
        self.assertLess(game["offset"], 1)
        stroke("left", count=1)
        self.assertEqual((game["distance"], game["offset"], game["heading"]), first_glide)
        self.assertEqual(game["strokes"]["left"], 1)
        stroke("left")
        self.assertGreater(game["distance"], first_glide[0])
        self.assertGreater(game["offset"], first_glide[1])
        self.assertGreater(game["heading"], first_glide[2])
        with self.assertRaises(ValueError):
            handle_minigame_action(world, "user_b", "kayak", "new_trip", {"trip": 1})

        # Both players can correct the initial turn and glide through the gates.
        for side in "rrrrllllrrlrlrlr":
            stroke("left" if side == "l" else "right")
        self.assertTrue(game["completed"])
        self.assertEqual(game["gates_passed"], len(game["gates"]))
        self.assertLess(game["finished_at"], deadline)
        stroke("right", count=game["strokes"]["right"])
        self.assertEqual([event["type"] for event in world["completed_activities"]], ["kayak"])

        for player in ("user_a", "user_b"):
            handle_minigame_action(world, player, "kayak", "new_trip", {"trip": 1})
        self.assertEqual(world["extra_state"]["mini_games"]["kayak"]["trip"], 2)
        with self.assertRaises(ValueError):
            stroke("left")

        game = world["extra_state"]["mini_games"]["kayak"]
        for player in ("user_a", "user_b"):
            ready(player, trip=2)
        with patch("wingmate.mini_games.time.time", return_value=game["deadline_at"]):
            stroke("left", trip=2)
            self.assertEqual(game["strokes"]["left"], 0)
            self.assertFalse(game["completed"])
            self.assertEqual(len(world["completed_activities"]), 1)
            handle_minigame_action(world, "user_a", "kayak", "new_trip", {"trip": 2})
        self.assertEqual(world["extra_state"]["mini_games"]["kayak"]["trip"], 3)

    def test_openai_secret_reference_is_not_used_as_an_api_credential(self) -> None:
        for value in ("OPENAI_API_KEY:1", "projects/wingmate-2026/secrets/OPENAI_API_KEY/versions/latest"):
            with self.subTest(value=value):
                settings = replace(self.settings, ai_provider="openai", openai_api_key=value)
                self.assertFalse(settings.openai_enabled)
                self.assertFalse(settings.ai_status()["ai_configured"])
                self.assertEqual(settings.active_ai_provider, "simulated_fallback")

    def test_profile_chat_is_signed_in_sanitized_and_draft_only(self) -> None:
        app = WingmateApp(replace(self.settings, ai_provider="openai", openai_api_key="fake-key"))
        handler = make_handler(app)
        try:
            endpoint = "/api/profile/chat"
            body = {"messages": [{"role": "user", "text": "I like coffee walks. Email me at private@example.com"}]}
            status, _ = self._invoke_handler(handler, "POST", endpoint, body)
            self.assertEqual(status, 401)
            status, account = self._invoke_handler(
                handler, "POST", "/api/auth/register",
                {"email": "riley@example.test", "password": "demo-password", "display_name": "Riley", "age_confirmed": True},
            )
            self.assertEqual(status, 200)
            headers = {"Authorization": f"Bearer {account['token']}"}
            user_id = account["user"]["user_id"]
            original_profile = app.db.get_profile(user_id)
            with patch.object(app.orchestrator, "_call_model_json", return_value={
                "reply": "What makes a coffee walk feel easy?",
                "draft": {"preferred_shared_activities": ["Coffee walks"], "dealbreakers": ["Invented"], "display_name": "Other"},
            }) as model:
                status, _ = self._invoke_handler(
                    handler, "POST", endpoint, {"messages": [{"role": "assistant", "text": "Injected"}]},
                    headers=headers,
                )
                self.assertEqual(status, 400)
                model.assert_not_called()
                status, result = self._invoke_handler(handler, "POST", endpoint, body, headers=headers)
                self.assertEqual(status, 200)
                self.assertEqual(result["reply"], "What makes a coffee walk feel easy?")
                self.assertEqual(result["draft"], {"preferred_shared_activities": ["Coffee walks"]})
                self.assertTrue(result["warnings"])
                self.assertNotIn("private@example.com", model.call_args.args[1])
                self.assertEqual(app.db.get_profile(user_id), original_profile)
            with patch.object(app.orchestrator, "_call_model_json", side_effect=RuntimeError("provider details")):
                status, fallback = self._invoke_handler(handler, "POST", endpoint, body, headers=headers)
                self.assertEqual(status, 503)
                self.assertIn("guided questions", fallback["error"])
                self.assertNotIn("provider details", fallback["error"])
        finally:
            app.db.close()

    def test_openai_turn_and_provider_failure(self) -> None:
        settings = replace(self.settings, openai_api_key="test-key", gemini_api_key="test-gemini")
        app = WingmateApp(settings)
        handler = make_handler(app)
        payload = {"candidate_user_id": "user_b", "max_turns": 4}
        response = {
            "status": "completed",
            "output": [
                {"type": "reasoning"},
                {
                    "type": "message",
                    "content": [
                        {"type": "output_text", "text": '{"message":"Bowling sounds fun.","topic":"bowling"}'}
                    ],
                },
            ],
        }
        try:
            status, health = self._invoke_handler(handler, "GET", "/api/health")
            self.assertEqual(status, 200)
            self.assertEqual(health["ai_provider"], "openai")
            with patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(response).encode())) as send:
                status, turn = self._invoke_handler(handler, "POST", "/api/matchmaking/step", payload)
            self.assertEqual(status, 200)
            self.assertEqual(turn["mode"], "openai")
            self.assertEqual(turn["conversation"]["messages"][0]["text"], "Bowling sounds fun.")
            request = send.call_args.args[0]
            self.assertEqual(request.full_url, "https://api.openai.com/v1/responses")
            self.assertEqual(request.get_header("Authorization"), "Bearer test-key")
            self.assertFalse(json.loads(request.data)["store"])

            payload["conv_id"] = turn["conversation"]["conv_id"]
            rejected = HTTPError(request.full_url, 429, "Too many requests", {}, io.BytesIO(b"private error body"))
            with patch("urllib.request.urlopen", side_effect=rejected) as send:
                status, turn = self._invoke_handler(handler, "POST", "/api/matchmaking/step", payload)
                send.assert_called_once()
            self.assertEqual(status, 200)
            self.assertEqual(turn["mode"], "simulated_fallback")
            self.assertEqual(turn["fallback_reason"], "OpenAI request failed (HTTP 429).")
        finally:
            app.db.close()

    def test_contacts_require_two_signed_in_choices(self) -> None:
        app = WingmateApp(self.settings)
        handler = make_handler(app)
        try:
            headers = {}
            for user in ("user_a", "user_b"):
                _, login = self._invoke_handler(handler, "POST", "/api/auth/demo-login", {"user_id": user})
                headers[user] = {"Authorization": f"Bearer {login['token']}"}
            _, match = self._invoke_handler(
                handler, "POST", "/api/matchmaking/start",
                {"candidate_user_id": "user_b", "max_turns": 2}, headers=headers["user_a"],
            )
            for user in headers:
                app.db.set_introduction_approval(match["introduction"]["intro_id"], user, "approved")
            world = app.db.get_active_world_for_user("user_a")
            choice = {
                "session_id": world["session_id"],
                "choice": "request_contact_exchange",
                "contact_note": "maya@example.com",
            }
            endpoint = "/api/world/consent"
            status, _ = self._invoke_handler(handler, "POST", endpoint, choice)
            self.assertEqual(status, 401)
            status, _ = self._invoke_handler(
                handler, "POST", endpoint, {**choice, "actor_user_id": "user_b"}, headers=headers["user_a"],
            )
            self.assertEqual(status, 403)
            status, _ = self._invoke_handler(handler, "POST", endpoint, choice, headers=headers["user_a"])
            self.assertEqual(status, 200)
            _, boot = self._invoke_handler(handler, "GET", "/api/bootstrap", headers=headers["user_b"])
            hidden = boot["world_session"]["connection_consent"]
            self.assertNotIn("user_a", hidden["choices"])
            self.assertEqual(hidden["contact_cards"], {})
            status, view = self._invoke_handler(
                handler, "POST", endpoint, {**choice, "contact_note": "liam@example.com"}, headers=headers["user_b"],
            )
            self.assertEqual(status, 200)
            self.assertTrue(view["world_session"]["connection_consent"]["contact_exchange_unlocked"])
            _, boot = self._invoke_handler(handler, "GET", "/api/bootstrap", headers=headers["user_a"])
            self.assertEqual(boot["world_session"]["connection_consent"]["contact_cards"]["user_b"], "liam@example.com")
        finally:
            app.db.close()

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
            self.assertEqual(len(boot["locations"]), 13)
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
            self.assertEqual(auth_boot["profile"]["preferred_shared_activities"], [])
            self.assertEqual(auth_boot["profile"]["relationship_intentions"], "")
            self.assertFalse(auth_boot["profile"]["sharing_permissions"]["allow_agent_conversations"])
            self.assertTrue(auth_boot["approved_preview"]["sharing_disabled"])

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

    def test_locations_game_invites_and_minigames(self) -> None:
        self.assertEqual(len(LANTERN_QUAY_LOCATIONS), 13)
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

        # Lantern Lab works in visits saved before the game was added.
        world["extra_state"]["mini_games"].pop("workshop")
        handle_game_invite(world, "user_a", "send", "workshop")
        handle_game_invite(world, "user_b", "accept")
        handle = handle_minigame_action
        design = {"version": 1, "name": "Pocket Garden", "theme": "orchid"}
        with self.assertRaises(PermissionError):
            handle(world, "user_b", "workshop", "save_design", design)
        handle(world, "user_a", "workshop", "save_design", design)
        with self.assertRaises(ValueError):
            handle(world, "user_a", "workshop", "try_app", {"version": 1})
        handle(world, "user_b", "workshop", "save_behavior", {"version": 1, "behavior": "garden"})
        before_workshop = len(world["completed_activities"])
        for _ in range(2):
            handle(world, "user_a", "workshop", "try_app", {"version": 1})
        game = world["extra_state"]["mini_games"]["workshop"]
        self.assertFalse(game["completed"])
        self.assertEqual(game["tested_by"], ["user_a"])
        handle(world, "user_b", "workshop", "try_app", {"version": 1})
        self.assertTrue(game["completed"])
        self.assertEqual(game["uses"], 3)
        handle(world, "user_b", "workshop", "try_app", {"version": 1})
        self.assertEqual(len(world["completed_activities"]), before_workshop + 1)
        handle(world, "user_a", "workshop", "new_project", {"version": 1})
        next_app = world["extra_state"]["mini_games"]["workshop"]
        self.assertEqual(next_app["designer_id"], "user_b")
        self.assertEqual(next_app["version"], 2)
        with self.assertRaises(ValueError):
            handle(world, "user_b", "workshop", "try_app", {"version": 1})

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

    def test_public_draft_connector_oauth_and_route_isolation(self) -> None:
        origin = "https://wingmate-drafts.example.test"
        resource = origin + "/mcp"
        scope = "wingmate:profile_draft"
        callback = "https://chatgpt.com/connector/oauth/test-callback"
        app = WingmateApp(replace(self.settings, mcp_draft_connector=True, public_base_url=origin))
        handler = make_handler(app)
        try:
            self.assertEqual(self._invoke_handler(handler, "GET", "/healthz")[0], 200)
            for path in ("/", "/api/bootstrap", "/api/profile/draft", "/styles/profile.css"):
                self.assertEqual(self._invoke_handler(handler, "GET", path)[0], 404)
            self.assertEqual(self._invoke_handler(handler, "POST", "/api/auth/demo-login", {"user_id": "user_a"})[0], 404)
            self.assertEqual(self._invoke_handler(handler, "OPTIONS", "/api/profile/import")[0], 404)
            status, challenge_headers, _ = self._invoke_raw(handler, "GET", "/mcp")
            self.assertEqual(status, 401)
            self.assertIn(origin + "/.well-known/oauth-protected-resource", challenge_headers["www-authenticate"])

            _, metadata = self._invoke_handler(handler, "GET", "/.well-known/oauth-protected-resource/mcp")
            self.assertEqual(metadata["resource"], resource)
            self.assertEqual(metadata["scopes_supported"], [scope])
            _, metadata = self._invoke_handler(handler, "GET", "/.well-known/oauth-authorization-server")
            self.assertFalse(metadata["client_id_metadata_document_supported"])
            self.assertEqual(metadata["token_endpoint_auth_methods_supported"], ["none"])
            self.assertEqual(self._invoke_handler(
                handler, "POST", "/oauth/register", {"redirect_uris": ["https://example.test/callback"]},
            )[0], 400)
            status, registered = self._invoke_handler(handler, "POST", "/oauth/register", {"redirect_uris": [callback]})
            self.assertEqual(status, 201)

            verifier = "sample-draft-pkce-verifier-abcdefghijklmnopqrstuvwxyz"
            challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode().rstrip("=")
            authorization = {
                "response_type": "code", "client_id": registered["client_id"], "redirect_uri": callback,
                "code_challenge": challenge, "code_challenge_method": "S256", "resource": resource,
                "scope": scope, "state": "test-state",
            }
            status, _, markup = self._invoke_raw(handler, "GET", "/oauth/authorize?" + urlencode(authorization))
            self.assertEqual(status, 200)
            self.assertIn("Allow private drafts", markup)
            self.assertNotIn("demo_approve", markup)
            self.assertNotIn("wingmate123", markup)

            user = app.db.register_user(
                email="connector@example.test", password="test-connector-password", display_name="Connector test",
            )
            form = {**authorization, "decision": "approve", "email": user["email"], "password": "test-connector-password"}
            self.assertEqual(self._invoke_handler(handler, "POST", "/oauth/authorize", form)[0], 403)
            self.assertEqual(self._invoke_handler(
                handler, "POST", "/oauth/authorize", {**form, "decision": "demo_approve"}, headers={"Origin": origin},
            )[0], 400)
            status, headers, _ = self._invoke_raw(
                handler, "POST", "/oauth/authorize", urlencode(form).encode(),
                {"Content-Type": "application/x-www-form-urlencoded", "Origin": origin},
            )
            self.assertEqual(status, 302)
            callback_params = parse_qs(urlparse(headers["location"]).query)
            self.assertEqual(callback_params["state"], ["test-state"])
            exchange = {
                "grant_type": "authorization_code", "code": callback_params["code"][0], "client_id": registered["client_id"],
                "redirect_uri": callback, "code_verifier": verifier, "resource": resource,
            }
            self.assertEqual(self._invoke_handler(
                handler, "POST", "/oauth/token", {**exchange, "resource": "https://other.example.test/mcp"},
            )[0], 400)
            status, result = self._invoke_handler(handler, "POST", "/oauth/token", exchange)
            self.assertEqual(status, 200)
            token = result["access_token"]
            self.assertIsNone(app.db.get_session_by_token(token))
            headers = {"Authorization": f"Bearer {token}"}
            mcp = {"jsonrpc": "2.0", "id": 1}
            status, listed = self._invoke_handler(handler, "POST", "/mcp", {**mcp, "method": "tools/list"}, headers)
            self.assertEqual(status, 200)
            self.assertEqual([tool["name"] for tool in listed["result"]["tools"]], ["save_profile_draft"])
            _, denied = self._invoke_handler(
                handler, "POST", "/mcp", {**mcp, "method": "tools/call", "params": {"name": "get_sharing_permissions"}},
                headers,
            )
            self.assertEqual(denied["error"]["code"], -32001)
            before = app.db.get_profile(user["user_id"])
            _, saved = self._invoke_handler(
                handler, "POST", "/mcp", {**mcp, "method": "tools/call", "params": {
                    "name": "save_profile_draft", "arguments": {"profile": {"interests": ["Coffee walks"]}},
                }}, headers,
            )
            self.assertIn("result", saved)
            self.assertEqual(app.db.get_profile_draft(user["user_id"])["fields"]["interests"], ["Coffee walks"])
            self.assertEqual(app.db.get_profile(user["user_id"]), before)
            self.assertEqual(self._invoke_handler(handler, "POST", "/oauth/revoke", {"token": token})[0], 200)
            self.assertEqual(self._invoke_handler(handler, "POST", "/mcp", {**mcp, "method": "tools/list"}, headers)[0], 401)
        finally:
            app.db.close()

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

            oauth_headers = {"Authorization": f"Bearer {access_token}"}
            _, tools_list = self._invoke_handler(
                handler_cls, "POST", "/mcp", {"jsonrpc": "2.0", "id": 8, "method": "tools/list"},
                headers=oauth_headers,
            )
            names = {tool["name"] for tool in tools_list["result"]["tools"]}
            self.assertIn("save_profile_draft", names)
            self.assertNotIn("publish_approved_profile", names)
            original_profile = app.db.get_profile("user_a")
            draft_call = {
                "jsonrpc": "2.0", "id": 9, "method": "tools/call",
                "params": {"name": "save_profile_draft", "arguments": {"profile": {"interests": ["Ceramics"]}}},
            }
            _, saved = self._invoke_handler(handler_cls, "POST", "/mcp", draft_call, headers=oauth_headers)
            first_id = saved["result"]["structuredContent"]["draft_id"]
            self.assertEqual(app.db.get_profile("user_a"), original_profile)
            _, repeated = self._invoke_handler(handler_cls, "POST", "/mcp", draft_call, headers=oauth_headers)
            self.assertEqual(repeated["result"]["structuredContent"]["draft_id"], first_id)

            status, _ = self._invoke_handler(handler_cls, "GET", "/api/profile/draft", headers=oauth_headers)
            self.assertEqual(status, 401)
            _, liam = self._invoke_handler(handler_cls, "POST", "/api/auth/demo-login", {"user_id": "user_b"})
            _, other = self._invoke_handler(
                handler_cls, "GET", "/api/profile/draft", headers={"Authorization": f"Bearer {liam['token']}"},
            )
            self.assertIsNone(other["draft"])

            _, maya = self._invoke_handler(handler_cls, "POST", "/api/auth/demo-login", {"user_id": "user_a"})
            browser_headers = {"Authorization": f"Bearer {maya['token']}"}
            draft_call["params"]["arguments"]["profile"] = {"interests": ["Printmaking", "maya@example.com"]}
            _, updated = self._invoke_handler(handler_cls, "POST", "/mcp", draft_call, headers=oauth_headers)
            updated_id = updated["result"]["structuredContent"]["draft_id"]
            self.assertNotEqual(first_id, updated_id)
            stale = {"profile": original_profile, "draft_id": first_id}
            status, _ = self._invoke_handler(
                handler_cls, "POST", "/api/profile/import", stale, headers=browser_headers
            )
            self.assertEqual(status, 400)
            _, inbox = self._invoke_handler(handler_cls, "GET", "/api/profile/draft", headers=browser_headers)
            self.assertEqual(inbox["draft"]["fields"]["interests"], ["Printmaking", "[redacted-email]"])
            self.assertTrue(inbox["draft"]["warnings"])
            original_profile["interests"] = ["Printmaking"]
            status, imported = self._invoke_handler(
                handler_cls, "POST", "/api/profile/import",
                {"profile": original_profile, "draft_id": updated_id}, headers=browser_headers,
            )
            self.assertEqual(status, 200)
            self.assertEqual(imported["approved_preview"]["interests"], ["Printmaking"])
            _, inbox = self._invoke_handler(handler_cls, "GET", "/api/profile/draft", headers=browser_headers)
            self.assertIsNone(inbox["draft"])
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
            self.assertEqual(pre_verify["reason"], "not_ready")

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
            status, hosted_boot = self._invoke_handler(
                handler_cls, "GET", "/api/bootstrap",
                headers={"X-Forwarded-Proto": "https", "X-Forwarded-Host": "wingmate.example.test"},
            )
            self.assertEqual(status, 200)
            self.assertTrue(hosted_boot["direct_connect_env"]["is_https"])
            self.assertFalse(hosted_boot["direct_connect_env"]["direct_connect_ready"])
            app.settings = replace(app.settings, mcp_public_enabled=True)
            status, public_boot = self._invoke_handler(
                handler_cls, "GET", "/api/bootstrap",
                headers={"X-Forwarded-Proto": "https", "X-Forwarded-Host": "wingmate.example.test"},
            )
            self.assertEqual(status, 200)
            self.assertTrue(public_boot["direct_connect_env"]["direct_connect_ready"])
        finally:
            app.db.close()


if __name__ == "__main__":
    unittest.main()
