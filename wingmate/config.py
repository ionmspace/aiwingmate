"""Configuration and environment loading for Wingmate."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
OPENAI_SECRET_REFERENCE = re.compile(
    r"(?:projects/[^/]+/secrets/)?OPENAI_API_KEY(?::(?:latest|\d+)|/versions/(?:latest|\d+))?",
    re.IGNORECASE,
)


def _load_dotenv(dotenv_path: Path) -> None:
    """Load simple KEY=VALUE pairs from a .env file into os.environ if unset."""
    if not dotenv_path.exists():
        return
    try:
        raw_lines = dotenv_path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return

    for line in raw_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and (
            (value.startswith('"') and value.endswith('"'))
            or (value.startswith("'") and value.endswith("'"))
        ):
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


_load_dotenv(BASE_DIR / ".env")


@dataclass(frozen=True)
class Settings:
    """Server-side runtime configuration."""

    host: str
    port: int
    db_path: Path
    gemini_api_key: str
    gemini_model: str
    max_agent_turns: int
    adventure_threshold: int
    demo_adventure_threshold: int
    rate_limit_per_minute: int
    openai_api_key: str = ""
    openai_model: str = "gpt-4.1-mini"
    ai_provider: str = "auto"
    public_base_url: str = ""
    google_client_id: str = ""
    google_client_secret: str = ""
    chatgpt_client_id: str = ""
    chatgpt_client_secret: str = ""
    database_url: str = field(default="", repr=False)
    mcp_public_enabled: bool = False
    mcp_draft_connector: bool = False

    @property
    def gemini_enabled(self) -> bool:
        return bool(self.gemini_api_key.strip())

    @property
    def openai_enabled(self) -> bool:
        key = self.openai_api_key.strip()
        return bool(key and not OPENAI_SECRET_REFERENCE.fullmatch(key))

    @property
    def active_ai_provider(self) -> str:
        if self.ai_provider == "simulated":
            return "simulated_fallback"
        if self.ai_provider in ("auto", "openai") and self.openai_enabled:
            return "openai"
        if self.ai_provider in ("auto", "gemini") and self.gemini_enabled:
            return "gemini"
        return "simulated_fallback"

    def ai_status(self) -> dict[str, str | bool]:
        provider = self.active_ai_provider
        models = {"openai": self.openai_model, "gemini": self.gemini_model}
        return {
            "ai_provider": provider,
            "ai_model": models.get(provider, ""),
            "ai_configured": provider in models,
        }


def _int_env(name: str, default: int, minimum: int = 1, maximum: int = 10000) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        val = int(raw)
        return max(minimum, min(maximum, val))
    except ValueError:
        return default


def load_settings() -> Settings:
    """Build current Settings from environment variables."""
    _load_dotenv(BASE_DIR / ".env")
    database_url = os.environ.get("WINGMATE_DATABASE_URL", "").strip()
    db_raw = os.environ.get("WINGMATE_DB_PATH", "").strip()
    db_path = Path(db_raw) if db_raw else BASE_DIR / "data" / "wingmate.db"
    if not database_url:
        db_path.parent.mkdir(parents=True, exist_ok=True)
    ai_provider = os.environ.get("WINGMATE_AI_PROVIDER", "auto").strip().lower()
    if ai_provider not in ("auto", "openai", "gemini", "simulated"):
        raise ValueError("WINGMATE_AI_PROVIDER must be auto, openai, gemini, or simulated.")
    return Settings(
        host=os.environ.get("HOST", "0.0.0.0"),
        port=_int_env("PORT", 8080, 1, 65535),
        db_path=db_path,
        gemini_api_key=os.environ.get("GEMINI_API_KEY", "").strip(),
        gemini_model=os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip()
        or "gemini-2.5-flash",
        max_agent_turns=_int_env("MAX_AGENT_TURNS", 6, 2, 12),
        adventure_threshold=_int_env("ADVENTURE_THRESHOLD", 5, 1, 20),
        demo_adventure_threshold=_int_env("DEMO_ADVENTURE_THRESHOLD", 2, 1, 10),
        rate_limit_per_minute=_int_env("RATE_LIMIT_PER_MINUTE", 180, 20, 2000),
        openai_api_key=os.environ.get("OPENAI_API_KEY", "").strip(),
        openai_model=os.environ.get("OPENAI_MODEL", "").strip() or "gpt-4.1-mini",
        ai_provider=ai_provider,
        public_base_url=os.environ.get("PUBLIC_BASE_URL", "").strip().rstrip("/"),
        google_client_id=os.environ.get("GOOGLE_CLIENT_ID", "").strip(),
        google_client_secret=os.environ.get("GOOGLE_CLIENT_SECRET", "").strip(),
        chatgpt_client_id=os.environ.get("CHATGPT_CLIENT_ID", "").strip(),
        chatgpt_client_secret=os.environ.get("CHATGPT_CLIENT_SECRET", "").strip(),
        database_url=database_url,
        mcp_public_enabled=os.environ.get("WINGMATE_MCP_PUBLIC_ENABLED", "").strip().lower() in ("1", "true"),
        mcp_draft_connector=os.environ.get("WINGMATE_MCP_DRAFT_CONNECTOR", "").strip().lower() in ("1", "true"),
    )
