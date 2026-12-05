"""Profile schemas, provenance validation, and privacy/safety guards."""

from __future__ import annotations

import json
import re
from typing import Any

PROVENANCE_STATES = ("explicit", "tentative", "unknown", "approved")

SHAREABLE_FIELDS = (
    "display_name",
    "relationship_intentions",
    "interests",
    "hobbies",
    "intellectual_interests",
    "preferred_shared_activities",
    "lifestyle_preferences",
    "communication_preferences",
    "personal_values",
    "explicit_relationship_preferences",
    "user_defined_boundaries",
    "dealbreakers",
)

LIST_FIELDS = {
    "interests",
    "hobbies",
    "intellectual_interests",
    "preferred_shared_activities",
    "lifestyle_preferences",
    "communication_preferences",
    "personal_values",
    "explicit_relationship_preferences",
    "user_defined_boundaries",
    "dealbreakers",
    "unknown_or_unconfirmed",
}

SENSITIVE_PATTERNS = (
    (re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b"), "[redacted-email]"),
    (re.compile(r"(?<!\w)(?:\+?\d[\d\s\-().]{7,}\d)"), "[redacted-phone]"),
    (
        re.compile(
            r"\b(?:ssn|passport|bank account|credit card|salary|income|diagnosis|medication|medical history|confidential|nda)\b",
            re.IGNORECASE,
        ),
        "[redacted-sensitive]",
    ),
)

FORBIDDEN_INPUT_KEYS = {
    "conversation_history",
    "raw_conversations",
    "chat_logs",
    "medical_info",
    "financial_info",
    "employment_confidential",
    "phone",
    "email",
    "social_handles",
    "api_key",
}


def sanitize_text(value: Any, max_len: int = 240) -> tuple[str, list[str]]:
    """Sanitize untrusted user/AI text and redact disallowed PII or sensitive terms."""
    warnings: list[str] = []
    text = str(value or "").strip()
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    if len(text) > max_len:
        text = text[:max_len].rstrip()
        warnings.append(f"Truncated text exceeding {max_len} characters.")
    for pattern, replacement in SENSITIVE_PATTERNS:
        if pattern.search(text):
            text = pattern.sub(replacement, text)
            warnings.append(
                "Removed contact details or sensitive personal info (never shared automatically)."
            )
    return text, warnings


def sanitize_list(values: Any, max_items: int = 12, max_len: int = 120) -> tuple[list[str], list[str]]:
    """Normalize and sanitize a list of profile strings."""
    warnings: list[str] = []
    if isinstance(values, str):
        items = [part.strip() for part in values.split(",") if part.strip()]
    elif isinstance(values, list):
        items = values
    else:
        return [], warnings

    cleaned: list[str] = []
    seen: set[str] = set()
    for item in items[:max_items]:
        text, item_warnings = sanitize_text(item, max_len=max_len)
        warnings.extend(item_warnings)
        if text and text.lower() not in seen:
            seen.add(text.lower())
            cleaned.append(text)
    return cleaned, warnings


def validate_and_normalize_profile(
    raw: dict[str, Any],
    *,
    user_id: str,
    existing: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[str]]:
    """Validate an imported or edited Wingmate profile against the Wingmate schema."""
    if not isinstance(raw, dict):
        raise ValueError("Profile payload must be a JSON object.")

    warnings: list[str] = []
    for forbidden in FORBIDDEN_INPUT_KEYS:
        if forbidden in raw:
            warnings.append(
                f"Ignored restricted field '{forbidden}' to protect privacy."
            )

    base = dict(existing or {})
    age_confirmed = bool(
        raw.get("age_eligibility_confirmed", base.get("age_eligibility_confirmed", False))
    )
    if not age_confirmed:
        raise ValueError("Age eligibility confirmation (18+) is required.")

    profile: dict[str, Any] = {
        "user_id": user_id,
        "display_name": "",
        "avatar_emoji": str(raw.get("avatar_emoji", base.get("avatar_emoji", "🦊"))).strip()[:8] or "🦊",
        "avatar_color": str(raw.get("avatar_color", base.get("avatar_color", "#FF786B"))).strip()[:16] or "#FF786B",
        "age_eligibility_confirmed": True,
        "relationship_intentions": "",
        "interests": [],
        "hobbies": [],
        "intellectual_interests": [],
        "preferred_shared_activities": [],
        "lifestyle_preferences": [],
        "communication_preferences": [],
        "personal_values": [],
        "explicit_relationship_preferences": [],
        "user_defined_boundaries": [],
        "dealbreakers": [],
        "unknown_or_unconfirmed": [],
        "information_provenance": {},
        "sharing_permissions": {
            "allow_matchmaking": True,
            "allow_agent_conversations": True,
            "allow_virtual_world": True,
            "fields": {},
        },
        "source_provider": str(raw.get("source_provider", base.get("source_provider", "portable_profile"))).strip()[:40],
        "is_demo_persona": bool(raw.get("is_demo_persona", base.get("is_demo_persona", False))),
    }

    display_name, w = sanitize_text(
        raw.get("display_name", base.get("display_name", "")), max_len=60
    )
    warnings.extend(w)
    if not display_name:
        raise ValueError("Display name or approved alias is required.")
    profile["display_name"] = display_name

    intentions, w = sanitize_text(
        raw.get("relationship_intentions", base.get("relationship_intentions", "")),
        max_len=180,
    )
    warnings.extend(w)
    profile["relationship_intentions"] = intentions

    for field in LIST_FIELDS:
        val = raw.get(field, base.get(field, []))
        cleaned, w = sanitize_list(val)
        warnings.extend(w)
        profile[field] = cleaned

    raw_prov = raw.get("information_provenance", base.get("information_provenance", {}))
    if not isinstance(raw_prov, dict):
        raw_prov = {}

    raw_perms = raw.get("sharing_permissions", base.get("sharing_permissions", {}))
    if not isinstance(raw_perms, dict):
        raw_perms = {}
    raw_field_perms = raw_perms.get("fields", {})
    if not isinstance(raw_field_perms, dict):
        raw_field_perms = {}

    profile["sharing_permissions"]["allow_matchmaking"] = bool(
        raw_perms.get("allow_matchmaking", True)
    )
    profile["sharing_permissions"]["allow_agent_conversations"] = bool(
        raw_perms.get("allow_agent_conversations", True)
    )
    profile["sharing_permissions"]["allow_virtual_world"] = bool(
        raw_perms.get("allow_virtual_world", True)
    )

    for field in SHAREABLE_FIELDS:
        prov = str(raw_prov.get(field, "")).strip().lower()
        has_value = bool(profile[field])
        if prov not in PROVENANCE_STATES:
            prov = "approved" if has_value else "unknown"
        profile["information_provenance"][field] = prov

        if field in raw_field_perms:
            allowed = bool(raw_field_perms[field])
        else:
            allowed = prov == "approved" and has_value
        profile["sharing_permissions"]["fields"][field] = allowed

    # Deduplicate warnings while preserving order
    unique_warnings = list(dict.fromkeys(warnings))
    return profile, unique_warnings


def extract_approved_profile(profile: dict[str, Any]) -> dict[str, Any]:
    """Return ONLY fields that are marked approved AND permitted for sharing."""
    perms = profile.get("sharing_permissions", {})
    if not perms.get("allow_matchmaking", False):
        return {
            "user_id": profile.get("user_id"),
            "display_name": profile.get("display_name", "Anonymous"),
            "sharing_disabled": True,
        }

    field_perms = perms.get("fields", {})
    provenance = profile.get("information_provenance", {})

    approved: dict[str, Any] = {
        "user_id": profile.get("user_id"),
        "avatar_emoji": profile.get("avatar_emoji", "🦊"),
        "avatar_color": profile.get("avatar_color", "#FF786B"),
        "age_eligibility_confirmed": bool(profile.get("age_eligibility_confirmed")),
        "unknown_or_unconfirmed": list(profile.get("unknown_or_unconfirmed", [])),
    }

    for field in SHAREABLE_FIELDS:
        if field_perms.get(field, False) and provenance.get(field) == "approved":
            approved[field] = profile.get(field)

    if "display_name" not in approved:
        approved["display_name"] = profile.get("display_name", "Wingmate Member")

    return approved


BLANK_PLACEHOLDERS = {
    "",
    "-",
    "—",
    "–",
    "blank",
    "[blank]",
    "(blank)",
    "left blank",
    "[left blank]",
    "(left blank)",
    "none",
    "n/a",
    "na",
    "not specified",
    "not mentioned",
    "uncertain",
    "unknown",
    "tbd",
    "skip",
}


def _is_blank_value(value: str) -> bool:
    cleaned = re.sub(r"^[\[\(]+|[\]\)]+$", "", str(value or "").strip()).strip().lower().rstrip(".")
    return cleaned in BLANK_PLACEHOLDERS or cleaned.startswith("left blank") or cleaned.startswith("not enough info")


def _strip_markdown_decor(text: str) -> str:
    return re.sub(r"^[#>*\s_]+|[*_\s]+$", "", str(text or "")).strip()


def extract_json_or_structured_from_text(
    raw_text: str,
    existing: dict[str, Any] | None = None,
    age_confirmed: bool = True,
) -> dict[str, Any]:
    """Parse raw AI reply (JSON, markdown headings, bullet lists, or short prose) into a reviewable draft."""
    text = str(raw_text or "").strip()
    if not text:
        raise ValueError("Please paste the draft from your AI first.")

    # 1) Direct JSON or JSON inside markdown/chatty wrapper
    candidates = [text]
    fenced = re.findall(r"```(?:json)?\s*([\s\S]*?)```", text, flags=re.IGNORECASE)
    candidates.extend(fenced)
    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        candidates.append(text[first_brace : last_brace + 1])

    for cand in candidates:
        try:
            parsed = json.loads(cand.strip())
            if isinstance(parsed, dict):
                if age_confirmed and "age_eligibility_confirmed" not in parsed:
                    parsed["age_eligibility_confirmed"] = True
                return parsed
        except json.JSONDecodeError:
            continue

    # 2) Plain-text / Markdown / bullet-point parser for natural dating profile drafts
    base = dict(existing or {})
    draft: dict[str, Any] = {
        "display_name": base.get("display_name", "Wingmate Member"),
        "age_eligibility_confirmed": age_confirmed,
        "relationship_intentions": "",
        "interests": [],
        "hobbies": [],
        "intellectual_interests": [],
        "preferred_shared_activities": [],
        "lifestyle_preferences": [],
        "communication_preferences": [],
        "personal_values": [],
        "explicit_relationship_preferences": [],
        "user_defined_boundaries": [],
        "dealbreakers": [],
        "unknown_or_unconfirmed": [],
        "information_provenance": {},
    }

    # Ordered longest/most-specific keys first so e.g. "activities i enjoy" matches cleanly
    label_map: list[tuple[str, str]] = [
        ("activities i enjoy", "preferred_shared_activities"),
        ("favorite activities", "preferred_shared_activities"),
        ("favourite activities", "preferred_shared_activities"),
        ("shared activities", "preferred_shared_activities"),
        ("things i enjoy", "preferred_shared_activities"),
        ("activities", "preferred_shared_activities"),
        ("display name", "display_name"),
        ("nickname", "display_name"),
        ("alias", "display_name"),
        ("name", "display_name"),
        ("relationship intentions", "relationship_intentions"),
        ("looking for", "relationship_intentions"),
        ("intentions", "relationship_intentions"),
        ("hoping to find", "relationship_intentions"),
        ("relationship", "relationship_intentions"),
        ("intellectual interests", "intellectual_interests"),
        ("interests", "interests"),
        ("passions", "interests"),
        ("likes", "interests"),
        ("hobbies", "hobbies"),
        ("pastimes", "hobbies"),
        ("personal values", "personal_values"),
        ("core values", "personal_values"),
        ("values", "personal_values"),
        ("what matters", "personal_values"),
        ("communication", "communication_preferences"),
        ("lifestyle", "lifestyle_preferences"),
        ("boundaries", "user_defined_boundaries"),
        ("deal-breakers", "dealbreakers"),
        ("dealbreakers", "dealbreakers"),
    ]

    def match_field_heading(label: str) -> str | None:
        key_norm = _strip_markdown_decor(label).lower().rstrip(":").strip()
        if not key_norm or len(key_norm) > 48:
            return None
        for needle, target_field in label_map:
            if needle in key_norm:
                return target_field
        return None

    def append_field_value(target_field: str, raw_val: str) -> None:
        val = _strip_markdown_decor(raw_val)
        if _is_blank_value(val):
            return
        if target_field in ("display_name", "relationship_intentions"):
            if target_field == "relationship_intentions" and draft[target_field]:
                draft[target_field] = f"{draft[target_field]} {val}".strip()
            else:
                draft[target_field] = val
        else:
            items = [
                _strip_markdown_decor(x)
                for x in re.split(r"[,;/•]", val)
                if not _is_blank_value(_strip_markdown_decor(x))
            ]
            draft[target_field].extend(items)
        draft["information_provenance"][target_field] = "tentative"

    current_section: str | None = None
    unmatched_lines: list[str] = []

    for raw_line in text.splitlines():
        stripped_raw = raw_line.strip()
        if not stripped_raw:
            continue
        # Remove leading list markers / markdown headings
        is_bullet = bool(re.match(r"^\s*[-*•]\s+|\s*\d+[.)]\s+", raw_line))
        line = re.sub(r"^[\s\-*•\d.)]+", "", stripped_raw).strip()
        if not line:
            continue

        # Check "Label: Value" or "**Label:** Value"
        clean_for_colon = re.sub(r"\*\*([^*]+)\*\*", r"\1", line)
        if ":" in clean_for_colon:
            head, tail = clean_for_colon.split(":", 1)
            target_field = match_field_heading(head)
            if target_field:
                current_section = target_field
                if tail.strip():
                    append_field_value(target_field, tail)
                continue

        # Check standalone Markdown heading like "### Interests" or "**Values**"
        heading_field = match_field_heading(line) if not is_bullet else None
        if heading_field and len(line) <= 48:
            current_section = heading_field
            continue

        # Collect bullet / continuation lines into the active section
        if current_section:
            if not _is_blank_value(line):
                append_field_value(current_section, line)
            continue

        unmatched_lines.append(_strip_markdown_decor(line))

    if unmatched_lines and not draft["interests"] and not draft["personal_values"] and not draft["preferred_shared_activities"]:
        # Casual paragraph without section headers: place cleanly under interests for user review
        joined = " ".join(unmatched_lines)
        items = [
            p.strip()
            for p in re.split(r"[,;.]", joined)
            if len(p.strip()) > 2 and not _is_blank_value(p.strip())
        ][:6]
        if items:
            draft["interests"] = items
            draft["information_provenance"]["interests"] = "tentative"

    return draft

