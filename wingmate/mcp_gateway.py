"""Wingmate Layer 2: MCP-compatible interoperability gateway."""

from __future__ import annotations

from typing import Any

from .config import Settings
from .db import WingmateDB
from .gemini_orchestrator import WingmateOrchestrator
from .oauth import DRAFT_SCOPE
from .schemas import extract_approved_profile, sanitize_list, sanitize_text, validate_and_normalize_profile

PROFILE_DRAFT_LISTS = (
    "interests", "hobbies", "personal_values", "preferred_shared_activities",
    "user_defined_boundaries",
)
PROFILE_DRAFT_TOOL: dict[str, Any] = {
    "name": "save_profile_draft",
    "description": (
        "Send a private Wingmate profile draft after the person sees it and asks to send it. "
        "Summarize only details the person has shared and wants in the draft. Leave uncertain fields blank. "
        "Do not send chat logs, quotes, contact details, medical or financial details, or inferred deal-breakers. "
        "Submitting replaces the pending draft. The person reviews and approves fields in Wingmate's My AI screen."
    ),
    "annotations": {
        "readOnlyHint": False, "destructiveHint": True, "idempotentHint": True, "openWorldHint": False,
    },
    "inputSchema": {
        "type": "object",
        "properties": {
            "profile": {
                "type": "object",
                "properties": {
                    "relationship_intentions": {"type": "string", "maxLength": 180},
                    **{
                        field: {"type": "array", "items": {"type": "string", "maxLength": 120}, "maxItems": 12}
                        for field in PROFILE_DRAFT_LISTS
                    },
                },
                "minProperties": 1,
                "additionalProperties": False,
            },
        },
        "required": ["profile"],
        "additionalProperties": False,
    },
}
_PROFILE_WRITE_TOOLS = {"register_wingmate", "publish_approved_profile", "update_approved_profile"}


def _is_chatgpt_oauth(session: dict[str, Any] | None) -> bool:
    return bool(session and session["provider"] == "chatgpt" and session["auth_method"] == "oauth")

MCP_TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": "register_wingmate",
        "description": "Register or authenticate an external AI assistant session and return a scoped bearer token.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
                "provider": {"type": "string", "enum": ["chatgpt", "gemini", "claude", "other"]},
                "client_name": {"type": "string"},
            },
            "required": ["user_id", "provider"],
        },
    },
    {
        "name": "get_sharing_permissions",
        "description": "Read the user's current field-level sharing permissions and provenance flags.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "publish_approved_profile",
        "description": "Publish a user-reviewed and approved Wingmate profile (never raw chat history).",
        "inputSchema": {"type": "object", "properties": {"profile": {"type": "object"}}, "required": ["profile"]},
    },
    {
        "name": "update_approved_profile",
        "description": "Update approved fields or sharing permissions on the authenticated user's profile.",
        "inputSchema": {"type": "object", "properties": {"profile": {"type": "object"}}, "required": ["profile"]},
    },
    {
        "name": "find_candidates",
        "description": "List eligible candidates exposing ONLY explicitly approved fields.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "start_agent_conversation",
        "description": "Start a bounded AI-to-AI conversation with a candidate.",
        "inputSchema": {
            "type": "object",
            "properties": {"candidate_user_id": {"type": "string"}, "max_turns": {"type": "integer"}},
            "required": ["candidate_user_id"],
        },
    },
    {
        "name": "send_agent_message",
        "description": "Append an authorised message from the authenticated user's representative AI.",
        "inputSchema": {
            "type": "object",
            "properties": {"conv_id": {"type": "string"}, "text": {"type": "string"}},
            "required": ["conv_id", "text"],
        },
    },
    {
        "name": "get_agent_messages",
        "description": "Retrieve messages for a conversation involving the authenticated user.",
        "inputSchema": {
            "type": "object",
            "properties": {"conv_id": {"type": "string"}},
            "required": ["conv_id"],
        },
    },
    {
        "name": "get_introduction_recommendation",
        "description": "Retrieve the explainable introduction recommendation for the authenticated user.",
        "inputSchema": {
            "type": "object",
            "properties": {"intro_id": {"type": "string"}},
        },
    },
    {
        "name": "approve_introduction",
        "description": "Record independent human approval for an introduction.",
        "inputSchema": {
            "type": "object",
            "properties": {"intro_id": {"type": "string"}},
            "required": ["intro_id"],
        },
    },
    {
        "name": "decline_introduction",
        "description": "Decline or postpone ('not_now') an introduction.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "intro_id": {"type": "string"},
                "decision": {"type": "string", "enum": ["declined", "not_now"]},
            },
            "required": ["intro_id"],
        },
    },
    {
        "name": "revoke_permissions",
        "description": "Immediately revoke all sharing permissions for the authenticated user.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "join_virtual_world",
        "description": "Join Lantern Quay once both participants have independently approved the introduction.",
        "inputSchema": {
            "type": "object",
            "properties": {"intro_id": {"type": "string"}},
            "required": ["intro_id"],
        },
    },
]


