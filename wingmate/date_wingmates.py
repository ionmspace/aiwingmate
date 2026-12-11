"""Crossed companions during a shared date and each player's own round check-in."""

from __future__ import annotations

from typing import Any

from .kayak import kayak_has_timed_out
from .schemas import sanitize_text


QUESTIONS = {
    "bowling": "How did it feel when one of you rolled and the other helped steer?",
    "cinema": "How did you feel when you saw each other's picks?",
    "workshop": "What was it like making something from both of your ideas?",
    "typing": "Did racing each other feel playful, or did it get a little too competitive?",
    "kayak": "How did it feel finding a rhythm together on the water?",
    "cafe": "How did you two handle the wobbly moments with the tray?",
    "firepepper": "How did it feel passing things back and forth at the grill?",
    "lakeside": "Did setting up camp together feel easy, or did you want a different pace?",
    "meadows": "How did it feel waiting for each other at the gate?",
    "stargazer": "What was it like putting your two clues together?",
    "pier": "How did you feel when you had to wait for each other's next move?",
    "puzzle": "Did you feel like you both had room to think out loud?",
    "springs": "How did it feel sharing a lantern together?",
}

NUDGES = {
    "bowling": "Let's take a breath and line up the next shot together.",
    "kayak": "Let's ease up a little. Try taking turns calling the strokes.",
    "typing": "Let's keep it playful. Take this round at your own pace.",
}


def restart_wingmate_round(session: dict[str, Any], game_id: str) -> None:
    revisions = session.setdefault("extra_state", {}).setdefault("wingmate_round_revisions", {})
    revisions[game_id] = revisions.get(game_id, 0) + 1


def _round(session: dict[str, Any], now: float) -> tuple[str, str, bool] | None:
    game_id = session["location"]
    if game_id not in QUESTIONS:
        return None
    extra = session["extra_state"]
    revision = extra.get("wingmate_round_revisions", {}).get(game_id, 0)
    if game_id == "bowling":
        game = session["bowling_state"]
        number = game["round"]
        finished = game["phase"] in ("round_over", "finished")
    elif game_id == "cinema":
        game = session["cinema_state"]
        finished = game["revealed"]
        number = len(game["history"]) + (0 if finished else 1)
    else:
        game = extra["mini_games"][game_id]
        round_key = {"typing": "round", "workshop": "version", "kayak": "trip"}.get(game_id)
        number = game[round_key] if round_key else 1
        finished = game["completed"] or (game_id == "kayak" and kayak_has_timed_out(game, now))
    return game_id, f"{game_id}:{revision}:{number}", finished


def _partner(session: dict[str, Any], actor: str) -> str:
    return session["user_b_id"] if actor == session["user_a_id"] else session["user_a_id"]


def date_wingmate_view(session: dict[str, Any], viewer: str, now: float) -> dict[str, Any] | None:
    current = _round(session, now)
    if current is None or session["status"] != "active" or viewer not in (session["user_a_id"], session["user_b_id"]):
        return None
    game_id, round_id, finished = current
    other = _partner(session, viewer)
    data = session["extra_state"].get("date_wingmates", {}).get(game_id, {})
    if data.get("round_id") != round_id:
        data = {}
    nudges = data.get("nudges", [])
    replies = data.get("replies", {})
    share = data.get("shared", {})
    return {
        "round_id": round_id,
        "finished": finished,
        "nudge_sent": viewer in nudges,
        "nudge": NUDGES.get(game_id, "Let's slow down and decide on the next move together.")
        if not finished and other in nudges else None,
        "question": QUESTIONS[game_id] if finished else None,
        "reply": replies.get(viewer, ""),
        "shared_reply": share.get(viewer, ""),
        "partner_shared_reply": share.get(other, ""),
    }


def handle_date_wingmate(
    session: dict[str, Any], actor: str, payload: dict[str, Any], now: float,
) -> dict[str, Any]:
    if actor not in (session["user_a_id"], session["user_b_id"]):
        raise PermissionError("Only the two people on this date can use its Wingmates.")
    current = _round(session, now)
    if current is None or payload.get("round_id") != current[1]:
        raise ValueError("That round has changed. Check the current stall.")
    game_id, round_id, finished = current
    rounds = session["extra_state"].setdefault("date_wingmates", {})
    data = rounds.get(game_id)
    if not data or data["round_id"] != round_id:
        data = rounds[game_id] = {"round_id": round_id, "nudges": [], "replies": {}, "shared": {}}
    action = payload.get("action")
    if action == "nudge" and not finished:
        if actor not in data["nudges"]:
            data["nudges"].append(actor)
    elif action == "reply" and finished:
        raw = payload.get("text")
        text, _ = sanitize_text(raw if isinstance(raw, str) else "", max_len=400)
        if not text:
            raise ValueError("Write a reply before saving it.")
        data["replies"][actor] = text
    elif action == "share" and finished:
        reply = data["replies"].get(actor)
        if not reply or payload.get("text") != reply:
            raise ValueError("Review your saved reply before sharing it.")
        data["shared"][actor] = reply
    else:
        raise ValueError("That Wingmate action is unavailable right now.")
    return session
