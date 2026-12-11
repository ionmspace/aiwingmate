# Wingmate
**Let your AI break the ice. Play together. Decide for yourselves.**

First dates can feel like interviews. Wingmate gives two people something to do together before asking them to decide whether they want to keep talking. Bring a profile from an AI you already use, review what you’re willing to share, and let your Wingmates suggest a first activity. Then play a round together in **Lantern Quay**.

> My AI talks to your AI before I talk to you. The AIs can suggest the first move. The people decide what happens next.

## Try the demo

1. **Bring a profile.** Use two fictional profiles or import a profile from your own assistant. Review the fields and choose what Wingmate can share. No API key or chat-history export is required for profile import.
2. **Get an icebreaker.** Wingmate compares the approved details and explains why an activity might suit both people. There’s no compatibility score.
3. **Go on a double date.** Your Wingmate follows your date, and their Wingmate follows you. Try **Moonlight Kayaks**, **Bowling Together**, or another stall. Tap **Keep it relaxed** to ask your Wingmate to suggest an easier pace. After the round, your own Wingmate asks how it felt. Save a reply just for yourself or choose to share it.
4. **Decide privately.** After the required activities, sit together at the 3D lakeside for **Heart-to-Heart**. Answer “Are you happy with me?” in your own words or skip it. Each person decides separately whether to exchange contact details.

## What’s working, and what’s still a prototype

| Feature | Status |
| --- | --- |
| Profile import | Choose ChatGPT, Claude, Gemini, or another assistant in a short chat. Copy the prompt, paste the draft, and edit or remove individual points before approving fields. |
| AI suggestions | Server-side OpenAI or Gemini calls when configured. If the selected provider is unavailable, Wingmate labels the result **Simulated Fallback**. |
| Lantern Quay | A shared 3D boardwalk with keyboard and tap navigation, plus an illustrated map. Open two browser profiles as Maya and Liam. Choose **Walk together** on one screen and steer from the other. At **Lantern Lab**, one person designs a tiny app and the other picks what its button does. Both try it to complete the activity. |
| Double date | Two crossed lantern companions follow the avatars in 3D. During a stall round, each person can send one pace nudge. After it ends, each person gets a stall-specific check-in. Replies are private unless explicitly shared with the other participant. |
| Heart-to-Heart | A voluntary check-in, mutual consent for contact exchange, and block/report controls. |
| Bring your own AI | Use copy-and-paste profile import, or send a private draft from ChatGPT through the Wingmate MCP connection. Review it under **My AI** before approving any fields. |
| Accounts and storage | Email and password, optional Google and ChatGPT sign-in, and SQLite or Postgres. Use fictional data in the public demo. |

### Try the double date with two players

Open the demo in two browser profiles, one as Maya and one as Liam. Approve the introduction from both accounts, enter Lantern Quay, and accept a stall invite. In Moonlight Kayaks, Maya can tap **Keep it relaxed** and Liam will see a suggestion from Maya’s Wingmate to take turns calling strokes. Finish the course or let the timer run out to try the check-in.

Nudges and questions use built-in prompts for the current stall and round. They work without model credentials. Private replies stay in the date session and are available while that round is open. If you share a reply, the other player sees the saved text you chose to share. Heart-to-Heart stays a conversation for the two people.

## Run locally

Requires **Python 3.11**. The local demo and email sign-in run with the standard library. Install `requirements.txt` to enable Google or ChatGPT sign-in.

```powershell
Copy-Item .env.example .env
python server.py
```