class MCPGateway:
    """Server-side authorised handler for Wingmate MCP JSON-RPC requests."""

    def __init__(self, db: WingmateDB, orchestrator: WingmateOrchestrator, settings: Settings) -> None:
        self.db = db
        self.orchestrator = orchestrator
        self.settings = settings

    def handle_jsonrpc(
        self, payload: dict[str, Any], auth_token: str | None = None
    ) -> dict[str, Any] | None:
        req_id = payload.get("id")
        method = payload.get("method", "")
        params = payload.get("params") or {}
        if not isinstance(method, str) or not isinstance(params, dict):
            return self._err(req_id, -32600, "Invalid MCP request.")

        # MCP JSON-RPC notifications (no id) require no JSON-RPC response body
        if method.startswith("notifications/") and req_id is None:
            return None

        try:
            if method == "initialize":
                client_ver = str(params.get("protocolVersion") or "2024-11-05")
                return self._ok(
                    req_id,
                    {
                        "protocolVersion": client_ver,
                        "serverInfo": {"name": "wingmate-mcp", "version": "0.2.0"},
                        "capabilities": {"tools": {"listChanged": False}},
                    },
                )
            if method == "ping":
                return self._ok(req_id, {})
            if method == "tools/list":
                if self.settings.mcp_draft_connector:
                    security = [{"type": "oauth2", "scopes": [DRAFT_SCOPE]}]
                    tool = {**PROFILE_DRAFT_TOOL, "securitySchemes": security, "_meta": {"securitySchemes": security}}
                    return self._ok(req_id, {"tools": [tool]})
                session = self.db.get_session_by_token(auth_token or "")
                tools = MCP_TOOL_DEFINITIONS
                if _is_chatgpt_oauth(session):
                    tools = [PROFILE_DRAFT_TOOL, *(tool for tool in tools if tool["name"] not in _PROFILE_WRITE_TOOLS)]
                return self._ok(req_id, {"tools": tools})
            if method == "tools/call":
                tool_name = params.get("name", "")
                args = params.get("arguments") or {}
                token = auth_token or args.get("auth_token") or (params.get("_meta") or {}).get("auth_token")
                result = self.call_tool(tool_name, args, token)
                return self._ok(
                    req_id,
                    {
                        "content": [{"type": "text", "text": result_json} for result_json in [self._dump(result)]],
                        "structuredContent": result,
                    },
                )
            return self._err(req_id, -32601, f"Unsupported MCP method: {method}")
        except PermissionError as exc:
            return self._err(req_id, -32001, str(exc))
        except ValueError as exc:
            return self._err(req_id, -32602, str(exc))
        except Exception as exc:
            return self._err(req_id, -32000, str(exc))

    def _dump(self, data: Any) -> str:
        import json
        return json.dumps(data, ensure_ascii=False, indent=2)

    def _ok(self, req_id: Any, result: Any) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": req_id, "result": result}

    def _err(self, req_id: Any, code: int, message: str) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}

    def _require_session(self, auth_token: str | None) -> dict[str, Any]:
        session = self.db.get_session_by_token(auth_token or "")
        if not session:
            raise PermissionError("Authentication required. Call register_wingmate or supply a valid bearer token.")
        return session

    def call_tool(self, name: str, args: dict[str, Any], auth_token: str | None) -> dict[str, Any]:
        if self.settings.mcp_draft_connector:
            if name != PROFILE_DRAFT_TOOL["name"]:
                raise PermissionError("This connector only accepts a private profile draft.")
            user_id = self.db.get_draft_connector_user(auth_token or "", f"{self.settings.public_base_url}/mcp")
            if not user_id:
                raise PermissionError("Sign in to Wingmate to send your private draft.")
            return self._save_profile_draft(user_id, args)
        session = self.db.get_session_by_token(auth_token or "")
        if name in _PROFILE_WRITE_TOOLS and _is_chatgpt_oauth(session):
            raise PermissionError("Use save_profile_draft, then review and approve fields in Wingmate.")

        if name == "register_wingmate":
            user_id = str(args.get("user_id", "")).strip()
            provider = str(args.get("provider", "other")).strip().lower()
            client_name = str(args.get("client_name", provider.title())).strip() or provider.title()
            if not user_id:
                raise ValueError("user_id is required.")
            user = self.db.get_user_by_id(user_id)
            if not user or (not user["is_demo"] and (not session or session["user_id"] != user_id)):
                raise PermissionError("Sign in as this Wingmate account before registering a client.")
            if provider not in ("chatgpt", "gemini", "claude", "other"):
                provider = "other"
            session = self.db.create_session(user_id=user_id, provider=provider, client_name=client_name)
            return {"status": "authenticated", "session": session}

        session = session or self._require_session(auth_token)
        user_id = session["user_id"]

        if name == "save_profile_draft":
            if not _is_chatgpt_oauth(session):
                raise PermissionError("Connect Wingmate through ChatGPT and sign in to save a private draft.")
            return self._save_profile_draft(user_id, args)

        if name == "get_sharing_permissions":
            profile = self.db.get_profile(user_id, include_revoked=True)
            if not profile:
                return {"user_id": user_id, "profile_exists": False, "sharing_permissions": None}
            return {
                "user_id": user_id,
                "revoked": profile.get("revoked", False),
                "sharing_permissions": profile.get("sharing_permissions"),
                "information_provenance": profile.get("information_provenance"),
            }

        if name in ("publish_approved_profile", "update_approved_profile"):
            raw_profile = args.get("profile")
            existing = self.db.get_profile(user_id, include_revoked=True)
            if name == "update_approved_profile" and not existing:
                raise ValueError("No existing profile found to update.")
            normalized, warnings = validate_and_normalize_profile(
                raw_profile, user_id=user_id, existing=existing
            )
            saved = self.db.save_profile(normalized)
            return {
                "status": "published",
                "warnings": warnings,
                "approved_preview": extract_approved_profile(saved),
            }

        if name == "find_candidates":
            candidates = self.db.list_candidates(user_id)
            return {"candidates": candidates}

        if name == "start_agent_conversation":
            cand_id = str(args.get("candidate_user_id", "")).strip()
            if not cand_id or cand_id == user_id:
                raise ValueError("A valid candidate_user_id is required.")
            if cand_id in self.db.get_blocked_user_ids(user_id):
                raise PermissionError("Cannot start a conversation with a blocked user.")
            own = self.db.get_profile(user_id)
            cand = self.db.get_profile(cand_id)
            if not own or not cand:
                raise ValueError("Both participants must have active approved profiles.")
            max_turns = args.get("max_turns")
            result = self.orchestrator.run_agent_conversation(own, cand, max_turns=max_turns)
            conv = self.db.save_agent_conversation(
                user_a_id=user_id,
                user_b_id=cand_id,
                messages=result["messages"],
                mode=result["mode"],
            )
            intro = self.db.create_introduction(
                conv_id=conv["conv_id"],
                user_a_id=user_id,
                user_b_id=cand_id,
                recommendation=result["recommendation"],
                mode=result["mode"],
            )
            return {
                "conversation": conv,
                "introduction": intro,
                "mode": result["mode"],
                "fallback_reason": result.get("fallback_reason"),
            }

        if name == "send_agent_message":
            conv_id = str(args.get("conv_id", "")).strip()
            text = str(args.get("text", "")).strip()
            conv = self.db.get_agent_conversation(conv_id)
            if not conv or user_id not in (conv["user_a_id"], conv["user_b_id"]):
                raise PermissionError("Conversation not accessible to this user.")
            profile = self.db.get_profile(user_id)
            if not profile or not profile.get("sharing_permissions", {}).get("allow_agent_conversations", False):
                raise PermissionError("Agent conversations are disabled for this user.")
            from .schemas import sanitize_text
            clean_text, _ = sanitize_text(text, max_len=360)
            if not clean_text:
                raise ValueError("Message text cannot be empty.")
            msgs = conv["messages"]
            msgs.append(
                {
                    "turn": len(msgs) + 1,
                    "speaker_user_id": user_id,
                    "speaker_label": f"{profile['display_name']}'s AI (MCP)",
                    "avatar_emoji": profile.get("avatar_emoji", "✨"),
                    "topic": "mcp_message",
                    "text": clean_text,
                }
            )
            updated = self.db.save_agent_conversation(
                conv_id=conv_id,
                user_a_id=conv["user_a_id"],
                user_b_id=conv["user_b_id"],
                messages=msgs,
                mode=conv["mode"],
            )
            return {"conversation": updated}

        if name == "get_agent_messages":
            conv_id = str(args.get("conv_id", "")).strip()
            conv = self.db.get_agent_conversation(conv_id)
            if not conv or user_id not in (conv["user_a_id"], conv["user_b_id"]):
                raise PermissionError("Conversation not accessible to this user.")
            return {"conversation": conv}

        if name == "get_introduction_recommendation":
            intro_id = str(args.get("intro_id", "")).strip()
            intro = (
                self.db.get_introduction(intro_id)
                if intro_id
                else self.db.get_latest_introduction_for_user(user_id)
            )
            if not intro or user_id not in (intro["user_a_id"], intro["user_b_id"]):
                raise PermissionError("Introduction not found or inaccessible.")
            return {"introduction": intro}

        if name == "approve_introduction":
            intro_id = str(args.get("intro_id", "")).strip()
            updated = self.db.set_introduction_approval(intro_id, user_id, "approved")
            return {"introduction": updated}

        if name == "decline_introduction":
            intro_id = str(args.get("intro_id", "")).strip()
            decision = str(args.get("decision", "declined")).strip()
            if decision not in ("declined", "not_now"):
                decision = "declined"
            updated = self.db.set_introduction_approval(intro_id, user_id, decision)
            return {"introduction": updated}

        if name == "revoke_permissions":
            ok = self.db.revoke_permissions(user_id)
            return {"revoked": ok, "user_id": user_id}

        if name == "join_virtual_world":
            intro_id = str(args.get("intro_id", "")).strip()
            intro = self.db.get_introduction(intro_id)
            if not intro or user_id not in (intro["user_a_id"], intro["user_b_id"]):
                raise PermissionError("Introduction not found or inaccessible.")
            world = self.db.get_or_create_world_session(intro)
            view = self.db.redact_world_for_viewer(world, user_id, self.settings.demo_adventure_threshold)
            view["heart_to_heart"]["messages"] = []
            consent = view["connection_consent"]
            consent["contact_cards"] = {}
            consent["private_messages"] = []
            return {"world_session": view}

        raise ValueError(f"Unknown MCP tool: {name}")

    def _save_profile_draft(self, user_id: str, args: dict[str, Any]) -> dict[str, Any]:
        profile = args.get("profile")
        fields = PROFILE_DRAFT_TOOL["inputSchema"]["properties"]["profile"]["properties"]
        if set(args) != {"profile"} or not isinstance(profile, dict) or profile.keys() - fields.keys():
            raise ValueError("Supply only the supported draft fields in a profile object.")
        draft: dict[str, Any] = {}
        warnings: list[str] = []
        for key, value in profile.items():
            if key in PROFILE_DRAFT_LISTS:
                if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
                    raise ValueError(f"{key} must be a list of text.")
                cleaned, notes = sanitize_list(value)
            else:
                if not isinstance(value, str):
                    raise ValueError(f"{key} must be text.")
                cleaned, notes = sanitize_text(value, max_len=180)
            if cleaned:
                draft[key] = cleaned
            warnings.extend(notes)
        if not draft:
            raise ValueError("The draft needs at least one filled field.")
        saved = self.db.save_profile_draft(user_id, draft, list(dict.fromkeys(warnings)))
        return {
            "status": "draft_saved",
            **saved,
            "next_step": "Open My AI in Wingmate and select Review imported draft.",
        }
