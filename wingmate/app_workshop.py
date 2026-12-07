"""Lantern Lab's shared state and playable mini-app presets."""

from __future__ import annotations

from typing import Any

from .schemas import sanitize_text

WORKSHOP_CATALOG = {
    "themes": {
        "harbour": "Moonlit Harbour",
        "citrus": "Citrus Pop",
        "orchid": "Orchid Night",
    },
    "behaviors": {
        "garden": {
            "name": "Grow a garden", "button": "Water it",
            "initial": ["🫘", "A seed in the soil"],
            "results": [["🌱", "Hello, little sprout"], ["🌿", "It's growing!"], ["🌷", "First bloom!"]],
        },
        "lanterns": {
            "name": "Light the quay", "button": "Light a lantern",
            "initial": ["🌙", "The quay is dark"],
            "results": [["🏮", "The first lantern is lit"], ["🏮 🏮", "The quay is glowing"], ["✨", "A whole night of light"]],
        },
        "outings": {
            "name": "Pick a tiny date", "button": "Pick for us",
            "initial": ["💭", "What should we try together?"],
            "results": [["🍵", "Tea and a walk"], ["🎬", "A cosy film night"], ["🌅", "Catch the sunset"], ["📚", "Find a book for each other"]],
        },
    },
}


def new_workshop(designer: str, maker: str, version: int = 1) -> dict[str, Any]:
    return {
        "version": version,
        "designer_id": designer,
        "maker_id": maker,
        "design": None,
        "behavior": None,
        "uses": 0,
        "tested_by": [],
        "completed": False,
    }


def run_workshop(
    game: dict[str, Any], actor: str, action: str, payload: dict[str, Any],
) -> None:
    if type(payload.get("version")) is not int or payload["version"] != game["version"]:
        raise ValueError("This app has changed. Return to the latest project before continuing.")
    if action == "save_design":
        if actor != game["designer_id"]:
            raise PermissionError("The designer chooses the name and colours.")
        name, _ = sanitize_text(payload.get("name", ""), max_len=42)
        theme = str(payload.get("theme", ""))
        if not isinstance(payload.get("name"), str) or not name or theme not in WORKSHOP_CATALOG["themes"]:
            raise ValueError("Give your app a name and choose a theme.")
        design = {"name": name, "theme": theme}
        if game["design"] is not None and game["design"] != design:
            raise ValueError("This design is already submitted.")
        game["design"] = design
    elif action == "save_behavior":
        if actor != game["maker_id"]:
            raise PermissionError("The maker gives the button its job.")
        behavior = str(payload.get("behavior", ""))
        if behavior not in WORKSHOP_CATALOG["behaviors"]:
            raise ValueError("Choose what the button should do.")
        if game["behavior"] is not None and game["behavior"] != behavior:
            raise ValueError("This button is already submitted.")
        game["behavior"] = behavior
    elif action == "try_app":
        if not game["design"] or not game["behavior"]:
            raise ValueError("Both partners must submit their part before the app can run.")
        game["uses"] += 1
        if actor not in game["tested_by"]:
            game["tested_by"].append(actor)
        game["completed"] = set(game["tested_by"]) == {game["designer_id"], game["maker_id"]}
    else:
        raise ValueError("Unknown Lantern Lab action.")
