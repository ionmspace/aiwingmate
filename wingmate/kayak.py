"""Server-authoritative tandem paddling for the Lantern Quay river course."""

from math import cos, sin
from typing import Any


KAYAK_GATES = (
    {"name": "Willow Bend", "distance": 4, "lane": -1},
    {"name": "Floating Lanterns", "distance": 8, "lane": 1},
    {"name": "Moonlit Dock", "distance": 12, "lane": 0},
)
GATE_HALF_WIDTH = 0.6
KAYAK_DURATION_SECONDS = 60


def new_kayak(trip: int = 1) -> dict[str, Any]:
    return {
        "trip": trip,
        "distance": 0,
        "offset": 0.0,
        "heading": 0.0,
        "last_side": None,
        "strokes": {"left": 0, "right": 0},
        "gates": KAYAK_GATES,
        "gates_passed": 0,
        "duration_seconds": KAYAK_DURATION_SECONDS,
        "ready_sides": [],
        "started_at": None,
        "deadline_at": None,
        "finished_at": None,
        "feedback": "Either paddler can take the first stroke.",
        "completed": False,
    }


def kayak_has_timed_out(game: dict[str, Any], now: float) -> bool:
    deadline = game.get("deadline_at")
    return not game["completed"] and deadline is not None and now >= deadline


def ready_kayak(game: dict[str, Any], side: str, now: float) -> None:
    if game["completed"] or game.get("deadline_at") is not None:
        return
    ready = game.setdefault("ready_sides", [])
    if side not in ready:
        ready.append(side)
    if len(ready) == 2:
        game["started_at"] = now
        game["deadline_at"] = now + KAYAK_DURATION_SECONDS


def paddle(game: dict[str, Any], side: str, stroke: Any, now: float) -> None:
    """Apply a player's next stroke once, independently of their partner's."""
    if game["completed"] or kayak_has_timed_out(game, now):
        return
    if game.get("deadline_at") is None:
        raise ValueError("Both paddlers need to be ready before you set off.")

    previous_count = game["strokes"][side]
    if type(stroke) is not int or not 1 <= stroke <= previous_count + 1:
        raise ValueError("This stroke is out of sequence. Check where the kayak is and try again.")
    if stroke <= previous_count:
        return

    game["strokes"][side] = stroke
    turning = game["last_side"] == side
    game["last_side"] = side
    direction = 1 if side == "left" else -1
    previous_heading = game.get("heading", 0.0)
    heading = max(-0.68, min(0.68, previous_heading * 0.64 + direction * 0.34))
    # Move along the arc of the stroke so the next paddle has to counter the turn.
    arc = (previous_heading + heading) / 2
    offset = game.get("offset", game.get("lane", 0)) + 1.16 * sin(arc)
    game["offset"] = max(-2.2, min(2.2, offset))
    game["heading"] = heading

    gate = game["gates"][game["gates_passed"]]
    glide = (0.70 if turning else 0.82) * cos(arc)
    game["distance"] = min(gate["distance"], game["distance"] + glide)
    if game["distance"] < gate["distance"]:
        game["feedback"] = "The bow is turning. Switch paddles to straighten out." if turning else f"Glide towards {gate['name']}."
        return
    if not all(game["strokes"].values()):
        game["feedback"] = "Your other paddler needs to take a stroke too."
        return
    if abs(game["offset"] - gate["lane"]) > GATE_HALF_WIDTH:
        turn = "left" if game["offset"] > gate["lane"] else "right"
        game["feedback"] = f"Angle the bow {turn} through the lantern opening."
        return

    game["gates_passed"] += 1
    game["completed"] = game["gates_passed"] == len(game["gates"])
    if game["completed"]:
        game["heading"] = 0.0
        game["finished_at"] = now
    game["feedback"] = "You reached the dock together." if game["completed"] else f"You passed {gate['name']} together."
