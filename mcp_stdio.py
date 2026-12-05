"""Standalone stdio MCP server exposing Wingmate interoperability tools."""

from __future__ import annotations

import json
import sys

from wingmate.config import load_settings
from wingmate.db import WingmateDB
from wingmate.gemini_orchestrator import GeminiOrchestrator
from wingmate.mcp_gateway import MCPGateway


def main() -> None:
    settings = load_settings()
    db = WingmateDB(settings.db_path)
    orchestrator = GeminiOrchestrator(settings)
    gateway = MCPGateway(db, orchestrator, settings)

    try:
        for line in sys.stdin:
            raw = line.strip()
            if not raw:
                continue
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                err = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
                sys.stdout.write(json.dumps(err) + "\n")
                sys.stdout.flush()
                continue
            response = gateway.handle_jsonrpc(payload)
            sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    finally:
        db.close()


if __name__ == "__main__":
    main()
