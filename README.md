# Wingmate — Let your AI break the ice.

> **Play together. Connect naturally.**  
> *My AI talks to your AI before I talk to you.*

Wingmate is an AI-to-AI matchmaking and cooperative virtual dating hackathon MVP built around five architectural layers: existing personal AI assistants, an MCP interoperability gateway, a Gemini matchmaking orchestrator, the **Lantern Quay** virtual world, and the **Heart-to-Heart** emotional check-in.

---

## Implemented vs. Simulated / Future Capabilities

| Layer / Feature | Implemented Now | Simulated / Future |
|---|---|---|
| **Profile Schema & Privacy Guards** | User-reviewed JSON import (`wingmate/schemas.py`), provenance (`explicit`, `tentative`, `unknown`, `approved`), field-level sharing toggles, PII/medical/financial scrubbing, revoke & delete | Production cloud identity (Firebase Auth / Firestore) |
| **MCP Interoperability Gateway (Layer 2)** | Real JSON-RPC 2.0 `POST /mcp` endpoint & `mcp_stdio.py` exposing all 13 Wingmate tools with bearer-token auth | OAuth integrations with external consumer chat apps (Mode A cards remain labelled *MCP Gateway Ready* until connected) |
| **Gemini Matchmaking Orchestrator (Layer 3)** | Real server-side Gemini REST calls (`gemini_orchestrator.py`) with isolated agent contexts, bounded turns, JSON validation, explainable recommendations (no % score), and Cinema prompts | Automatic deterministic fallback (`simulated_fallback`) when `GEMINI_API_KEY` is unset or unreachable |
| **Virtual World — Lantern Quay (Layer 4)** | Interactive illustrated SVG map, **Bowling Together** (5 rounds, asymmetric Thrower/Navigator controls, role swap, team score), **Cosy Cinema — Pick Your Flick** (server-hidden locked picks, simultaneous reveal) | 8 additional map locations (*Little Café*, *Firepepper Patch*, *Lakeside Retreat*, *Fluffy Meadows*, *Stargazer Hill*, *Seaside Pier*, *Puzzle Cottage*, *Serenity Springs*) marked *Coming Soon* |
| **Heart-to-Heart & Consent (Layer 5)** | Configurable adventure threshold (default `2` in Demo Mode, `5` standard), alpine lake starry scene, `"Are you happy with me?"`, voluntary replies, no timers/AI answers, double-consent contact exchange, block/report | Multi-device WebSocket push (currently uses 4s polling + optional single-window Demo Persona Switcher) |

---

## Local Setup & Run (Python 3.11, Zero External Dependencies)

1. Copy `.env.example` to `.env` and add your Gemini API key (optional—without a key, Wingmate runs in clearly labelled Simulated Fallback mode):
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `.env`:
   ```env
   GEMINI_API_KEY=your_key_here
   ```
2. Start the server:
   ```powershell
   python server.py
   ```
3. Open [http://127.0.0.1:8080](http://127.0.0.1:8080) in your browser.
4. Run automated tests:
   ```powershell
   python -m unittest discover -s tests -v
   ```

---

## Deploying from Google Cloud Shell (Cloud Run)

1. Push this repository to GitHub (or upload it into Cloud Shell).
2. In Cloud Shell:
   ```bash
   git clone <your-repo-url>
   cd wingmate
   gcloud run deploy wingmate \
     --source . \
     --platform managed \
     --region us-central1 \
     --allow-unauthenticated \
     --set-env-vars "GEMINI_API_KEY=YOUR_KEY,GEMINI_MODEL=gemini-2.5-flash,DEMO_ADVENTURE_THRESHOLD=2"
   ```
3. Note: The hackathon MVP stores state in local SQLite (`data/wingmate.db`), which is ephemeral on Cloud Run container restarts; for production persistence, swap `wingmate/db.py` to Firestore.

---

## Psychological Inspiration Disclaimer

Wingmate is inspired by academic research on cooperative play, interdependence, interpersonal synchrony, shared humour, and self-expansion (Depping & Mandryk 2017; Robinson et al. 2020; Fraley & Aron 2004; Aron et al. 2000). These benefits have not been experimentally validated for Wingmate, and Wingmate never claims AI can predict love or romantic chemistry.
