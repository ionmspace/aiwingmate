"""Server-authoritative game invites and Lantern Quay cooperative mini-games."""

from __future__ import annotations

import time
from typing import Any

from .app_workshop import new_workshop, run_workshop
from .date_wingmates import restart_wingmate_round
from .kayak import kayak_has_timed_out, new_kayak, paddle, ready_kayak
from .schemas import sanitize_text
from .seed_data import LANTERN_QUAY_LOCATIONS

LOCATION_BY_ID = {loc["id"]: loc for loc in LANTERN_QUAY_LOCATIONS}

CONSTELLATIONS = [
    {
        "name": "Lantern Fox",
        "sequence": ["North Star", "Amber Eye", "Tail Spark", "Harbour Glow"],
        "clue_a": "Start with 'North Star', and step 3 is 'Tail Spark'.",
        "clue_b": "Step 2 is 'Amber Eye', and finish with 'Harbour Glow'.",
        "options": ["North Star", "Amber Eye", "Tail Spark", "Harbour Glow", "Crescent Drift"],
    },
    {
        "name": "Silver Otter",
        "sequence": ["River Bend", "Pebble Shine", "Moon Ripple", "Bay Crest"],
        "clue_a": "Start with 'River Bend', and step 3 is 'Moon Ripple'.",
        "clue_b": "Step 2 is 'Pebble Shine', and finish with 'Bay Crest'.",
        "options": ["River Bend", "Pebble Shine", "Moon Ripple", "Bay Crest", "Pine Peak"],
    },
    {
        "name": "Cosy Teapot",
        "sequence": ["Steam Curl", "Warm Handle", "Spout Star", "Cup Gleam"],
        "clue_a": "Start with 'Steam Curl', and step 3 is 'Spout Star'.",
        "clue_b": "Step 2 is 'Warm Handle', and finish with 'Cup Gleam'.",
        "options": ["Steam Curl", "Warm Handle", "Spout Star", "Cup Gleam", "Cloud Veil"],
    },
]

COTTAGE_PUZZLES = [
    {
        "title": "The Tea Shelf Lock",
        "clue_a": "The cottage key hides behind a drink that is warm and green (not coffee).",
        "clue_b": "It pairs with honey and comes in a ceramic cup.",
        "answer": "Matcha Tea",
        "options": ["Iced Espresso", "Matcha Tea", "Orange Juice", "Sparkling Water"],
    },
    {
        "title": "The Harbour Clock",
        "clue_a": "The lantern bells ring once after sunset, when the hour is an even number.",
        "clue_b": "It is between 7 PM and 9 PM.",
        "answer": "8:00 PM",
        "options": ["6:30 PM", "7:00 PM", "8:00 PM", "9:00 PM"],
    },
    {
        "title": "The Garden Gate",
        "clue_a": "Turn the tile showing something that floats on the quay pond.",
        "clue_b": "It glows softly gold at dusk.",
        "answer": "Paper Lantern",
        "options": ["Pine Cone", "Paper Lantern", "Iron Anchor", "Rain Boots"],
    },
]

SPRINGS_PROMPTS = [
    "What small moment today made you smile?",
    "If we had a free Sunday with zero chores, how would you spend it?",
    "What's a cosy comfort food or drink you never get tired of?",
    "What kind of adventure feels fun rather than stressful to you?",
]

TYPING_PASSAGES = (
    "The noodles crossed three times, and Sammy called for Uncle Astra.",
    "Two lanterns floated down the quay while we waited for our satay.",
    "I said one more game, and you saved me a seat beneath the stars.",
)


def new_typing_race(round_number: int = 1) -> dict[str, Any]:
    return {
        "round": round_number,
        "passage": TYPING_PASSAGES[(round_number - 1) % len(TYPING_PASSAGES)],
        "ready": [],
        "starts_at": None,
        "finishes": {},
        "winner": None,
        "completed": False,
    }


