# Deploy `LI Ops` Mini App (Zero-Secret Static Shell)

Cloud Run hosts only the static frontend shell with **zero secrets and zero required environment variables**. Every API request goes directly from Telegram's WebView to `n8n` `LI-05` (`https://myn8n.hellum.dev/webhook/li-app/*`), where `LI-05A` enforces all 5 Telegram `initData` HMAC-SHA256 checks server-side.

## Live URLs

- Primary: `https://li-ops-miniapp-1044302629737.asia-south1.run.app`
- Alternate: `https://li-ops-miniapp-xmi7uz7zna-el.a.run.app`
- Optional custom alias: `https://li-ops-miniapp.cloud.run`

## 1. Local Check (Zero Env Vars Required)

```bash
npm test
npm start
```

Open `http://127.0.0.1:8080/health` (`200 {"ok":true,"service":"li-ops-miniapp"}`). Both `/health` and `/healthz` return `200` (use `/health` on Cloud Run because Google reserves `/healthz` on some ingress routes).

## 2. Cloud Run Redeploy (Starter Tier / Free Tier)

No Secret Manager bindings or runtime env vars are needed on Cloud Run:

```bash
gcloud run deploy li-ops-miniapp \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 1 \
  --quiet
```

`--allow-unauthenticated` only lets Telegram load the static HTML, CSS, and JS shell. No data exists on Cloud Run, and every `n8n` `LI-05` route rejects unsigned, expired, tampered, or unauthorized calls with `401` / `403`.

## 3. Configure `n8n` `LI-05` HMAC Verification Privately

Never paste `BOT_TOKEN` in chat or commit it to git. Compute the derived 32-byte `WebAppData` HMAC key locally in your terminal and store it only in `n8n`'s PM2 environment alongside `LI_ALLOWED_TG_UIDS`:

- `LI_TG_HMAC_KEY_HEX` = `HMAC_SHA256("WebAppData", BOT_TOKEN)` (hex)
- `LI_ALLOWED_TG_UIDS` = `<YOUR_TELEGRAM_USER_ID>`
- `NODE_FUNCTION_ALLOW_BUILTIN` = `crypto`
- `N8N_BLOCK_ENV_ACCESS_IN_NODE` = `false`

## 4. Attach `@li_ops_bot` Menu Button (Zero `getUpdates` Calls)

```bash
read -rs -p "LI_OPS_BOT_TOKEN: " BOT_TOKEN; echo
curl -fsS -X POST "https://api.telegram.org/bot${BOT_TOKEN}/setChatMenuButton" \
  -H "Content-Type: application/json" \
  -d '{
    "menu_button": {
      "type": "web_app",
      "text": "LI Ops",
      "web_app": {
        "url": "https://li-ops-miniapp-1044302629737.asia-south1.run.app"
      }
    }
  }'
unset BOT_TOKEN
```

## 5. Verify Live Endpoints

```bash
curl -i "https://li-ops-miniapp-1044302629737.asia-south1.run.app/health"   # Expect HTTP 200
curl -i "https://myn8n.hellum.dev/webhook/li-app/status"                     # Expect HTTP 401
```
