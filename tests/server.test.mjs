import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { createAppServer } from "../server.mjs";

let server;
let baseUrl;

before(async () => {
  // Zero env vars or config secrets required.
  server = createAppServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe("Zero-secret static shell server", () => {
  it("serves both /health and /healthz with strict CSP and zero CORS wildcard", async () => {
    for (const ep of ["/health", "/healthz"]) {
      const r = await fetch(`${baseUrl}${ep}`);
      assert.equal(r.status, 200);
      const body = await r.json();
      assert.equal(body.ok, true);
      assert.equal(body.service, "li-ops-miniapp");
      assert.equal(r.headers.get("access-control-allow-origin"), null);
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
      assert.equal(r.headers.get("referrer-policy"), "no-referrer");
      const csp = r.headers.get("content-security-policy") || "";
      assert.match(csp, /default-src 'self'/);
      assert.match(csp, /connect-src 'self' https:\/\/myn8n\.hellum\.dev/);
      assert.match(csp, /frame-ancestors https:\/\/web\.telegram\.org https:\/\/\*\.telegram\.org/);
    }
  });

  it("serves index.html and app.js cleanly with HEAD support", async () => {
    const rHtml = await fetch(`${baseUrl}/`);
    assert.equal(rHtml.status, 200);
    assert.match(rHtml.headers.get("content-type") || "", /text\/html/);
    assert.equal(rHtml.headers.get("cache-control"), "no-cache");
    const html = await rHtml.text();
    assert.match(html, /telegram-web-app\.js/);

    const rJs = await fetch(`${baseUrl}/app.js`);
    assert.equal(rJs.status, 200);
    assert.match(rJs.headers.get("content-type") || "", /javascript/);
    const js = await rJs.text();
    assert.match(js, /https:\/\/myn8n\.hellum\.dev\/webhook\/li-app/);
    assert.ok(!js.includes("X-LI-MiniApp-Key"));

    const rHead = await fetch(`${baseUrl}/health`, { method: "HEAD" });
    assert.equal(rHead.status, 200);
  });

  it("blocks path traversal and rejects non-GET/HEAD methods", async () => {
    const r1 = await fetch(`${baseUrl}/../server.mjs`);
    assert.ok(r1.status === 400 || r1.status === 403 || r1.status === 404);

    const r2 = await fetch(`${baseUrl}/%2e%2e/server.mjs`);
    assert.ok(r2.status === 400 || r2.status === 403 || r2.status === 404);

    const rPost = await fetch(`${baseUrl}/`, { method: "POST" });
    assert.equal(rPost.status, 405);

    const rApi = await fetch(`${baseUrl}/api/status`);
    assert.equal(rApi.status, 404);
  });
});
