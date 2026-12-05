"""SQLite persistence and server-authorised session state for Wingmate."""

from __future__ import annotations

import copy
import json
import secrets
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from .schemas import extract_approved_profile
from .seed_data import CINEMA_ROUNDS, DEMO_USERS


def _now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _default_bowling_state(user_a_id: str, user_b_id: str) -> dict[str, Any]:
    return {
        "round": 1,
        "max_rounds": 5,
        "team_score": 0,
        "thrower_id": user_a_id,
        "navigator_id": user_b_id,
        "phase": "ready",  # ready -> throwing -> rolling -> round_over -> finished
        "aim": 0.0,        # -1.0 .. 1.0
        "power": 0.72,     # 0.25 .. 1.0
        "drift": 0.14,     # lane drift per step
        "ball_x": 0.0,
        "ball_y": 0.0,
        "steering_energy": 100,
        "steering_inputs": [],
        "pins": [True] * 10,
        "round_scores": [],
        "feedback": "Align aim and power (Thrower), then steer the curve (Navigator)!",
    }


def _default_cinema_state() -> dict[str, Any]:
    return {
        "round": 1,
        "max_rounds": len(CINEMA_ROUNDS),
        "question": CINEMA_ROUNDS[0],
        "picks": {},   # user_id -> {"movie_id": str, "locked": bool}
        "revealed": False,
        "match_result": None,
        "discussion_prompt": "",
        "prompt_source": "simulated",
        "history": [],
    }


def _default_heart_to_heart() -> dict[str, Any]:
    return {
        "active_question": "Are you happy with me?",
        "initiated_by": None,
        "messages": [],
        "postponed_by": [],
        "declined_by": [],
    }


def _default_connection_consent() -> dict[str, Any]:
    return {
        "choices": {},          # user_id -> continue_playing | request_messaging | request_contact_exchange | remain_friends | end_connection
        "contact_cards": {},    # user_id -> optional shared note/handle submitted only after consent
        "messaging_unlocked": False,
        "contact_exchange_unlocked": False,
        "private_messages": [],
    }


