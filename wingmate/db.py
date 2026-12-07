"""SQLite persistence and server-authorised session state for Wingmate."""

from __future__ import annotations

import copy
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import threading
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .mini_games import (
    CONSTELLATIONS,
    COTTAGE_PUZZLES,
    default_extra_state,
    ensure_extra_state,
)
from .schemas import extract_approved_profile, validate_and_normalize_profile
from .seed_data import CINEMA_ROUNDS, DEMO_USERS
from .social_auth import Identity

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _hash_password(password: str, salt_hex: str | None = None) -> tuple[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return salt.hex(), dk.hex()


def _verify_password(password: str, salt_hex: str, expected_hash: str) -> bool:
    _, actual_hash = _hash_password(password, salt_hex=salt_hex)
    return hmac.compare_digest(actual_hash, expected_hash)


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
                CREATE TABLE IF NOT EXISTS users (
                    user_id TEXT PRIMARY KEY,
                    email TEXT UNIQUE NOT NULL,
                    display_name TEXT NOT NULL,
                    password_salt TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    age_confirmed INTEGER NOT NULL DEFAULT 1,
                    is_demo INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS profiles (
                    user_id TEXT PRIMARY KEY,
                    profile_json TEXT NOT NULL,
                    revoked INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS profile_drafts (
                    user_id TEXT PRIMARY KEY,
                    draft_id TEXT NOT NULL,
                    draft_json TEXT NOT NULL,
                    received_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS social_identities (
                    issuer TEXT NOT NULL,
                    client_id TEXT NOT NULL,
                    subject TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    user_id TEXT NOT NULL,
                    PRIMARY KEY (issuer, client_id, subject),
                    UNIQUE (issuer, client_id, user_id)
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    client_name TEXT NOT NULL,
                    auth_method TEXT NOT NULL DEFAULT 'manual_token',
                    verified_at TEXT NOT NULL DEFAULT '',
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
                    extra_state_json TEXT NOT NULL DEFAULT '{}',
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

                CREATE TABLE IF NOT EXISTS oauth_clients (
                    client_id TEXT PRIMARY KEY,
                    client_name TEXT NOT NULL,
                    redirect_uris_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS oauth_codes (
                    code TEXT PRIMARY KEY,
                    client_id TEXT NOT NULL,
                    user_id TEXT NOT NULL,
                    redirect_uri TEXT NOT NULL,
                    code_challenge TEXT NOT NULL,
                    code_challenge_method TEXT NOT NULL,
                    scope TEXT NOT NULL,
                    resource TEXT NOT NULL,
                    expires_at REAL NOT NULL
                );
                """
            )
            cols = {
                r["name"]
                for r in cur.execute("PRAGMA table_info(world_sessions)").fetchall()
            }
            if "extra_state_json" not in cols:
                cur.execute(
                    "ALTER TABLE world_sessions ADD COLUMN extra_state_json TEXT NOT NULL DEFAULT '{}'"
                )
            sess_cols = {
                r["name"]
                for r in cur.execute("PRAGMA table_info(sessions)").fetchall()
            }
            if "auth_method" not in sess_cols:
                cur.execute(
                    "ALTER TABLE sessions ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'manual_token'"
                )
            if "verified_at" not in sess_cols:
                cur.execute(
                    "ALTER TABLE sessions ADD COLUMN verified_at TEXT NOT NULL DEFAULT ''"
                )
            self._conn.commit()

    def ensure_demo_seed(self) -> None:
        demo_emails = {
            "user_a": "maya@wingmate.demo",
            "user_b": "liam@wingmate.demo",
            "user_c": "noah@wingmate.demo",
            "user_d": "sora@wingmate.demo",
            "user_e": "kai@wingmate.demo",
        }
        with self._lock:
            for user_id, profile in DEMO_USERS.items():
                email = demo_emails.get(user_id, f"{user_id}@wingmate.demo")
                urow = self._conn.execute(
                    "SELECT user_id FROM users WHERE user_id = ?", (user_id,)
                ).fetchone()
                if not urow:
                    salt_hex, hash_hex = _hash_password("wingmate123")
                    self._conn.execute(
                        """
                        INSERT INTO users (
                            user_id, email, display_name, password_salt, password_hash,
                            age_confirmed, is_demo, created_at
                        ) VALUES (?, ?, ?, ?, ?, 1, 1, ?)
                        """,
                        (
                            user_id,
                            email,
                            profile.get("display_name", user_id),
                            salt_hex,
                            hash_hex,
                            _now_iso(),
                        ),
                    )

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
    # Accounts, Sessions & Auth
    # ------------------------------------------------------------------
    def register_user(
        self,
        *,
        email: str,
        password: str,
        display_name: str,
        age_confirmed: bool = True,
        avatar_emoji: str = "🦋",
    ) -> dict[str, Any]:
        clean_email = str(email or "").strip().lower()
        clean_name = str(display_name or "").strip()[:60]
        if not EMAIL_RE.match(clean_email):
            raise ValueError("Please enter a valid email address.")
        if len(str(password or "")) < 6:
            raise ValueError("Password must be at least 6 characters.")
        if not clean_name:
            raise ValueError("Display name or nickname is required.")
        if not age_confirmed:
            raise ValueError("You must confirm you are 18 or older.")

        user_id = f"usr_{uuid.uuid4().hex[:10]}"
        salt_hex, hash_hex = _hash_password(password)
        created = _now_iso()

        starter_profile = {
            "user_id": user_id,
            "display_name": clean_name,
            "avatar_emoji": str(avatar_emoji or "🦋").strip()[:8] or "🦋",
            "avatar_color": "#FF786B",
            "age_eligibility_confirmed": True,
            "relationship_intentions": "Looking to connect naturally through shared activities.",
            "interests": [],
            "hobbies": [],
            "intellectual_interests": [],
            "preferred_shared_activities": ["Bowling Together", "Cosy Cinema"],
            "lifestyle_preferences": [],
            "communication_preferences": [],
            "personal_values": [],
            "explicit_relationship_preferences": [],
            "user_defined_boundaries": ["Keep contact details private until mutual trust builds"],
            "dealbreakers": [],
            "unknown_or_unconfirmed": ["In-person conversational chemistry"],
            "information_provenance": {
                "display_name": "approved",
                "relationship_intentions": "approved",
                "preferred_shared_activities": "approved",
                "user_defined_boundaries": "approved",
            },
            "sharing_permissions": {
                "allow_matchmaking": True,
                "allow_agent_conversations": True,
                "allow_virtual_world": True,
                "fields": {
                    "display_name": True,
                    "relationship_intentions": True,
                    "preferred_shared_activities": True,
                    "user_defined_boundaries": True,
                },
            },
            "source_provider": "wingmate_account",
            "is_demo_persona": False,
        }

        with self._lock:
            existing = self._conn.execute(
                "SELECT user_id FROM users WHERE email = ?", (clean_email,)
            ).fetchone()
            if existing:
                raise ValueError("An account with this email already exists. Please sign in.")
            self._conn.execute(
                """
                INSERT INTO users (
                    user_id, email, display_name, password_salt, password_hash,
                    age_confirmed, is_demo, created_at
                ) VALUES (?, ?, ?, ?, ?, 1, 0, ?)
                """,
                (user_id, clean_email, clean_name, salt_hex, hash_hex, created),
            )
            self._conn.execute(
                """
                INSERT INTO profiles (user_id, profile_json, revoked, updated_at)
                VALUES (?, ?, 0, ?)
                """,
                (user_id, json.dumps(starter_profile), created),
            )
            self._conn.commit()

        return {
            "user_id": user_id,
            "email": clean_email,
            "display_name": clean_name,
            "is_demo": False,
            "created_at": created,
        }

    def authenticate_user(self, email: str, password: str) -> dict[str, Any]:
        clean_email = str(email or "").strip().lower()
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM users WHERE email = ?", (clean_email,)
            ).fetchone()
        if not row or not row["password_hash"] or not _verify_password(
            str(password or ""), row["password_salt"], row["password_hash"]
        ):
            raise PermissionError("Invalid email or password.")
        return {
            "user_id": row["user_id"],
            "email": row["email"],
            "display_name": row["display_name"],
            "is_demo": bool(row["is_demo"]),
            "created_at": row["created_at"],
        }

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT user_id, email, display_name, is_demo, created_at FROM users WHERE user_id = ?",
                (user_id,),
            ).fetchone()
        if not row:
            return None
        return {
            "user_id": row["user_id"],
            "email": row["email"],
            "display_name": row["display_name"],
            "is_demo": bool(row["is_demo"]),
            "created_at": row["created_at"],
        }

    def get_social_user(self, identity: Identity) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT user_id FROM social_identities WHERE issuer = ? AND client_id = ? AND subject = ?",
                (identity.issuer, identity.client_id, identity.subject),
            ).fetchone()
            return self.get_user_by_id(row["user_id"]) if row else None

    def get_social_providers(self, user_id: str) -> list[str]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT DISTINCT provider FROM social_identities WHERE user_id = ?", (user_id,),
            ).fetchall()
        return [row["provider"] for row in rows]

    def email_in_use(self, email: str) -> bool:
        with self._lock:
            return self._conn.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone() is not None

    def _insert_social_identity(self, identity: Identity, user_id: str) -> None:
        try:
            self._conn.execute(
                "INSERT INTO social_identities (issuer, client_id, subject, provider, user_id) VALUES (?, ?, ?, ?, ?)",
                (identity.issuer, identity.client_id, identity.subject, identity.provider, user_id),
            )
        except sqlite3.IntegrityError as exc:
            raise ValueError("This account already has a sign-in link for that provider.") from exc

    def link_social_user(self, identity: Identity, user_id: str) -> dict[str, Any]:
        with self._lock, self._conn:
            user = self.get_user_by_id(user_id)
            if not user or user["is_demo"] or user["email"] != identity.email:
                raise PermissionError("Choose the provider account that matches your Wingmate email.")
            linked = self.get_social_user(identity)
            if linked and linked["user_id"] != user_id:
                raise PermissionError("This sign-in is already linked to another Wingmate account.")
            if not linked:
                self._insert_social_identity(identity, user_id)
        return user

    def register_social_user(self, identity: Identity, display_name: str, age_confirmed: bool) -> dict[str, Any]:
        if len(identity.email) > 254 or not EMAIL_RE.fullmatch(identity.email):
            raise ValueError("The provider must supply a verified email address.")
        user_id = f"usr_{uuid.uuid4().hex[:10]}"
        profile, _ = validate_and_normalize_profile(
            {
                "display_name": display_name,
                "age_eligibility_confirmed": age_confirmed,
                "information_provenance": {"display_name": "explicit"},
                "sharing_permissions": {
                    "allow_matchmaking": False, "allow_agent_conversations": False, "allow_virtual_world": False,
                },
                "source_provider": "social_account",
            },
            user_id=user_id,
        )
        created = _now_iso()
        with self._lock, self._conn:
            if self.email_in_use(identity.email) or self.get_social_user(identity):
                raise ValueError("A Wingmate account already exists. Sign in the original way and link the provider in Profile.")
            self._conn.execute(
                """
                INSERT INTO users (
                    user_id, email, display_name, password_salt, password_hash,
                    age_confirmed, is_demo, created_at
                ) VALUES (?, ?, ?, '', '', 1, 0, ?)
                """,
                (user_id, identity.email, profile["display_name"], created),
            )
            self._conn.execute(
                "INSERT INTO profiles (user_id, profile_json, revoked, updated_at) VALUES (?, ?, 0, ?)",
                (user_id, json.dumps(profile), created),
            )
            self._insert_social_identity(identity, user_id)
        return {
            "user_id": user_id, "email": identity.email, "display_name": profile["display_name"],
            "is_demo": False, "created_at": created,
        }

    def delete_session(self, token: str) -> bool:
        if not token:
            return False
        with self._lock:
            cur = self._conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
            self._conn.commit()
        return cur.rowcount > 0

    def get_db_stats(self) -> dict[str, Any]:
        with self._lock:
            tables = (
                "users",
                "profiles",
                "sessions",
                "agent_conversations",
                "introductions",
                "world_sessions",
            )
            counts = {
                t: int(self._conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0])
                for t in tables
            }
        return {
            "engine": "SQLite (WAL)",
            "file": self.db_path.name,
            "counts": counts,
        }
    @staticmethod
    def _token_id(token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()[:16]

    @staticmethod
    def _mask_token(token: str) -> str:
        suffix = token[-4:] if len(token) >= 4 else "••••"
        return f"••••••••{suffix}"

    def create_session(
        self,
        user_id: str,
        provider: str = "web_demo",
        client_name: str = "Wingmate Web",
        auth_method: str = "manual_token",
    ) -> dict[str, Any]:
        token = f"wm_{secrets.token_urlsafe(24)}"
        created = _now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO sessions (token, user_id, provider, client_name, auth_method, verified_at, created_at)
                VALUES (?, ?, ?, ?, ?, '', ?)
                """,
                (token, user_id, provider, client_name, auth_method, created),
            )
            self._conn.commit()
        return {
            "token": token,
            "token_id": self._token_id(token),
            "token_preview": self._mask_token(token),
            "user_id": user_id,
            "provider": provider,
            "client_name": client_name,
            "auth_method": auth_method,
            "verified_at": "",
            "created_at": created,
        }

    def get_session_by_token(self, token: str) -> dict[str, Any] | None:
        if not token:
            return None
        with self._lock:
            row = self._conn.execute(
                """
                SELECT token, user_id, provider, client_name, auth_method, verified_at, created_at
                FROM sessions WHERE token = ?
                """,
                (token,),
            ).fetchone()
        return dict(row) if row else None

    def get_latest_provider_session(
        self, user_id: str, provider: str, auth_method: str | None = None
    ) -> dict[str, Any] | None:
        with self._lock:
            if auth_method:
                row = self._conn.execute(
                    """
                    SELECT token, user_id, provider, client_name, auth_method, verified_at, created_at
                    FROM sessions
                    WHERE user_id = ? AND provider = ? AND auth_method = ?
                    ORDER BY created_at DESC
                    LIMIT 1
                    """,
                    (user_id, provider, auth_method),
                ).fetchone()
            else:
                row = self._conn.execute(
                    """
                    SELECT token, user_id, provider, client_name, auth_method, verified_at, created_at
                    FROM sessions
                    WHERE user_id = ? AND provider = ?
                    ORDER BY created_at DESC
                    LIMIT 1
                    """,
                    (user_id, provider),
                ).fetchone()
        return dict(row) if row else None

    def mark_session_verified(self, token: str) -> str:
        ts = _now_iso()
        with self._lock:
            self._conn.execute(
                "UPDATE sessions SET verified_at = ? WHERE token = ?",
                (ts, token),
            )
            self._conn.commit()
        return ts

    def get_connected_providers(self, user_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT token, provider, client_name, auth_method, verified_at, created_at
                FROM sessions
                WHERE user_id = ? AND provider NOT IN ('web_demo', 'web_auth')
                ORDER BY created_at DESC
                """,
                (user_id,),
            ).fetchall()
        return [
            {
                "provider": r["provider"],
                "client_name": r["client_name"],
                "auth_method": r["auth_method"] or "manual_token",
                "verified_at": r["verified_at"] or "",
                "is_verified": bool(r["verified_at"]),
                "created_at": r["created_at"],
                "token_id": self._token_id(r["token"]),
                "token_preview": self._mask_token(r["token"]),
            }
            for r in rows
        ]

    def revoke_mcp_token_by_prefix(self, user_id: str, token_prefix: str) -> bool:
        if not token_prefix:
            return False
        with self._lock:
            cur = self._conn.execute(
                """
                DELETE FROM sessions
                WHERE user_id = ? AND provider NOT IN ('web_demo', 'web_auth') AND token LIKE ?
                """,
                (user_id, f"{token_prefix}%"),
            )
            self._conn.commit()
        return cur.rowcount > 0

    def revoke_mcp_token_by_id(self, user_id: str, token_id: str) -> bool:
        if not token_id:
            return False
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT token FROM sessions
                WHERE user_id = ? AND provider NOT IN ('web_demo', 'web_auth')
                """,
                (user_id,),
            ).fetchall()
            for r in rows:
                if self._token_id(r["token"]) == token_id:
                    self._conn.execute("DELETE FROM sessions WHERE token = ?", (r["token"],))
                    self._conn.commit()
                    return True
        return False

    def revoke_provider_sessions(self, user_id: str, provider: str) -> int:
        if not provider:
            return 0
        with self._lock:
            cur = self._conn.execute(
                """
                DELETE FROM sessions
                WHERE user_id = ? AND provider = ? AND provider NOT IN ('web_demo', 'web_auth')
                """,
                (user_id, provider),
            )
            self._conn.commit()
        return int(cur.rowcount)

    # ------------------------------------------------------------------
    # OAuth 2.1 Clients & Authorization Codes (for ChatGPT / Remote MCP)
    # ------------------------------------------------------------------
    def register_oauth_client(
        self, *, client_name: str, redirect_uris: list[str]
    ) -> dict[str, Any]:
        client_id = f"wmc_{secrets.token_urlsafe(16)}"
        created = _now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO oauth_clients (client_id, client_name, redirect_uris_json, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (client_id, client_name[:80], json.dumps(redirect_uris), created),
            )
            self._conn.commit()
        return {
            "client_id": client_id,
            "client_name": client_name[:80],
            "redirect_uris": redirect_uris,
            "grant_types": ["authorization_code"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
            "created_at": created,
        }

    def get_oauth_client(self, client_id: str) -> dict[str, Any] | None:
        if not client_id:
            return None
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM oauth_clients WHERE client_id = ?", (client_id,)
            ).fetchone()
        if not row:
            return None
        return {
            "client_id": row["client_id"],
            "client_name": row["client_name"],
            "redirect_uris": json.loads(row["redirect_uris_json"]),
            "created_at": row["created_at"],
        }

    def create_oauth_code(
        self,
        *,
        client_id: str,
        user_id: str,
        redirect_uri: str,
        code_challenge: str,
        code_challenge_method: str,
        scope: str,
        resource: str,
        ttl_seconds: int = 300,
    ) -> str:
        code = f"wmauth_{secrets.token_urlsafe(24)}"
        expires_at = time.time() + ttl_seconds
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO oauth_codes (
                    code, client_id, user_id, redirect_uri, code_challenge,
                    code_challenge_method, scope, resource, expires_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    code,
                    client_id,
                    user_id,
                    redirect_uri,
                    code_challenge,
                    code_challenge_method,
                    scope,
                    resource,
                    expires_at,
                ),
            )
            self._conn.commit()
        return code

    def consume_oauth_code(self, code: str) -> dict[str, Any] | None:
        if not code:
            return None
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM oauth_codes WHERE code = ?", (code,)
            ).fetchone()
            self._conn.execute("DELETE FROM oauth_codes WHERE code = ?", (code,))
            self._conn.commit()
        if not row:
            return None
        if float(row["expires_at"]) < time.time():
            return None
        return dict(row)

    # ------------------------------------------------------------------
    # Profiles & Permissions
    # ------------------------------------------------------------------
    def save_profile_draft(
        self, user_id: str, fields: dict[str, Any], warnings: list[str]
    ) -> dict[str, str]:
        data = json.dumps({"fields": fields, "warnings": warnings}, sort_keys=True)
        with self._lock:
            prior = self._conn.execute(
                "SELECT draft_id, draft_json, received_at FROM profile_drafts WHERE user_id = ?",
                (user_id,),
            ).fetchone()
            if prior and prior["draft_json"] == data:
                return {"draft_id": prior["draft_id"], "received_at": prior["received_at"]}
            draft_id, received_at = uuid.uuid4().hex, _now_iso()
            self._conn.execute(
                """
                INSERT INTO profile_drafts (user_id, draft_id, draft_json, received_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    draft_id = excluded.draft_id,
                    draft_json = excluded.draft_json,
                    received_at = excluded.received_at
                """,
                (user_id, draft_id, data, received_at),
            )
            self._conn.commit()
        return {"draft_id": draft_id, "received_at": received_at}

    def get_profile_draft(self, user_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT draft_id, draft_json, received_at FROM profile_drafts WHERE user_id = ?",
                (user_id,),
            ).fetchone()
        if row is None:
            return None
        return {**json.loads(row["draft_json"]), "draft_id": row["draft_id"], "received_at": row["received_at"]}

    def discard_profile_draft(self, user_id: str, draft_id: str) -> bool:
        with self._lock:
            result = self._conn.execute(
                "DELETE FROM profile_drafts WHERE user_id = ? AND draft_id = ?", (user_id, draft_id)
            )
            self._conn.commit()
            return result.rowcount == 1

    def save_profile(self, profile: dict[str, Any], *, draft_id: str = "") -> dict[str, Any]:
        user_id = profile["user_id"]
        with self._lock, self._conn:
            if draft_id:
                removed = self._conn.execute(
                    "DELETE FROM profile_drafts WHERE user_id = ? AND draft_id = ?", (user_id, draft_id)
                )
                if removed.rowcount != 1:
                    raise ValueError("This draft has changed. Open the latest draft before saving.")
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
            self._conn.execute("DELETE FROM profile_drafts WHERE user_id = ?", (user_id,))
            self._conn.execute("DELETE FROM social_identities WHERE user_id = ?", (user_id,))
            self._conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            if user_id not in DEMO_USERS:
                self._conn.execute("DELETE FROM users WHERE user_id = ?", (user_id,))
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
            extra = default_extra_state(user_a, user_b)
            now = _now_iso()
            self._conn.execute(
                """
                INSERT INTO world_sessions (
                    session_id, intro_id, user_a_id, user_b_id, location, current_game,
                    bowling_state_json, cinema_state_json, completed_activities_json,
                    heart_to_heart_json, connection_consent_json, extra_state_json, status, updated_at
                ) VALUES (?, ?, ?, ?, 'quay', 'map', ?, ?, '[]', ?, ?, ?, 'active', ?)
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
                    json.dumps(extra),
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

    def list_world_sessions_for_user(self, user_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM world_sessions
                WHERE (user_a_id = ? OR user_b_id = ?) AND status != 'blocked'
                ORDER BY updated_at DESC LIMIT 30
                """,
                (user_id, user_id),
            ).fetchall()
        return [self._row_to_world(r) for r in rows]

    def _row_to_world(self, row: sqlite3.Row) -> dict[str, Any]:
        raw_extra = row["extra_state_json"] if "extra_state_json" in row.keys() else "{}"
        parsed_extra = json.loads(raw_extra) if raw_extra else {}
        session = {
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
            "extra_state": parsed_extra,
            "status": row["status"],
            "updated_at": row["updated_at"],
        }
        ensure_extra_state(session)
        return session

    def update_shared_visit(
        self,
        session_id: str,
        actor: str,
        apply: Callable[[dict[str, Any]], dict[str, Any]],
    ) -> dict[str, Any]:
        """Apply a participant's choice while holding the lock for the read and write."""
        with self._lock:
            session = self.get_world_session(session_id)
            if not session or session["status"] != "active" or actor not in (
                session["user_a_id"], session["user_b_id"],
            ):
                raise PermissionError("Session not accessible.")
            return self.update_world_session(apply(session))

    def update_world_session(self, session: dict[str, Any]) -> dict[str, Any]:
        ensure_extra_state(session)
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
                    extra_state_json = ?,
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
                    json.dumps(session["extra_state"]),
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
            consent["choices"] = {
                uid: choice for uid, choice in consent.get("choices", {}).items()
                if uid == viewer_id or choice != "request_contact_exchange"
            }

        completed_count = len(view.get("completed_activities", []))
        view["adventure_progress"] = {
            "completed": completed_count,
            "threshold": threshold,
            "heart_to_heart_unlocked": completed_count >= threshold,
        }

        # Attach current round clues for Stargazer Hill & Puzzle Cottage
        extra = ensure_extra_state(view)
        mg = extra["mini_games"]
        sg = mg["stargazer"]
        cur_const = CONSTELLATIONS[min(sg["round"], len(CONSTELLATIONS) - 1)]
        sg["current_constellation"] = {
            "name": cur_const["name"],
            "options": cur_const["options"],
            "steps_total": len(cur_const["sequence"]),
            "clue_a": cur_const["clue_a"],
            "clue_b": cur_const["clue_b"],
        }
        pz = mg["puzzle"]
        cur_puz = COTTAGE_PUZZLES[min(pz["round"], len(COTTAGE_PUZZLES) - 1)]
        pz["current_puzzle"] = {
            "title": cur_puz["title"],
            "options": cur_puz["options"],
            "clue_a": cur_puz["clue_a"],
            "clue_b": cur_puz["clue_b"],
        }
        return view