def _play_typing_race(
    session: dict[str, Any], actor_id: str, action: str, payload: dict[str, Any],
) -> None:
    if session["location"] != "typing":
        raise ValueError("Visit Typing Lanterns together to race.")
    games = session["extra_state"]["mini_games"]
    race = games["typing"]
    if type(payload.get("round")) is not int or payload["round"] != race["round"]:
        raise ValueError("That typing round has already changed.")

    if action == "next_round" and race["completed"]:
        games["typing"] = new_typing_race(race["round"] + 1)
        return
    if action == "ready":
        if actor_id not in race["ready"]:
            race["ready"].append(actor_id)
            if len(race["ready"]) == 2:
                race["starts_at"] = time.time() + 4
        return
    if action != "finish":
        raise ValueError("Finish the current race before starting another round.")
    if actor_id in race["finishes"]:
        return
    finished_at = time.time()
    if race["starts_at"] is None or finished_at < race["starts_at"]:
        raise ValueError("Wait for the starting lantern.")
    if payload.get("text") != race["passage"]:
        raise ValueError("Match the line exactly, including punctuation.")

    race["finishes"][actor_id] = round(finished_at - race["starts_at"], 2)
    if race["winner"] is None:
        race["winner"] = actor_id
    if len(race["finishes"]) == 2:
        race["completed"] = True
        _log_activity(session, "typing", "Typing Lanterns", "Both players finished the typing race.")


def default_extra_state(user_a_id: str, user_b_id: str) -> dict[str, Any]:
    """Build initial invite and mini-game states."""
    return {
        "pending_invite": None,
        "mini_games": {
            "workshop": new_workshop(user_a_id, user_b_id),
            "typing": new_typing_race(),
            "kayak": new_kayak(),
            "cafe": {
                "server_id": user_a_id,
                "balancer_id": user_b_id,
                "step": 0,
                "target_steps": 4,
                "tilt": 0,       # -4..4; spill if |tilt| >= 4
                "delivered": 0,
                "goal": 3,
                "spills": 0,
                "completed": False,
                "feedback": "Server walks between tables while Balancer keeps the latte tray steady!",
            },
            "firepepper": {
                "griller_id": user_a_id,
                "prep_id": user_b_id,
                "prepped_skewers": 0,
                "on_grill": False,
                "cook_level": 0,  # 0 raw, 1 warm, 2 golden (serve!), 3 charred
                "served": 0,
                "goal": 3,
                "completed": False,
                "feedback": "Prep Chef seasons a satay skewer, then Grill Master cooks it to golden perfection!",
            },
            "lakeside": {
                "scout_id": user_a_id,
                "builder_id": user_b_id,
                "supplies": 0,
                "milestones": ["Pitch Cosy Tent", "Light Campfire", "Brew Lakeside Cocoa"],
                "built_count": 0,
                "completed": False,
                "feedback": "Scout explores the lakeside for supplies while Camp Builder assembles camp!",
            },
            "meadows": {
                "shepherd_id": user_a_id,
                "gatekeeper_id": user_b_id,
                "sheep_pos": 0,   # 0 meadow -> 1 path -> 2 gate -> 3 safely inside!
                "gate_open": False,
                "herded": 0,
                "goal": 3,
                "completed": False,
                "feedback": "Shepherd guides each fluffy sheep to the gate; Gatekeeper opens it at the right moment!",
            },
            "stargazer": {
                "observer_a_id": user_a_id,
                "observer_b_id": user_b_id,
                "round": 0,
                "selected": [],
                "solved": 0,
                "goal": len(CONSTELLATIONS),
                "completed": False,
                "feedback": "Combine your half of the star chart with your partner's to trace each constellation!",
            },
            "pier": {
                "angler_id": user_a_id,
                "netter_id": user_b_id,
                "cast": False,
                "distance": 3,   # 3 far -> 0 at pier
                "tension": 1,    # 0..3; snaps if > 3
                "caught": 0,
                "goal": 3,
                "completed": False,
                "feedback": "Angler casts and eases line tension while Netter reels and scoops the catch!",
            },
            "puzzle": {
                "clue_a_id": user_a_id,
                "clue_b_id": user_b_id,
                "round": 0,
                "solved": 0,
                "goal": len(COTTAGE_PUZZLES),
                "completed": False,
                "feedback": "Share your separate cottage clues to unlock all 3 cosy riddles together!",
            },
            "springs": {
                "prompt_index": 0,
                "prompt": SPRINGS_PROMPTS[0],
                "lanterns": [],   # [{"sender_id", "wish", "prompt", "sent_at"}]
                "completed": False,
                "feedback": "Float a warm paper lantern together on Serenity Springs and share a quiet thought.",
            },
        },
    }


