# Phase 2C — Deploy `LI Ops` Mini App to GCP Cloud Run (Always Free Tier)

Run these commands from your workstation (with `gcloud` installed and authenticated). Never paste secret values into chat.

## 1. Set Project & Enable APIs

```bash
export PROJECT_ID="your-gcp-project-id"
export REGION="us-central1"

gcloud config set project "$PROJECT_ID"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com
```

## 2. Create Secrets in Google Secret Manager

Use the exact values stored in `@BotFather`, `n8n` `li_miniapp_header_auth`, and your Telegram user ID. Never print or commit them.

```bash
# Enter values interactively via stdin (Ctrl-D after typing each value)
printf '%s' "PASTE_LI_OPS_BOT_TOKEN_HERE" | gcloud secrets create li-ops-bot-token --data-file=-
printf '%s' "<YOUR_TELEGRAM_USER_ID>" | gcloud secrets create li-ops-allowed-uids --data-file=-
printf '%s' "https://<YOUR_N8N_HOST>" | gcloud secrets create li-ops-n8n-base-url --data-file=-
printf '%s' "PASTE_X_LI_MINIAPP_KEY_HERE" | gcloud secrets create li-ops-n8n-key --data-file=-
```

Grant the Cloud Run default compute service account read access to those 4 secrets:

```bash
PROJECT_NUM="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
CR_SA="${PROJECT_NUM}-compute@developer.gserviceaccount.com"

for S in li-ops-bot-token li-ops-allowed-uids li-ops-n8n-base-url li-ops-n8n-key; do
  gcloud secrets add-iam-policy-binding "$S" \
    --member="serviceAccount:${CR_SA}" \
    --role="roles/secretmanager.secretAccessor"
done
```

## 3. Deploy to Cloud Run (Scales to Zero, Tier 1 Region)

Copy `miniapp/` to your workstation and deploy from inside `miniapp/`:

```bash
gcloud run deploy li-ops-miniapp \
  --source . \
  --region "$REGION" \
  --platform managed \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 2 \
  --memory 256Mi \
  --cpu 1 \
  --cpu-throttling \
  --concurrency 20 \
  --timeout 30 \
  --set-secrets="BOT_TOKEN=li-ops-bot-token:latest,ALLOWED_TELEGRAM_USER_IDS=li-ops-allowed-uids:latest,N8N_LI05_BASE_URL=li-ops-n8n-base-url:latest,N8N_LI05_HEADER_KEY=li-ops-n8n-key:latest"
```

> Note: `--allow-unauthenticated` only lets Telegram load the static shell. Every `/api/*` call still enforces all 5 server-side checks (raw `initData` HMAC-SHA256, `auth_date <= 600s`, `user.id` allowlist `403`, `start_param` regex, and rate limit).

## 4. Attach `@li_ops_bot` Menu Button (Zero `getUpdates` Calls)

Replace `<CLOUD_RUN_URL>` with the HTTPS URL printed by `gcloud run deploy`. Read the bot token locally without echoing it:

```bash
read -rs -p "LI_OPS_BOT_TOKEN: " BOT_TOKEN; echo
curl -fsS -X POST "https://api.telegram.org/bot${BOT_TOKEN}/setChatMenuButton" \
  -H "Content-Type: application/json" \
  -d '{
    "menu_button": {
      "type": "web_app",
      "text": "LI Ops",
      "web_app": {
        "url": "https://<CLOUD_RUN_URL>"
      }
    }
  }'
unset BOT_TOKEN
```

## 5. Verify Auth Gates Live

```bash
APP_URL="https://<CLOUD_RUN_URL>"
curl -i "${APP_URL}/healthz"       # Expect HTTP 200 {"ok":true}
curl -i "${APP_URL}/api/status"    # Expect HTTP 401 MISSING_INIT_DATA
```

Then tap **LI Ops** next to the message box in `@li_ops_bot` inside Telegram (test both Light and Dark mode).
