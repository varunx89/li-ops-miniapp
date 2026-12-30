import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { createAppServer } from "../server.mjs";
import { signInitData } from "./helpers.mjs";

const BOT_TOKEN = "999999999:AAFakeTestTokenForServerTests_0123456";
const N8N_KEY = "miniapp-test-secret-key-987654321";
const FIXED_NOW = 1798625000;

let server;
let baseUrl;
let lastUpstreamCall = null;
let mockUpstreamFn = async () => new Response(JSON.stringify({ ok: true, phase: "IDLE" }), { status: 200 });

before(async () => {
  server = createAppServer({
    botToken: BOT_TOKEN,
    allowedUserIds: "123456789",
    n8nBaseUrl: "https://myn8n.example.test",
    n8nHeaderKey: N8N_KEY,
    nowSecFn: () => FIXED_NOW,
    fetchImpl: async (url, init) => {
      lastUpstreamCall = { url: String(url), init };
      return mockUpstreamFn(String(url), init);
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe("Mini App proxy server", () => {
  it("serves /healthz with security headers and zero CORS wildcard", async () => {
    const r = await fetch(`${baseUrl}/healthz`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("access-control-allow-origin"), null);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.match(r.headers.get("content-security-policy") || "", /default-src 'self'/);
  });

  it("blocks path traversal on static routes", async () => {
    const r = await fetch(`${baseUrl}/../server.mjs`);
    assert.ok(r.status === 400 || r.status === 403 || r.status === 404);
  });

  it("returns 401 when X-Telegram-Init-Data is missing or invalid", async () => {
    const r1 = await fetch(`${baseUrl}/api/status`);
    assert.equal(r1.status, 401);

    const bad = signInitData({ auth_date: FIXED_NOW, user: JSON.stringify({ id: 123456789 }) }, "111:AAWrongTokenValue12345");
    const r2 = await fetch(`${baseUrl}/api/status`, { headers: { "X-Telegram-Init-Data": bad } });
    assert.equal(r2.status, 401);
  });

  it("returns 401 on expired auth_date and 403 on wrong user.id", async () => {
    const expired = signInitData({ auth_date: FIXED_NOW - 700, user: JSON.stringify({ id: 123456789 }) }, BOT_TOKEN);
    const r1 = await fetch(`${baseUrl}/api/status`, { headers: { "X-Telegram-Init-Data": expired } });
    assert.equal(r1.status, 401);

    const wrongUser = signInitData({ auth_date: FIXED_NOW - 5, user: JSON.stringify({ id: 424242 }) }, BOT_TOKEN);
    const r2 = await fetch(`${baseUrl}/api/status`, { headers: { "X-Telegram-Init-Data": wrongUser } });
    assert.equal(r2.status, 403);
  });

  it("forwards valid GET /api/status with X-LI-MiniApp-Key and no secrets leaked", async () => {
    const valid = signInitData({ auth_date: FIXED_NOW - 5, user: JSON.stringify({ id: 123456789 }) }, BOT_TOKEN);
    mockUpstreamFn = async () => new Response(JSON.stringify({ ok: true, phase: "IDLE" }), { status: 200 });

    const r = await fetch(`${baseUrl}/api/status`, { headers: { "X-Telegram-Init-Data": valid } });
    assert.equal(r.status, 200);
    assert.equal(lastUpstreamCall.url, "https://myn8n.example.test/webhook/li-app/status");
    assert.equal(lastUpstreamCall.init.headers["X-LI-MiniApp-Key"], N8N_KEY);
    assert.equal(r.headers.get("cache-control"), "no-store");
  });

  it("validates POST /api/control and injects _verified_user_id", async () => {
    const valid = signInitData({ auth_date: FIXED_NOW - 5, user: JSON.stringify({ id: 123456789 }) }, BOT_TOKEN);
    const bad = await fetch(`${baseUrl}/api/control`, {
      method: "POST",
      headers: { "X-Telegram-Init-Data": valid, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "INVALID" }),
    });
    assert.equal(bad.status, 400);

    mockUpstreamFn = async () => new Response(JSON.stringify({ ok: true, message: "Retried." }), { status: 200 });
    const ok = await fetch(`${baseUrl}/api/control`, {
      method: "POST",
      headers: { "X-Telegram-Init-Data": valid, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "SHEET_RETRY_ONLY", job_id: "JOB-001" }),
    });
    assert.equal(ok.status, 200);
    const sentBody = JSON.parse(lastUpstreamCall.init.body);
    assert.equal(sentBody._verified_user_id, "123456789");
  });

  it("rejects bad X-Start-Param and oversized payloads", async () => {
    const valid = signInitData({ auth_date: FIXED_NOW - 5, user: JSON.stringify({ id: 123456789 }) }, BOT_TOKEN);
    const badSp = await fetch(`${baseUrl}/api/questions`, {
      headers: { "X-Telegram-Init-Data": valid, "X-Start-Param": "bad!param" },
    });
    assert.equal(badSp.status, 400);

    const big = await fetch(`${baseUrl}/api/control`, {
      method: "POST",
      headers: { "X-Telegram-Init-Data": valid, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "SKIP_JOB", job_id: "a".repeat(70000) }),
    });
    assert.equal(big.status, 413);
  });

  it("redacts upstream connection errors and blocks redirects", async () => {
    const valid = signInitData({ auth_date: FIXED_NOW - 5, user: JSON.stringify({ id: 123456789 }) }, BOT_TOKEN);
    mockUpstreamFn = async () => { throw new Error(`boom ${N8N_KEY} ${BOT_TOKEN}`); };
    const rErr = await fetch(`${baseUrl}/api/status`, { headers: { "X-Telegram-Init-Data": valid } });
    assert.equal(rErr.status, 502);
    const txt = await rErr.text();
    assert.ok(!txt.includes(N8N_KEY));
    assert.ok(!txt.includes(BOT_TOKEN));

    mockUpstreamFn = async () => new Response("", { status: 302, headers: { location: "https://evil.test" } });
    const rRedir = await fetch(`${baseUrl}/api/status`, { headers: { "X-Telegram-Init-Data": valid } });
    assert.equal(rRedir.status, 502);
  });
});
