"""Standalone stdio MCP server exposing Wingmate interoperability tools.

Usage in Claude Desktop / Cursor / Antigravity mcp_config.json:
{
  "mcpServers": {
    "wingmate": {
      "command": "python",
      "args": ["C:/Users/USER/wingmate/mcp_stdio.py"],
      "env": {
        "WINGMATE_MCP_TOKEN": "wm_your_token_here"
      }
    }
  }
}
"""

from __future__ import annotations

import json
import os
import sys

from wingmate.config import load_settings
from wingmate.db import WingmateDB
from wingmate.gemini_orchestrator import WingmateOrchestrator
from wingmate.mcp_gateway import MCPGateway


def main() -> None:
    settings = load_settings()
    db = WingmateDB(settings.db_path, database_url=settings.database_url)
    orchestrator = WingmateOrchestrator(settings)
    gateway = MCPGateway(db, orchestrator, settings)
    session_token = os.environ.get("WINGMATE_MCP_TOKEN", "").strip() or None

    try:
        for line in sys.stdin:
            raw = line.strip()
            if not raw:
                continue
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                err = {
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32700, "message": "Parse error"},
                }
                sys.stdout.write(json.dumps(err) + "\n")
                sys.stdout.flush()
                continue

            response = gateway.handle_jsonrpc(payload, auth_token=session_token)
            if response is None:
                continue

            # If register_wingmate succeeded in this stdio session, remember token automatically
            if (
                payload.get("method") == "tools/call"
                and (payload.get("params") or {}).get("name") == "register_wingmate"
                and "result" in response
            ):
                new_tok = (
                    response["result"]
                    .get("structuredContent", {})
                    .get("session", {})
                    .get("token")
                )
                if new_tok:
                    session_token = new_tok

            sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    finally:
        db.close()


if __name__ == "__main__":
    main()