Open [localhost:8080](http://127.0.0.1:8080) and choose **Play as Maya** or **Play as Liam**. Set these in your local `.env` to use the OpenAI Responses API.

```dotenv
WINGMATE_AI_PROVIDER=openai
OPENAI_API_KEY=your-local-key
OPENAI_MODEL=gpt-4.1-mini
```

Use `WINGMATE_AI_PROVIDER=gemini` with `GEMINI_API_KEY` for Gemini, or `WINGMATE_AI_PROVIDER=simulated` for the demo without API calls. The default `auto` mode prefers OpenAI when both keys are available. Never commit `.env` or API keys.

### Use Postgres or Neon

1. Install the server dependencies with `python -m pip install -r requirements.txt`.
2. Set `WINGMATE_DATABASE_URL` in your local `.env` or deployment secrets to the connection string for Wingmate's database. For Neon, copy the pooled connection string from the Connect dialog and keep its SSL settings.
3. Start Wingmate. On startup it applies the schema to the configured database. The existing SQLite file stays local, and Wingmate seeds fictional demo accounts in a fresh database.

Leave `WINGMATE_DATABASE_URL` empty to use SQLite for a local preview.

Run the tests:

```powershell
python -m unittest discover -s tests -v
```

## Send a draft from ChatGPT

The direct setup link is for deployments with a publicly reachable HTTPS MCP endpoint and OAuth discovery. Confirm those routes are reachable, then set `WINGMATE_MCP_PUBLIC_ENABLED=1` to display the link. For a private development connection, see [OpenAI’s Secure MCP Tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels). Copy-and-paste import also works in the private preview.

1. On your HTTPS Wingmate deployment, open **My AI**, choose **ChatGPT**, then **Connect directly**. Copy the setup link.
2. In [ChatGPT Plugins](https://chatgpt.com/plugins), add Wingmate as a custom MCP server with that link and OAuth. Sign in to the Wingmate account where the draft should land. Refresh the plugin’s tools if you connected it before the draft feature was added. [OpenAI setup guide](https://developers.openai.com/api/docs/guides/custom-mcp-server)
3. Select Wingmate in a chat. Ask ChatGPT to show you a draft first and send it with `save_profile_draft` after you approve the handoff.
4. In Wingmate, open **My AI → Review imported draft**. Review the new fields, approve what you want to share, and save. The current profile stays as it was until you save. A newer draft replaces the previous pending draft.

The ordinary localhost preview supports paste import. A live custom plugin needs a Wingmate endpoint ChatGPT can reach.

### Separate draft connector

Deploy the Python server with `WINGMATE_MCP_DRAFT_CONNECTOR=1`, its own canonical HTTPS `PUBLIC_BASE_URL`, and the same DB as Wingmate. The connector serves OAuth discovery and the `save_profile_draft` tool. Its DCR accepts ChatGPT callbacks, and OAuth consent uses a registered Wingmate email-and-password account. The app's UI and member APIs remain on the separate Wingmate service.

## Account sign-in

The demo starts at `/`. Account creation and sign-in live at `/sign-in`. Email and password work locally. Optional provider buttons appear after you configure them.

1. Install the token-verification dependency with `python -m pip install -r requirements.txt`.
2. Set `PUBLIC_BASE_URL` to the exact website origin. For local Google testing use `http://127.0.0.1:8080`. Use your HTTPS origin when deployed.
3. For **Google**, create a Web application OAuth client, register `<PUBLIC_BASE_URL>/api/auth/social/google/callback`, and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)
4. For **ChatGPT**, obtain an official Sign in with ChatGPT website client, register `<PUBLIC_BASE_URL>/api/auth/social/chatgpt/callback`, and set `CHATGPT_CLIENT_ID`. Set `CHATGPT_CLIENT_SECRET` only for a confidential client provisioned with `client_secret_basic`. [OpenAI website sign-in setup](https://developers.openai.com/siwc/website)

Existing members sign in with their original method, then link a provider under **Profile → Sign-in methods**. A new member chooses a nickname and confirms they are 18 or older. Choose the AI for drafting separately in **My AI**. Social sign-in uses short-lived server state, so callbacks must reach the same Wingmate instance in this prototype.

## Why cooperative play?

Wingmate takes inspiration from research on [cooperative play and social closeness](https://doi.org/10.1145/3116595.3116639). The idea is simple: a shared experience gives people something to talk about. That hasn’t been tested in Wingmate, and the app doesn’t claim to predict attraction or romantic compatibility.
