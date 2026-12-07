# Wingmate
**Let your AI break the ice. Play together. Decide for yourselves.**

First dates can feel like interviews. Wingmate gives two people something to do together before asking them to decide whether they want to keep talking. Bring a profile from an AI you already use, review what you’re willing to share, and let your Wingmates suggest a first activity. Then play a round together in **Lantern Quay**.

> My AI talks to your AI before I talk to you. The AIs can suggest the first move. The people decide what happens next.

## Try the demo

1. **Bring a profile.** Use two fictional profiles or import a profile from your own assistant. Review the fields and choose what Wingmate can share. No API key or chat-history export is required for profile import.
2. **Get an icebreaker.** Wingmate compares the approved details and explains why an activity might suit both people. There’s no compatibility score.
3. **Play together.** In **Bowling Together**, one player aims and rolls while the other helps steer. Swap roles next round. In **Cosy Cinema**, both players lock in a pick before the reveal.
4. **Decide privately.** After the required activities, sit together at the 3D lakeside for **Heart-to-Heart**. Answer “Are you happy with me?” in your own words or skip it. Each person decides separately whether to exchange contact details.

## What’s working, and what’s still a prototype

| Feature | Status |
| --- | --- |
| Profile import | Review and edit imported JSON, approve individual fields, revoke sharing, or delete the profile. |
| AI suggestions | Server-side OpenAI or Gemini calls when configured. If the selected provider is unavailable, Wingmate labels the result **Simulated Fallback**. |
| Lantern Quay | A shared 3D boardwalk with keyboard and tap navigation, plus an illustrated map. Open two browser profiles as Maya and Liam. Choose **Walk together** on one screen and steer from the other. At **Lantern Lab**, one person designs a tiny app and the other picks what its button does. Both try it to complete the activity. |
| Heart-to-Heart | A voluntary check-in, mutual consent for contact exchange, and block/report controls. |
| Bring your own AI | Use copy-and-paste profile import, or send a private draft from ChatGPT through the Wingmate MCP connection. Review it under **My AI** before approving any fields. |
| Accounts and storage | Prototype accounts and local SQLite. Production identity, durable storage, and a full privacy and security review are future work. Use fictional data in the public demo. |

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

Run the tests:

```powershell
python -m unittest discover -s tests -v
```

## Send a draft from ChatGPT

1. On your HTTPS Wingmate deployment, open **My AI**, choose **ChatGPT**, then **Connect directly**. Copy the setup link.
2. In [ChatGPT Plugins](https://chatgpt.com/plugins), add Wingmate as a custom MCP server with that link and OAuth. Sign in to the Wingmate account where the draft should land. Refresh the plugin’s tools if you connected it before the draft feature was added. [OpenAI setup guide](https://developers.openai.com/api/docs/guides/custom-mcp-server)
3. Select Wingmate in a chat. Ask ChatGPT to show you a draft first and send it with `save_profile_draft` after you approve the handoff.
4. In Wingmate, open **My AI → Review imported draft**. Review the new fields, approve what you want to share, and save. The current profile stays as it was until you save. A newer draft replaces the previous pending draft.

The ordinary localhost preview supports paste import. A live custom plugin needs a Wingmate endpoint ChatGPT can reach.

## Account sign-in

The demo starts at `/`. Account creation and sign-in live at `/sign-in`. Email and password work locally. Optional provider buttons appear after you configure them.

1. Install the token-verification dependency with `python -m pip install -r requirements.txt`.
2. Set `PUBLIC_BASE_URL` to the exact website origin. For local Google testing use `http://127.0.0.1:8080`. Use your HTTPS origin when deployed.
3. For **Google**, create a Web application OAuth client, register `<PUBLIC_BASE_URL>/api/auth/social/google/callback`, and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)
4. For **ChatGPT**, obtain an official Sign in with ChatGPT website client, register `<PUBLIC_BASE_URL>/api/auth/social/chatgpt/callback`, and set `CHATGPT_CLIENT_ID`. Set `CHATGPT_CLIENT_SECRET` only for a confidential client provisioned with `client_secret_basic`. [OpenAI website sign-in setup](https://developers.openai.com/siwc/website)

Existing members sign in with their original method, then link a provider under **Profile → Sign-in methods**. A new member chooses a nickname and confirms they are 18 or older. Choose the AI for drafting separately in **My AI**. Social sign-in uses short-lived server state, so callbacks must reach the same Wingmate instance in this prototype.

## Deploy to Cloud Run

In Cloud Shell, select the intended Google Cloud project and open the repo folder. The included **Dockerfile** is enough for a source deploy; no custom `cloudbuild.yaml` is required.

```bash
gcloud run deploy aiwingmate --source . --region asia-southeast1
```

In Cloud Run, map the selected provider’s key from **Secret Manager** to `OPENAI_API_KEY` or `GEMINI_API_KEY`. Give the runtime service account access to that secret only. After deployment, check `/api/health` for startup and configuration, then run one fictional match to confirm the provider responded.

Cloud Run’s local SQLite data is **not durable** and can differ across instances. Don’t use this demo to store real dating profiles or contact details.

## Why cooperative play?

Wingmate takes inspiration from research on [cooperative play and social closeness](https://doi.org/10.1145/3116595.3116639). The idea is simple: a shared experience gives people something to talk about. That hasn’t been tested in Wingmate, and the app doesn’t claim to predict attraction or romantic compatibility.