def ensure_extra_state(session: dict[str, Any]) -> dict[str, Any]:
    """Ensure session['extra_state'] has all expected keys even for older DB rows."""
    ua = session["user_a_id"]
    ub = session["user_b_id"]
    defaults = default_extra_state(ua, ub)
    extra = session.setdefault("extra_state", {})
    if "pending_invite" not in extra:
        extra["pending_invite"] = None
    if "hooman_call" not in extra:
        extra["hooman_call"] = None
    mg = extra.setdefault("mini_games", {})
    for key, val in defaults["mini_games"].items():
        if key not in mg:
            mg[key] = val
    return extra


def _log_activity(session: dict[str, Any], activity_type: str, title: str, summary: str) -> None:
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


def handle_game_invite(
    session: dict[str, Any],
    actor_id: str,
    action: str,
    location_id: str = "",
) -> dict[str, Any]:
    """Coordinate mutual game selection invites on Lantern Quay."""
    user_a = session["user_a_id"]
    user_b = session["user_b_id"]
    if actor_id not in (user_a, user_b):
        raise PermissionError("Not a participant in this Lantern Quay session.")

    extra = ensure_extra_state(session)
    partner_id = user_b if actor_id == user_a else user_a

    if action == "send":
        if location_id not in LOCATION_BY_ID:
            raise ValueError("Unknown Lantern Quay location.")
        loc = LOCATION_BY_ID[location_id]
        extra["pending_invite"] = {
            "location_id": location_id,
            "location_name": loc["name"],
            "location_emoji": loc["emoji"],
            "invited_by": actor_id,
            "invited_to": partner_id,
            "status": "pending",
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        return session

    if action == "cancel":
        inv = extra.get("pending_invite")
        if inv and inv.get("invited_by") == actor_id:
            extra["pending_invite"] = None
        return session

    if action == "decline":
        inv = extra.get("pending_invite")
        if not inv:
            return session
        extra["pending_invite"] = None
        return session

    if action == "accept":
        inv = extra.get("pending_invite")
        if not inv or inv.get("status") != "pending":
            raise ValueError("No pending game invite to accept.")
        if inv.get("invited_to") != actor_id:
            raise PermissionError("Waiting for your partner to accept this game invite.")
        session["location"] = inv["location_id"]
        session["current_game"] = inv["location_id"]
        extra["pending_invite"] = None
        return session

    if action == "demo_join":
        # Clearly-labelled single-device Local Co-op Demo shortcut
        inv = extra.get("pending_invite")
        target = location_id or (inv["location_id"] if inv else "")
        if target not in LOCATION_BY_ID:
            raise ValueError("Invalid location.")
        session["location"] = target
        session["current_game"] = target
        extra["pending_invite"] = None
        return session

    raise ValueError(f"Unknown invite action: {action}")


def handle_minigame_action(
    session: dict[str, Any],
    actor_id: str,
    game_id: str,
    action: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Server-authoritative asymmetric cooperative logic for Lantern Quay."""
    ua = session["user_a_id"]
    ub = session["user_b_id"]
    if actor_id not in (ua, ub):
        raise PermissionError("Not a participant in this Lantern Quay session.")

    extra = ensure_extra_state(session)
    mg = extra["mini_games"]
    if game_id not in mg:
        raise ValueError(f"Unknown mini-game: {game_id}")

    if game_id == "typing":
        _play_typing_race(session, actor_id, action, payload)
        return session

    if game_id == "kayak":
        game = mg[game_id]
        if session["location"] != "kayak":
            raise ValueError("Visit Moonlight Kayaks together to paddle.")
        trip = payload.get("trip")
        if action == "new_trip" and type(trip) is int and trip == game["trip"] - 1:
            return session
        if type(trip) is not int or trip != game["trip"]:
            raise ValueError("This kayak trip has already changed.")
        now = time.time()
        side = "left" if actor_id == ua else "right"
        if action == "new_trip" and (game["completed"] or kayak_has_timed_out(game, now)):
            mg[game_id] = new_kayak(game["trip"] + 1)
        elif action == "ready":
            ready_kayak(game, side, now)
        elif action == "paddle":
            was_completed = game["completed"]
            paddle(game, side, payload.get("stroke"), now)
            if game["completed"] and not was_completed:
                _log_activity(session, "kayak", "Moonlight Kayaks", "Paddled a tandem kayak to the moonlit dock.")
        else:
            raise ValueError("Finish this trip to start another.")
        return session

    if game_id == "workshop":
        if session["location"] != "workshop":
            raise ValueError("Visit Lantern Lab together to work on the app.")
        game = mg[game_id]
        if action == "new_project":
            if type(payload.get("version")) is not int or payload["version"] != game["version"] or not game["completed"]:
                raise ValueError("Finish testing the current app together before starting a new one.")
            mg[game_id] = new_workshop(game["maker_id"], game["designer_id"], game["version"] + 1)
        else:
            was_completed = game["completed"]
            run_workshop(game, actor_id, action, payload)
            if game["completed"] and not was_completed:
                _log_activity(
                    session, "workshop", "Lantern Lab",
                    f"Built and tested {game['design']['name']} together.",
                )
        return session

    if action == "reset":
        mg[game_id] = default_extra_state(ua, ub)["mini_games"][game_id]
        restart_wingmate_round(session, game_id)
        return session

    g = mg[game_id]

    # 1. Little Café — Server moves, Balancer steadies tray
    if game_id == "cafe":
        if action == "swap_roles":
            g["server_id"], g["balancer_id"] = g["balancer_id"], g["server_id"]
            g["feedback"] = "Roles swapped! Try carrying or balancing from the other side."
            return session
        if action == "step_forward":
            if actor_id != g["server_id"]:
                raise PermissionError("Only the Café Server can step forward to the next table.")
            if g["completed"]:
                return session
            drift = 2 if (g["step"] + g["delivered"]) % 2 == 0 else -2
            g["step"] += 1
            g["tilt"] += drift
            if abs(g["tilt"]) >= 4:
                g["spills"] += 1
                g["step"] = 0
                g["tilt"] = 0
                g["feedback"] = "Whoops, foamy splash! Laugh it off and start this latte fresh together!"
            elif g["step"] >= g["target_steps"]:
                g["delivered"] += 1
                g["step"] = 0
                g["tilt"] = 0
                if g["delivered"] >= g["goal"]:
                    g["completed"] = True
                    g["feedback"] = "All 3 drinks delivered! Best café duo in Lantern Quay! ☕"
                    _log_activity(session, "cafe", "Little Café — Drink Delivery", "Delivered 3 cosy drinks together.")
                else:
                    g["feedback"] = f"Latte #{g['delivered']} served warm! Ready for the next order!"
            else:
                g["feedback"] = f"Step {g['step']}/{g['target_steps']} — tray tilted {'right' if g['tilt'] > 0 else 'left'}! Balancer, steady it!"
            return session
        if action in ("tilt_left", "tilt_right"):
            if actor_id != g["balancer_id"]:
                raise PermissionError("Only the Tray Balancer can steady the tray.")
            delta = -1 if action == "tilt_left" else 1
            g["tilt"] = max(-3, min(3, g["tilt"] + delta))
            g["feedback"] = "Nice balance! Tray is steady—Server can take another step." if abs(g["tilt"]) <= 1 else "Keep steadying toward center!"
            return session

    # 2. Firepepper Patch — Prep Chef seasons & serves, Grill Master flips
    if game_id == "firepepper":
        if action == "swap_roles":
            g["griller_id"], g["prep_id"] = g["prep_id"], g["griller_id"]
            g["feedback"] = "Swapped aprons! New Grill Master & Prep Chef."
            return session
        if action == "prep_skewer":
            if actor_id != g["prep_id"]:
                raise PermissionError("Only the Prep Chef can season and place skewers.")
            if g["on_grill"]:
                raise ValueError("There's already a skewer sizzling on the grill!")
            g["prepped_skewers"] += 1
            g["on_grill"] = True
            g["cook_level"] = 0
            g["feedback"] = "Fresh spiced satay on the grill! Grill Master, flip twice for golden perfection!"
            return session
        if action == "flip_grill":
            if actor_id != g["griller_id"]:
                raise PermissionError("Only the Grill Master can flip skewers on the grill.")
            if not g["on_grill"]:
                raise ValueError("Ask the Prep Chef to place a skewer on the grill first!")
            g["cook_level"] += 1
            if g["cook_level"] == 1:
                g["feedback"] = "Sizzling nicely (1/2)! One more flip for golden perfection!"
            elif g["cook_level"] == 2:
                g["feedback"] = "Golden perfection! Prep Chef, plate & serve it now!"
            else:
                g["on_grill"] = False
                g["cook_level"] = 0
                g["feedback"] = "Oops, extra crispy! Prep Chef, toss on a fresh skewer!"
            return session
        if action == "serve_plate":
            if actor_id != g["prep_id"]:
                raise PermissionError("Only the Prep Chef can plate and serve.")
            if not g["on_grill"] or g["cook_level"] != 2:
                raise ValueError("Wait until the Grill Master cooks it to golden (2/2)!")
            g["on_grill"] = False
            g["cook_level"] = 0
            g["served"] += 1
            if g["served"] >= g["goal"]:
                g["completed"] = True
                g["feedback"] = "3 sizzling satay plates served! Delicious teamwork! 🍢"
                _log_activity(session, "firepepper", "Firepepper Patch — Satay BBQ", "Prepared and grilled 3 satay plates together.")
            else:
                g["feedback"] = f"Plate #{g['served']} served! Prep the next skewer when ready."
            return session

    # 3. Lakeside Retreat — Scout gathers, Builder sets up camp
    if game_id == "lakeside":
        if action == "swap_roles":
            g["scout_id"], g["builder_id"] = g["builder_id"], g["scout_id"]
            g["feedback"] = "Swapped roles between Trail Scout and Camp Builder."
            return session
        if action == "gather_supply":
            if actor_id != g["scout_id"]:
                raise PermissionError("Only the Trail Scout can forage lakeside supplies.")
            if g["completed"]:
                return session
            g["supplies"] = min(3, g["supplies"] + 1)
            g["feedback"] = f"Found lakeside supplies ({g['supplies']} ready)! Camp Builder can assemble the next milestone."
            return session
        if action == "build_camp":
            if actor_id != g["builder_id"]:
                raise PermissionError("Only the Camp Builder can assemble camp milestones.")
            if g["supplies"] < 1:
                raise ValueError("Need the Trail Scout to gather supplies first!")
            if g["completed"]:
                return session
            g["supplies"] -= 1
            milestone = g["milestones"][g["built_count"]]
            g["built_count"] += 1
            if g["built_count"] >= len(g["milestones"]):
                g["completed"] = True
                g["feedback"] = "Camp is glowing by the water with warm cocoa! ⛺✨"
                _log_activity(session, "lakeside", "Lakeside Retreat — Camp Setup", "Built a cosy lakeside camp together.")
            else:
                g["feedback"] = f"Completed '{milestone}'! Ready for '{g['milestones'][g['built_count']]}'."
            return session

    # 4. Fluffy Meadows — Shepherd guides sheep, Gatekeeper controls gate
    if game_id == "meadows":
        if action == "swap_roles":
            g["shepherd_id"], g["gatekeeper_id"] = g["gatekeeper_id"], g["shepherd_id"]
            g["feedback"] = "Swapped roles between Shepherd and Gatekeeper!"
            return session
        if action == "toggle_gate":
            if actor_id != g["gatekeeper_id"]:
                raise PermissionError("Only the Gatekeeper can open or close the meadow gate.")
            g["gate_open"] = not g["gate_open"]
            g["feedback"] = "Gate is OPEN—Shepherd can guide the sheep inside!" if g["gate_open"] else "Gate is CLOSED—cozy and safe."
            return session
        if action == "guide_sheep":
            if actor_id != g["shepherd_id"]:
                raise PermissionError("Only the Shepherd can guide the fluffy sheep.")
            if g["completed"]:
                return session
            if g["sheep_pos"] < 2:
                g["sheep_pos"] += 1
                g["feedback"] = "Baa! Sheep trotted closer to the wooden gate!" if g["sheep_pos"] == 1 else "Sheep is right at the gate—Gatekeeper, open it!"
            else:
                if not g["gate_open"]:
                    g["feedback"] = "Boop! The gate is closed—ask Gatekeeper to open it first!"
                else:
                    g["herded"] += 1
                    g["sheep_pos"] = 0
                    g["gate_open"] = False
                    if g["herded"] >= g["goal"]:
                        g["completed"] = True
                        g["feedback"] = "All 3 fluffy sheep are tucked safely in the meadow pen! 🐑💛"
                        _log_activity(session, "meadows", "Fluffy Meadows — Sheep Herding", "Guided 3 fluffy sheep safely home.")
                    else:
                        g["feedback"] = f"Sheep #{g['herded']} is safely inside! Next woolly friend is ready."
            return session

    # 5. Stargazer Hill — Partial star clues, connect constellation together
    if game_id == "stargazer":
        if action == "pick_star":
            if g["completed"]:
                return session
            star = str(payload.get("star", "")).strip()
            current = CONSTELLATIONS[g["round"]]
            expected_idx = len(g["selected"])
            # Enforce alternating or collaborative picks (even indices = A, odd indices = B)
            expected_actor = g["observer_a_id"] if expected_idx % 2 == 0 else g["observer_b_id"]
            if actor_id != expected_actor:
                raise PermissionError("It's your partner's turn to connect the next star using their clue!")
            if star == current["sequence"][expected_idx]:
                g["selected"].append(star)
                if len(g["selected"]) == len(current["sequence"]):
                    g["solved"] += 1
                    g["selected"] = []
                    if g["round"] + 1 >= len(CONSTELLATIONS):
                        g["completed"] = True
                        g["feedback"] = "All 3 Lantern Quay constellations shine across the night sky! ✨"
                        _log_activity(session, "stargazer", "Stargazer Hill — Constellations", "Connected 3 constellations using shared star clues.")
                    else:
                        g["round"] += 1
                        g["feedback"] = f"Completed '{current['name']}'! Next constellation: {CONSTELLATIONS[g['round']]['name']}."
                else:
                    g["feedback"] = f"Connected '{star}'! Partner, check your sky chart for step {len(g['selected']) + 1}."
            else:
                g["feedback"] = f"'{star}' twinkled softly, not quite step {expected_idx + 1}—compare your clues and try again!"
            return session

    # 6. Seaside Pier — Angler casts & eases tension, Netter reels & scoops
    if game_id == "pier":
        if action == "swap_roles":
            g["angler_id"], g["netter_id"] = g["netter_id"], g["angler_id"]
            g["feedback"] = "Swapped rod and landing net!"
            return session
        if action == "cast_line":
            if actor_id != g["angler_id"]:
                raise PermissionError("Only the Angler can cast the fishing line.")
            g["cast"] = True
            g["distance"] = 3
            g["tension"] = 1
            g["feedback"] = "Splash! Something's nibbling—Netter, start reeling gently!"
            return session
        if action == "ease_tension":
            if actor_id != g["angler_id"]:
                raise PermissionError("Only the Angler can ease line tension.")
            if not g["cast"]:
                raise ValueError("Cast the line first!")
            g["tension"] = max(0, g["tension"] - 2)
            g["feedback"] = "Line slackened smoothly! Safe for Netter to reel closer."
            return session
        if action == "reel_in":
            if actor_id != g["netter_id"]:
                raise PermissionError("Only the Netter can reel in and scoop.")
            if not g["cast"]:
                raise ValueError("Wait for the Angler to cast first!")
            if g["distance"] == 0:
                g["cast"] = False
                g["caught"] += 1
                if g["caught"] >= g["goal"]:
                    g["completed"] = True
                    g["feedback"] = "3 Lantern Bay catches scooped (and safely admired)! 🎣✨"
                    _log_activity(session, "pier", "Seaside Pier — Co-op Fishing", "Reeled and netted 3 harbour catches together.")
                else:
                    g["feedback"] = f"Nice scoop! Catch #{g['caught']} landed—Angler, cast again!"
                return session
            g["tension"] += 2
            if g["tension"] > 3:
                g["cast"] = False
                g["tension"] = 0
                g["distance"] = 3
                g["feedback"] = "The fish wiggled free! Have the Angler ease tension before reeling too fast."
            else:
                g["distance"] = max(0, g["distance"] - 1)
                g["feedback"] = (
                    "Right by the pier! Netter, click Scoop Net now!"
                    if g["distance"] == 0
                    else f"Reeled closer (distance {g['distance']})—Angler, ease tension so the line stays gentle!"
                )
            return session

    # 7. Puzzle Cottage — Two clue halves, submit answer together
    if game_id == "puzzle":
        if action == "submit_answer":
            if g["completed"]:
                return session
            ans = str(payload.get("answer", "")).strip()
            puz = COTTAGE_PUZZLES[g["round"]]
            if ans == puz["answer"]:
                g["solved"] += 1
                if g["round"] + 1 >= len(COTTAGE_PUZZLES):
                    g["completed"] = True
                    g["feedback"] = "You unlocked all 3 Puzzle Cottage riddles together! 🧩🏡"
                    _log_activity(session, "puzzle", "Puzzle Cottage — Co-op Riddles", "Solved 3 two-part riddles together.")
                else:
                    g["round"] += 1
                    g["feedback"] = f"Click! '{puz['title']}' solved! Next up: {COTTAGE_PUZZLES[g['round']]['title']}."
            else:
                g["feedback"] = f"'{ans}' didn't open the latch—compare Clue A and Clue B together!"
            return session

    # 8. Serenity Springs — Quiet floating lanterns & companionship
    if game_id == "springs":
        if action == "next_prompt":
            g["prompt_index"] = (g["prompt_index"] + 1) % len(SPRINGS_PROMPTS)
            g["prompt"] = SPRINGS_PROMPTS[g["prompt_index"]]
            return session
        if action == "float_lantern":
            wish, _ = sanitize_text(payload.get("wish", ""), max_len=240)
            if not wish:
                raise ValueError("Write a short thought or lantern wish first.")
            g["lanterns"].append(
                {
                    "sender_id": actor_id,
                    "wish": wish,
                    "prompt": g["prompt"],
                    "sent_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                }
            )
            senders = {item["sender_id"] for item in g["lanterns"]}
            if ua in senders and ub in senders and not g["completed"]:
                g["completed"] = True
                g["feedback"] = "Both of your lanterns are glowing softly across Serenity Springs. 🪷✨"
                _log_activity(session, "springs", "Serenity Springs — Floating Lanterns", "Shared quiet lantern reflections together.")
            else:
                g["feedback"] = "Your lantern is floating on the pond—waiting for your companion whenever they're ready."
            return session

    raise ValueError(f"Unsupported action '{action}' for mini-game '{game_id}'.")


def handle_hooman_call(
    session: dict[str, Any],
    actor_id: str,
    action: str,
    payload: dict[str, Any],
    *,
    callee_profile: dict[str, Any] | None = None,
    caller_name: str = "",
    orchestrator: Any = None,
) -> dict[str, Any]:
    """Manage a playful Hooman Chat voice/icebreaker call with optional shy AI Wingmate pickup."""
    ua = session["user_a_id"]
    ub = session["user_b_id"]
    if actor_id not in (ua, ub):
        raise PermissionError("Not a participant in this session.")

    if not session.get("connection_consent", {}).get("messaging_unlocked"):
        raise PermissionError("Both humans must consent to private messaging before calling.")

    extra = ensure_extra_state(session)
    partner_id = ub if actor_id == ua else ua
    call = extra.get("hooman_call")

    if action == "start":
        extra["hooman_call"] = {
            "status": "ringing",  # ringing | ai_wingmate | live_human
            "caller_id": actor_id,
            "callee_id": partner_id,
            "answered_by": None,
            "ai_source": None,
            "started_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "transcript": [],
        }
        return session

    if action in ("cancel", "decline", "end"):
        extra["hooman_call"] = None
        return session

    if not call:
        raise ValueError("No active call right now.")

    if action == "pickup_human":
        call["status"] = "live_human"
        call["answered_by"] = "human"
        call["transcript"].append(
            {
                "speaker": "system",
                "speaker_id": actor_id,
                "text": "📞 Connected directly! Both humans are on the call now.",
                "is_ai": False,
            }
        )
        return session

    if action == "ai_pickup":
        if not callee_profile or not orchestrator:
            raise ValueError("AI Wingmate pickup requires callee profile and orchestrator.")
        reply_info = orchestrator.generate_shy_wingmate_call_reply(
            callee_profile,
            caller_name=caller_name,
            caller_line="",
            transcript=call.get("transcript", []),
        )
        call["status"] = "ai_wingmate"
        call["answered_by"] = "ai_wingmate"
        call["ai_source"] = reply_info["source"]
        call["transcript"].append(
            {
                "speaker": "ai_wingmate",
                "speaker_id": call["callee_id"],
                "text": reply_info["reply"],
                "is_ai": True,
            }
        )
        return session

    if action == "talk":
        text, _ = sanitize_text(payload.get("text", ""), max_len=320)
        if not text:
            raise ValueError("Say something first!")
        call["transcript"].append(
            {
                "speaker": "human",
                "speaker_id": actor_id,
                "text": text,
                "is_ai": False,
            }
        )
        # If AI Wingmate is hosting the shy call and the caller speaks, AI Wingmate replies warmly
        if (
            call["status"] == "ai_wingmate"
            and actor_id == call["caller_id"]
            and callee_profile
            and orchestrator
        ):
            reply_info = orchestrator.generate_shy_wingmate_call_reply(
                callee_profile,
                caller_name=caller_name,
                caller_line=text,
                transcript=call["transcript"],
            )
            call["ai_source"] = reply_info["source"]
            call["transcript"].append(
                {
                    "speaker": "ai_wingmate",
                    "speaker_id": call["callee_id"],
                    "text": reply_info["reply"],
                    "is_ai": True,
                }
            )
        return session

    raise ValueError(f"Unknown call action: {action}")

