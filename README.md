# Wingmate
**Let your AI break the ice. Play together. Decide for yourselves.**

First dates can feel like interviews. Wingmate gives two people something to do together before asking them to decide whether they want to keep talking. Bring a profile from an AI you already use, review what you’re willing to share, and let Gemini suggest a first activity. Then play a round together in **Lantern Quay**.

> My AI talks to your AI before I talk to you. The AIs can suggest the first move. The people decide what happens next.

## Try the demo

1. **Bring a profile.** Use two fictional profiles or import a profile from your own assistant. Review the fields and choose what Wingmate can share. No API key or chat-history export is required for profile import.
2. **Get an icebreaker.** Gemini compares the approved details and explains why an activity might suit both people. There’s no compatibility score.
3. **Play together.** In **Bowling Together**, one player aims and rolls while the other helps steer. Swap roles next round. In **Cosy Cinema**, both players lock in a pick before the reveal.
4. **Decide privately.** After the required activities, **Heart-to-Heart** gives each person a chance to say whether they want to continue. They can pass. Wingmate never answers for them, and contact details aren’t exchanged without consent from both people.

## What’s working, and what’s still a prototype

| Feature | Status |
| --- | --- |
| Profile import | Review and edit imported JSON, approve individual fields, revoke sharing, or delete the profile. |
| Gemini suggestions | Server-side Gemini calls when configured. If Gemini is unavailable, Wingmate labels the result **Simulated Fallback**. |
| Lantern Quay | An illustrated map with co-op activities. Bowling and Cinema are the recommended demo route. |
| Heart-to-Heart | A voluntary check-in, mutual consent for contact exchange, and block/report controls. |
| Bring your own AI | Profile import is the demo-ready path. The MCP gateway exposes Wingmate tools to compatible clients. Direct sign-in depends on the provider and deployment; the gateway does not import anyone’s chat history. |
| Accounts and storage | Prototype accounts and local SQLite. Production identity, durable storage, and a full privacy and security review are future work. Use fictional data in the public demo. |

## Run locally

Requires **Python 3.11**. The demo server has no external Python dependencies.

```powershell
Copy-Item .env.example .env
python server.py
```

Open [localhost:8080](http://127.0.0.1:8080). For live Gemini suggestions, set `GEMINI_API_KEY` in your local `.env`. Without it, you can still try the flow in **Simulated Fallback** mode. Never commit `.env` or API keys.

Run the tests:

```powershell
python -m unittest discover -s tests -v
```


## Why cooperative play?

Wingmate takes inspiration from research on [cooperative play and social closeness](https://doi.org/10.1145/3116595.3116639). The idea is simple: a shared experience gives people something to talk about. That hasn’t been tested in Wingmate, and the app doesn’t claim to predict attraction or romantic compatibility.
