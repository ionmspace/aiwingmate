"""Server-authoritative game logic for Bowling Together, Cosy Cinema, Heart-to-Heart, and Consent."""

from __future__ import annotations

import math
import random
import time
from typing import Any

from .date_wingmates import restart_wingmate_round
from .gemini_orchestrator import GeminiOrchestrator
from .schemas import sanitize_text
from .seed_data import CINEMA_MOVIES, CINEMA_ROUNDS, HEART_TO_HEART_QUESTIONS

MOVIE_BY_ID = {m["id"]: m for m in CINEMA_MOVIES}

ENCOURAGING_BOWLING_FEEDBACK = [
    "Great teamwork!",
    "Nice recovery!",
    "Shall we try a different strategy together?",
    "What was your favourite moment?",
]


def _record_activity(session: dict[str, Any], activity_type: str, title: str, summary: str) -> None:
    activities = session.setdefault("completed_activities", [])
    activities.append(
        {
            "id": f"act_{len(activities) + 1}",
            "type": activity_type,
            "title": title,
            "summary": summary,
            "completed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
    )


def handle_bowling_action(
    session: dict[str, Any],
    actor_id: str,
    action: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Enforce asymmetric Thrower vs Navigator roles on the server."""
    if actor_id not in (session["user_a_id"], session["user_b_id"]):
        raise PermissionError("Not a participant in this virtual world session.")

    b = session["bowling_state"]
    thrower = b["thrower_id"]
    navigator = b["navigator_id"]

    if action == "swap_roles":
        if b["phase"] == "rolling":
            raise ValueError("Cannot swap roles while the ball is rolling.")
        b["thrower_id"], b["navigator_id"] = navigator, thrower
        b["feedback"] = "Roles swapped! Try seeing the lane from each other's perspective."
        return session

    if action == "reset_game":
        from .db import _default_bowling_state
        session["bowling_state"] = _default_bowling_state(session["user_a_id"], session["user_b_id"])
        restart_wingmate_round(session, "bowling")
        return session

    if action == "set_aim":
        if actor_id != thrower:
            raise PermissionError("Only the Thrower can adjust initial aim and power.")
        if b["phase"] != "ready":
            raise ValueError("Aim can only be adjusted before the throw.")
        aim = float(payload.get("aim", b["aim"]))
        power = float(payload.get("power", b["power"]))
        b["aim"] = max(-0.85, min(0.85, aim))
        b["power"] = max(0.35, min(1.0, power))
        return session

    if action == "throw":
        if actor_id != thrower:
            raise PermissionError("Only the Thrower can initiate the throw.")
        if b["phase"] not in ("ready",):
            raise ValueError("Cannot throw right now.")
        aim = float(payload.get("aim", b["aim"]))
        power = float(payload.get("power", b["power"]))
        b["aim"] = max(-0.85, min(0.85, aim))
        b["power"] = max(0.35, min(1.0, power))
        # Manageable lane drift (non-zero so Navigator steering genuinely matters)
        drift_sign = -1.0 if (b["round"] % 2 == 0) else 1.0
        b["drift"] = round(drift_sign * (0.22 + (b["round"] % 3) * 0.06), 3)
        b["ball_x"] = round(b["aim"], 3)
        b["ball_y"] = 0.0
        b["steering_energy"] = 100
        b["steering_inputs"] = []
        b["phase"] = "rolling"
        b["feedback"] = "Ball released! Navigator: steer left or right to guide it home!"
        return session

    if action == "steer":
        if actor_id != navigator:
            raise PermissionError("Only the Navigator can steer the ball after release.")
        if b["phase"] != "rolling":
            raise ValueError("Steering is only active while the ball is rolling.")
        direction = str(payload.get("direction", "")).lower()
        if direction not in ("left", "right"):
            raise ValueError("Direction must be 'left' or 'right'.")
        if b["steering_energy"] < 20:
            raise ValueError("No steering energy remaining this round.")
        delta = -0.15 if direction == "left" else 0.15
        b["steering_energy"] -= 20
        b["steering_inputs"].append(delta)
        b["ball_x"] = round(max(-1.05, min(1.05, b["ball_x"] + delta)), 3)
        return session

    if action == "resolve_roll":
        if b["phase"] != "rolling":
            raise ValueError("No active roll to resolve.")
        steer_sum = sum(b.get("steering_inputs", []))
        final_x = max(-1.1, min(1.1, b["aim"] + b["drift"] + steer_sum))
        b["ball_x"] = round(final_x, 3)
        b["ball_y"] = 1.0

        # Gutter detection
        if abs(final_x) > 0.85:
            knocked = 0
            pins_state = [True] * 10
            fb = "Into the gutter — nice recovery next frame! What was your favourite moment?"
        else:
            # 10 pins arranged across [-0.6, 0.6]; knock down based on proximity + power
            pin_xs = [0.0, -0.18, 0.18, -0.36, 0.0, 0.36, -0.54, -0.18, 0.18, 0.54]
            reach = 0.24 + b["power"] * 0.26
            pins_state = []
            knocked = 0
            for px in pin_xs:
                dist = abs(final_x - px)
                # Center hit with good power creates a chain reaction
                hit = dist <= reach or (abs(final_x) < 0.14 and b["power"] > 0.72 and random.random() < 0.75)
                pins_state.append(not hit)
                if hit:
                    knocked += 1
            if knocked == 10:
                fb = "Strike together! Great teamwork!"
            elif knocked >= 7:
                fb = "Awesome coordination! " + ENCOURAGING_BOWLING_FEEDBACK[b["round"] % len(ENCOURAGING_BOWLING_FEEDBACK)]
            else:
                fb = "Nice effort! " + ENCOURAGING_BOWLING_FEEDBACK[(b["round"] + 2) % len(ENCOURAGING_BOWLING_FEEDBACK)]

        b["pins"] = pins_state
        b["team_score"] += knocked
        b["round_scores"].append(
            {
                "round": b["round"],
                "thrower": thrower,
                "navigator": navigator,
                "knocked": knocked,
                "gutter": abs(final_x) > 0.85,
            }
        )
        b["feedback"] = fb

        if b["round"] >= b["max_rounds"]:
            b["phase"] = "finished"
            _record_activity(
                session,
                "bowling",
                f"Bowling Together (Score: {b['team_score']}/50)",
                f"Completed 5 cooperative rounds with shared score {b['team_score']}.",
            )
        else:
            b["phase"] = "round_over"
        return session

    if action == "next_round":
        if b["phase"] != "round_over":
            raise ValueError("Current round is not finished yet.")
        b["round"] += 1
        b["phase"] = "ready"
        b["pins"] = [True] * 10
        b["ball_x"] = 0.0
        b["ball_y"] = 0.0
        b["steering_energy"] = 100
        b["steering_inputs"] = []
        # Suggest natural cooperation by rotating roles every round
        b["thrower_id"], b["navigator_id"] = navigator, thrower
        b["feedback"] = f"Round {b['round']} — roles rotated! Align aim and steer together."
        return session

    raise ValueError(f"Unknown bowling action: {action}")


def handle_cinema_action(
    session: dict[str, Any],
    actor_id: str,
    action: str,
    payload: dict[str, Any],
    orchestrator: GeminiOrchestrator,
) -> dict[str, Any]:
    """Enforce hidden locked selections until both participants confirm."""
    user_a = session["user_a_id"]
    user_b = session["user_b_id"]
    if actor_id not in (user_a, user_b):
        raise PermissionError("Not a participant in this virtual world session.")

    c = session["cinema_state"]

    if action == "reset_cinema":
        from .db import _default_cinema_state
        session["cinema_state"] = _default_cinema_state()
        restart_wingmate_round(session, "cinema")
        return session

    if action == "lock_pick":
        if c.get("revealed"):
            raise ValueError("Round already revealed. Move to the next round.")
        movie_id = str(payload.get("movie_id", "")).strip()
        if movie_id not in MOVIE_BY_ID:
            raise ValueError("Invalid movie selection.")
        c["picks"][actor_id] = {"movie_id": movie_id, "locked": True}

        # Reveal ONLY when both players have locked
        if (
            user_a in c["picks"]
            and user_b in c["picks"]
            and c["picks"][user_a].get("locked")
            and c["picks"][user_b].get("locked")
        ):
            movie_a = MOVIE_BY_ID[c["picks"][user_a]["movie_id"]]
            movie_b = MOVIE_BY_ID[c["picks"][user_b]["movie_id"]]
            is_match = movie_a["id"] == movie_b["id"]
            c["revealed"] = True
            c["match_result"] = (
                "It's a match!" if is_match else "Different tastes, new discoveries!"
            )
            prompt_info = orchestrator.generate_cinema_prompt(c["question"], movie_a, movie_b)
            c["discussion_prompt"] = prompt_info["prompt"]
            c["prompt_source"] = prompt_info["source"]
            c["history"].append(
                {
                    "round": c["round"],
                    "question": c["question"],
                    "pick_a": movie_a["title"],
                    "pick_b": movie_b["title"],
                    "match": is_match,
                    "discussion_prompt": c["discussion_prompt"],
                }
            )
            _record_activity(
                session,
                "cinema",
                f"Cosy Cinema — Round {c['round']}",
                f"{c['match_result']} ({movie_a['title']} / {movie_b['title']})",
            )
        return session

    if action == "next_round":
        if not c.get("revealed"):
            raise ValueError("Both players must lock their movie pick first.")
        if c["round"] >= c["max_rounds"]:
            c["round"] = 1
        else:
            c["round"] += 1
        c["question"] = CINEMA_ROUNDS[c["round"] - 1]
        c["picks"] = {}
        c["revealed"] = False
        c["match_result"] = None
        c["discussion_prompt"] = ""
        return session

    raise ValueError(f"Unknown cinema action: {action}")


def handle_heart_to_heart_action(
    session: dict[str, Any],
    actor_id: str,
    action: str,
    payload: dict[str, Any],
    threshold: int,
) -> dict[str, Any]:
    """Human-to-human voluntary emotional check-in (never AI-answered)."""
    if actor_id not in (session["user_a_id"], session["user_b_id"]):
        raise PermissionError("Not a participant in this virtual world session.")

    if len(session.get("completed_activities", [])) < threshold:
        raise PermissionError(
            f"Complete {threshold} shared activities before unlocking Heart-to-Heart."
        )

    h = session["heart_to_heart"]

    if action == "initiate":
        question = str(payload.get("question", "Are you happy with me?")).strip()
        if question not in HEART_TO_HEART_QUESTIONS:
            question, _ = sanitize_text(question, max_len=140)
        h["active_question"] = question or "Are you happy with me?"
        if not h.get("initiated_by"):
            h["initiated_by"] = actor_id
        return session

    if action == "respond":
        text, _ = sanitize_text(payload.get("text", ""), max_len=400)
        if not text:
            raise ValueError("Response cannot be empty.")
        if not h.get("initiated_by"):
            h["initiated_by"] = actor_id
        h["messages"].append(
            {
                "sender_id": actor_id,
                "question": h.get("active_question", "Are you happy with me?"),
                "text": text,
                "sent_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
        )
        h["postponed_by"] = [uid for uid in h.get("postponed_by", []) if uid != actor_id]
        h["declined_by"] = [uid for uid in h.get("declined_by", []) if uid != actor_id]
        return session

    if action == "postpone":
        if actor_id not in h.setdefault("postponed_by", []):
            h["postponed_by"].append(actor_id)
        return session

    if action == "decline":
        if actor_id not in h.setdefault("declined_by", []):
            h["declined_by"].append(actor_id)
        return session

    raise ValueError(f"Unknown Heart-to-Heart action: {action}")


def handle_connection_consent(
    session: dict[str, Any],
    actor_id: str,
    choice: str,
    contact_note: str = "",
    message_text: str = "",
) -> dict[str, Any]:
    """Handle mutual connection decisions with independent double-consent for contact exchange."""
    user_a = session["user_a_id"]
    user_b = session["user_b_id"]
    if actor_id not in (user_a, user_b):
        raise PermissionError("Not a participant in this session.")

    c = session["connection_consent"]

    if choice == "send_private_message":
        if not c.get("messaging_unlocked"):
            raise PermissionError("Both participants must consent to private messaging first.")
        clean_msg, _ = sanitize_text(message_text, max_len=400)
        if not clean_msg:
            raise ValueError("Message cannot be empty.")
        c["private_messages"].append(
            {
                "sender_id": actor_id,
                "text": clean_msg,
                "sent_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
        )
        return session

    valid_choices = (
        "continue_playing",
        "request_messaging",
        "request_contact_exchange",
        "remain_friends",
        "end_connection",
    )
    if choice not in valid_choices:
        raise ValueError("Invalid connection choice.")

    c["choices"][actor_id] = choice
    if choice == "request_contact_exchange":
        # Intentionally bypass contact-redaction ONLY when user explicitly submits their own card for double-consent exchange
        clean_note = str(contact_note).strip()[:120]
        cards = c.setdefault("contact_cards", {})
        if clean_note:
            cards[actor_id] = clean_note
        else:
            cards.pop(actor_id, None)

    if choice == "end_connection":
        session["status"] = "ended"
        c["messaging_unlocked"] = False
        c["contact_exchange_unlocked"] = False
        return session

    ca = c["choices"].get(user_a)
    cb = c["choices"].get(user_b)
    c["messaging_unlocked"] = ca in ("request_messaging", "request_contact_exchange") and cb in (
        "request_messaging",
        "request_contact_exchange",
    )
    c["contact_exchange_unlocked"] = (
        ca == "request_contact_exchange" and cb == "request_contact_exchange"
    )
    return session