class WingmateDB:
    """Thread-safe SQLite repository for Wingmate."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()
        self.ensure_demo_seed()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _init_schema(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL;")
            cur.executescript(
                """
                CREATE TABLE IF NOT EXISTS profiles (
                    user_id TEXT PRIMARY KEY,
                    profile_json TEXT NOT NULL,
                    revoked INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    client_name TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS agent_conversations (
                    conv_id TEXT PRIMARY KEY,
                    user_a_id TEXT NOT NULL,
                    user_b_id TEXT NOT NULL,
                    messages_json TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS introductions (
                    intro_id TEXT PRIMARY KEY,
                    conv_id TEXT NOT NULL,
                    user_a_id TEXT NOT NULL,
                    user_b_id TEXT NOT NULL,
                    recommendation_json TEXT NOT NULL,
                    approval_a TEXT NOT NULL DEFAULT 'pending',
                    approval_b TEXT NOT NULL DEFAULT 'pending',
                    mode TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS world_sessions (
                    session_id TEXT PRIMARY KEY,
                    intro_id TEXT NOT NULL,
                    user_a_id TEXT NOT NULL,
                    user_b_id TEXT NOT NULL,
                    location TEXT NOT NULL,
                    current_game TEXT NOT NULL,
                    bowling_state_json TEXT NOT NULL,
                    cinema_state_json TEXT NOT NULL,
                    completed_activities_json TEXT NOT NULL,
                    heart_to_heart_json TEXT NOT NULL,
                    connection_consent_json TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'active',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS safety_reports (
                    report_id TEXT PRIMARY KEY,
                    reporter_id TEXT NOT NULL,
                    target_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )
            self._conn.commit()

    def ensure_demo_seed(self) -> None:
        with self._lock:
            for user_id, profile in DEMO_USERS.items():
                row = self._conn.execute(
                    "SELECT user_id FROM profiles WHERE user_id = ?", (user_id,)
                ).fetchone()
                if not row:
                    self._conn.execute(
                        """
                        INSERT INTO profiles (user_id, profile_json, revoked, updated_at)
                        VALUES (?, ?, 0, ?)
                        """,
                        (user_id, json.dumps(profile), _now_iso()),
                    )
            self._conn.commit()

    # ------------------------------------------------------------------
    # Sessions & Auth
    # ------------------------------------------------------------------
    def create_session(
        self, user_id: str, provider: str = "web_demo", client_name: str = "Wingmate Web"
    ) -> dict[str, Any]:
        token = f"wm_{secrets.token_urlsafe(24)}"
        created = _now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO sessions (token, user_id, provider, client_name, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (token, user_id, provider, client_name, created),
            )
            self._conn.commit()
        return {
            "token": token,
            "user_id": user_id,
            "provider": provider,
            "client_name": client_name,
            "created_at": created,
        }

    def get_session_by_token(self, token: str) -> dict[str, Any] | None:
        if not token:
            return None
        with self._lock:
            row = self._conn.execute(
                "SELECT token, user_id, provider, client_name, created_at FROM sessions WHERE token = ?",
                (token,),
            ).fetchone()
        return dict(row) if row else None

    def get_connected_providers(self, user_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT provider, client_name, created_at
                FROM sessions
                WHERE user_id = ? AND provider != 'web_demo'
                ORDER BY created_at DESC
                """,
                (user_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    # ------------------------------------------------------------------
    # Profiles & Permissions
    # ------------------------------------------------------------------
    def save_profile(self, profile: dict[str, Any]) -> dict[str, Any]:
        user_id = profile["user_id"]
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO profiles (user_id, profile_json, revoked, updated_at)
                VALUES (?, ?, 0, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    profile_json = excluded.profile_json,
                    revoked = 0,
                    updated_at = excluded.updated_at
                """,
                (user_id, json.dumps(profile), _now_iso()),
            )
            self._conn.commit()
        return profile

    def get_profile(self, user_id: str, include_revoked: bool = False) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT profile_json, revoked, updated_at FROM profiles WHERE user_id = ?",
                (user_id,),
            ).fetchone()
        if not row:
            return None
        if row["revoked"] and not include_revoked:
            return None
        data = json.loads(row["profile_json"])
        data["revoked"] = bool(row["revoked"])
        data["updated_at"] = row["updated_at"]
        return data

    def revoke_permissions(self, user_id: str) -> bool:
        profile = self.get_profile(user_id, include_revoked=True)
        if not profile:
            return False
        perms = profile.setdefault("sharing_permissions", {})
        perms["allow_matchmaking"] = False
        perms["allow_agent_conversations"] = False
        perms["allow_virtual_world"] = False
        fields = perms.get("fields", {})
        for key in list(fields.keys()):
            fields[key] = False
        with self._lock:
            self._conn.execute(
                "UPDATE profiles SET profile_json = ?, revoked = 1, updated_at = ? WHERE user_id = ?",
                (json.dumps(profile), _now_iso(), user_id),
            )
            self._conn.commit()
        return True

    def delete_user_data(self, user_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM profiles WHERE user_id = ?", (user_id,))
            self._conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            self._conn.execute(
                "DELETE FROM agent_conversations WHERE user_a_id = ? OR user_b_id = ?",
                (user_id, user_id),
            )
            self._conn.execute(
                "DELETE FROM introductions WHERE user_a_id = ? OR user_b_id = ?",
                (user_id, user_id),
            )
            self._conn.execute(
                "DELETE FROM safety_reports WHERE reporter_id = ? OR target_id = ?",
                (user_id, user_id),
            )
            self._conn.execute(
                "UPDATE world_sessions SET status = 'ended' WHERE user_a_id = ? OR user_b_id = ?",
                (user_id, user_id),
            )
            self._conn.commit()
            if user_id in DEMO_USERS:
                self.ensure_demo_seed()

    def list_candidates(self, viewer_id: str) -> list[dict[str, Any]]:
        blocked = self.get_blocked_user_ids(viewer_id)
        with self._lock:
            rows = self._conn.execute(
                "SELECT user_id, profile_json FROM profiles WHERE revoked = 0 AND user_id != ?",
                (viewer_id,),
            ).fetchall()
        results: list[dict[str, Any]] = []
        for row in rows:
            if row["user_id"] in blocked:
                continue
            profile = json.loads(row["profile_json"])
            perms = profile.get("sharing_permissions", {})
            if not perms.get("allow_matchmaking", False):
                continue
            results.append(extract_approved_profile(profile))
        return results

    # ------------------------------------------------------------------
    # Safety & Blocking
    # ------------------------------------------------------------------
    def get_blocked_user_ids(self, user_id: str) -> set[str]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT reporter_id, target_id FROM safety_reports
                WHERE action = 'block' AND (reporter_id = ? OR target_id = ?)
                """,
                (user_id, user_id),
            ).fetchall()
        blocked: set[str] = set()
        for row in rows:
            other = row["target_id"] if row["reporter_id"] == user_id else row["reporter_id"]
            blocked.add(other)
        return blocked

    def record_safety_action(
        self, reporter_id: str, target_id: str, action: str, reason: str
    ) -> dict[str, Any]:
        report_id = f"rep_{uuid.uuid4().hex[:10]}"
        created = _now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO safety_reports (report_id, reporter_id, target_id, action, reason, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (report_id, reporter_id, target_id, action, reason, created),
            )
            if action == "block":
                self._conn.execute(
                    """
                    UPDATE world_sessions SET status = 'blocked', updated_at = ?
                    WHERE (user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?)
                    """,
                    (_now_iso(), reporter_id, target_id, target_id, reporter_id),
                )
            self._conn.commit()
        return {
            "report_id": report_id,
            "reporter_id": reporter_id,
            "target_id": target_id,
            "action": action,
            "reason": reason,
            "created_at": created,
        }

    # ------------------------------------------------------------------
    # Agent Conversations & Introductions
    # ------------------------------------------------------------------
    def save_agent_conversation(
        self,
        *,
        user_a_id: str,
        user_b_id: str,
        messages: list[dict[str, Any]],
        mode: str,
        status: str = "completed",
        conv_id: str | None = None,
    ) -> dict[str, Any]:
        cid = conv_id or f"conv_{uuid.uuid4().hex[:10]}"
        created = _now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO agent_conversations (conv_id, user_a_id, user_b_id, messages_json, mode, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(conv_id) DO UPDATE SET
                    messages_json = excluded.messages_json,
                    mode = excluded.mode,
                    status = excluded.status
                """,
                (cid, user_a_id, user_b_id, json.dumps(messages), mode, status, created),
            )
            self._conn.commit()
        return {
            "conv_id": cid,
            "user_a_id": user_a_id,
            "user_b_id": user_b_id,
            "messages": messages,
            "mode": mode,
            "status": status,
            "created_at": created,
        }

    def get_agent_conversation(self, conv_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM agent_conversations WHERE conv_id = ?", (conv_id,)
            ).fetchone()
        if not row:
            return None
        return {
            "conv_id": row["conv_id"],
            "user_a_id": row["user_a_id"],
            "user_b_id": row["user_b_id"],
            "messages": json.loads(row["messages_json"]),
            "mode": row["mode"],
            "status": row["status"],
            "created_at": row["created_at"],
        }

    def list_conversations_for_user(self, user_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM agent_conversations
                WHERE user_a_id = ? OR user_b_id = ?
                ORDER BY rowid DESC LIMIT 20
                """,
                (user_id, user_id),
            ).fetchall()
        return [
            {
                "conv_id": row["conv_id"],
                "user_a_id": row["user_a_id"],
                "user_b_id": row["user_b_id"],
                "messages": json.loads(row["messages_json"]),
                "mode": row["mode"],
                "status": row["status"],
                "created_at": row["created_at"],
            }
            for row in rows
        ]

    def get_latest_conversation_for_user(self, user_id: str) -> dict[str, Any] | None:
        convs = self.list_conversations_for_user(user_id)
        return convs[0] if convs else None

    def create_introduction(
        self,
        *,
        conv_id: str,
        user_a_id: str,
        user_b_id: str,
        recommendation: dict[str, Any],
        mode: str,
    ) -> dict[str, Any]:
        intro_id = f"intro_{uuid.uuid4().hex[:10]}"
        created = _now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO introductions (
                    intro_id, conv_id, user_a_id, user_b_id, recommendation_json,
                    approval_a, approval_b, mode, created_at
                ) VALUES (?, ?, ?, ?, ?, 'pending', 'pending', ?, ?)
                """,
                (
                    intro_id,
                    conv_id,
                    user_a_id,
                    user_b_id,
                    json.dumps(recommendation),
                    mode,
                    created,
                ),
            )
            self._conn.commit()
        return self.get_introduction(intro_id)  # type: ignore[return-value]

    def get_introduction(self, intro_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM introductions WHERE intro_id = ?", (intro_id,)
            ).fetchone()
        if not row:
            return None
        return self._row_to_intro(row)

    def list_introductions_for_user(self, user_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM introductions
                WHERE user_a_id = ? OR user_b_id = ?
                ORDER BY rowid DESC LIMIT 20
                """,
                (user_id, user_id),
            ).fetchall()
        return [self._row_to_intro(r) for r in rows]

    def get_latest_introduction_for_user(self, user_id: str) -> dict[str, Any] | None:
        intros = self.list_introductions_for_user(user_id)
        return intros[0] if intros else None

    def _row_to_intro(self, row: sqlite3.Row) -> dict[str, Any]:
        a_status = row["approval_a"]
        b_status = row["approval_b"]
        return {
            "intro_id": row["intro_id"],
            "conv_id": row["conv_id"],
            "user_a_id": row["user_a_id"],
            "user_b_id": row["user_b_id"],
            "recommendation": json.loads(row["recommendation_json"]),
            "approval_a": a_status,
            "approval_b": b_status,
            "mutual_approved": a_status == "approved" and b_status == "approved",
            "mode": row["mode"],
            "created_at": row["created_at"],
        }

    def set_introduction_approval(
        self, intro_id: str, user_id: str, decision: str
    ) -> dict[str, Any]:
        if decision not in ("approved", "not_now", "declined"):
            raise ValueError("Decision must be approved, not_now, or declined.")
        intro = self.get_introduction(intro_id)
        if not intro:
            raise ValueError("Introduction not found.")
        if user_id == intro["user_a_id"]:
            col = "approval_a"
        elif user_id == intro["user_b_id"]:
            col = "approval_b"
        else:
            raise PermissionError("User is not part of this introduction.")

        with self._lock:
            self._conn.execute(
                f"UPDATE introductions SET {col} = ? WHERE intro_id = ?",
                (decision, intro_id),
            )
            self._conn.commit()
        updated = self.get_introduction(intro_id)
        assert updated is not None
        if updated["mutual_approved"]:
            self.get_or_create_world_session(updated)
        return updated

    # ------------------------------------------------------------------
    # Virtual World & Multiplayer Session State
    # ------------------------------------------------------------------
    def get_or_create_world_session(self, intro: dict[str, Any]) -> dict[str, Any]:
        if not intro.get("mutual_approved"):
            raise PermissionError("Both humans must independently approve before entering Lantern Quay.")

        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM world_sessions WHERE intro_id = ? AND status = 'active'",
                (intro["intro_id"],),
            ).fetchone()
            if row:
                return self._row_to_world(row)

            session_id = f"world_{uuid.uuid4().hex[:10]}"
            user_a = intro["user_a_id"]
            user_b = intro["user_b_id"]
            bowling = _default_bowling_state(user_a, user_b)
            cinema = _default_cinema_state()
            hth = _default_heart_to_heart()
            consent = _default_connection_consent()
            now = _now_iso()
            self._conn.execute(
                """
                INSERT INTO world_sessions (
                    session_id, intro_id, user_a_id, user_b_id, location, current_game,
                    bowling_state_json, cinema_state_json, completed_activities_json,
                    heart_to_heart_json, connection_consent_json, status, updated_at
                ) VALUES (?, ?, ?, ?, 'quay', 'map', ?, ?, '[]', ?, ?, 'active', ?)
                """,
                (
                    session_id,
                    intro["intro_id"],
                    user_a,
                    user_b,
                    json.dumps(bowling),
                    json.dumps(cinema),
                    json.dumps(hth),
                    json.dumps(consent),
                    now,
                ),
            )
            self._conn.commit()
            created = self._conn.execute(
                "SELECT * FROM world_sessions WHERE session_id = ?", (session_id,)
            ).fetchone()
            assert created is not None
            return self._row_to_world(created)

    def get_world_session(self, session_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM world_sessions WHERE session_id = ?", (session_id,)
            ).fetchone()
        return self._row_to_world(row) if row else None

    def get_active_world_for_user(self, user_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT * FROM world_sessions
                WHERE (user_a_id = ? OR user_b_id = ?) AND status = 'active'
                ORDER BY updated_at DESC LIMIT 1
                """,
                (user_id, user_id),
            ).fetchone()
        return self._row_to_world(row) if row else None

    def _row_to_world(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "session_id": row["session_id"],
            "intro_id": row["intro_id"],
            "user_a_id": row["user_a_id"],
            "user_b_id": row["user_b_id"],
            "location": row["location"],
            "current_game": row["current_game"],
            "bowling_state": json.loads(row["bowling_state_json"]),
            "cinema_state": json.loads(row["cinema_state_json"]),
            "completed_activities": json.loads(row["completed_activities_json"]),
            "heart_to_heart": json.loads(row["heart_to_heart_json"]),
            "connection_consent": json.loads(row["connection_consent_json"]),
            "status": row["status"],
            "updated_at": row["updated_at"],
        }

    def update_world_session(self, session: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._conn.execute(
                """
                UPDATE world_sessions SET
                    location = ?,
                    current_game = ?,
                    bowling_state_json = ?,
                    cinema_state_json = ?,
                    completed_activities_json = ?,
                    heart_to_heart_json = ?,
                    connection_consent_json = ?,
                    status = ?,
                    updated_at = ?
                WHERE session_id = ?
                """,
                (
                    session["location"],
                    session["current_game"],
                    json.dumps(session["bowling_state"]),
                    json.dumps(session["cinema_state"]),
                    json.dumps(session["completed_activities"]),
                    json.dumps(session["heart_to_heart"]),
                    json.dumps(session["connection_consent"]),
                    session["status"],
                    _now_iso(),
                    session["session_id"],
                ),
            )
            self._conn.commit()
        refreshed = self.get_world_session(session["session_id"])
        assert refreshed is not None
        return refreshed

    def redact_world_for_viewer(
        self, session: dict[str, Any], viewer_id: str, threshold: int
    ) -> dict[str, Any]:
        """Hide secret cinema picks before both lock and hide contact cards until mutual consent."""
        view = copy.deepcopy(session)
        cinema = view["cinema_state"]
        if not cinema.get("revealed", False):
            sanitized_picks: dict[str, Any] = {}
            for uid, pdata in cinema.get("picks", {}).items():
                if uid == viewer_id:
                    sanitized_picks[uid] = pdata
                else:
                    sanitized_picks[uid] = {
                        "locked": bool(pdata.get("locked", False)),
                        "movie_id": None,
                    }
            cinema["picks"] = sanitized_picks

        consent = view["connection_consent"]
        if not consent.get("contact_exchange_unlocked", False):
            cards = consent.get("contact_cards", {})
            consent["contact_cards"] = (
                {viewer_id: cards[viewer_id]} if viewer_id in cards else {}
            )

        completed_count = len(view.get("completed_activities", []))
        view["adventure_progress"] = {
            "completed": completed_count,
            "threshold": threshold,
            "heart_to_heart_unlocked": completed_count >= threshold,
        }
        return view
