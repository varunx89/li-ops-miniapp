import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");

describe("frontend security & bundle budget", () => {
  const files = fs.readdirSync(PUBLIC_DIR).filter((f) => /\.(html|css|js|mjs)$/i.test(f));

  it("contains zero dangerous DOM sinks, embedded secrets, or personal UIDs", () => {
    const banned = [
      /\.innerHTML\s*=/,
      /\.outerHTML\s*=/,
      /document\.write\s*\(/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/,
      /X-LI-MiniApp-Key/i,
      /X-LI-Worker-Key/i,
      /BOT_TOKEN/,
      /LI_TG_HMAC_KEY/,
      /N8N_LI05_/,
      /javascript:/i,
      /\/api\/(status|control|needs-you|analytics|questions)/,
      /approve_reusable/,
      /ALLOWED_TELEGRAM_USER_IDS/,
    ];
    for (const f of files) {
      const content = fs.readFileSync(path.join(PUBLIC_DIR, f), "utf8");
      for (const re of banned) {
        assert.ok(!re.test(content), `Banned pattern ${re} found in public/${f}`);
      }
    }
  });

  it("points app.js to the single non-secret LI-05 API_BASE constant", () => {
    const appJs = fs.readFileSync(path.join(PUBLIC_DIR, "app.js"), "utf8");
    const matches = appJs.match(/myn8n\.hellum\.dev/g) || [];
    assert.equal(matches.length, 1, "myn8n.hellum.dev must appear only once as API_BASE");
    assert.match(appJs, /const API_BASE = "https:\/\/myn8n\.hellum\.dev\/webhook\/li-app";/);
    assert.match(appJs, /X-Telegram-Init-Data/);
    // Regression: Number(null) === 0 must never render "null MiB" or "0 MiB" when telemetry is absent.
    assert.match(appJs, /memMb !== null && memMb !== undefined && memMb !== "" && Number\.isFinite\(Number\(memMb\)\)/);
  });

  it("uses dynamic Telegram ThemeParams CSS variables and >=44px tap targets", () => {
    const css = fs.readFileSync(path.join(PUBLIC_DIR, "styles.css"), "utf8");
    for (const v of [
      "--tg-theme-bg-color",
      "--tg-theme-secondary-bg-color",
      "--tg-theme-text-color",
      "--tg-theme-hint-color",
      "--tg-theme-link-color",
      "--tg-theme-button-color",
      "--tg-theme-button-text-color",
      "--tg-theme-destructive-text-color",
    ]) {
      assert.ok(css.includes(v), `Missing CSS variable ${v}`);
    }
    assert.ok(css.includes("min-height: 44px"), "Missing >=44px button target");
    assert.ok(css.includes("prefers-color-scheme: dark"), "Missing dark fallback");
  });

  it("stays far below the 150 KB gzipped bundle cap", () => {
    let rawBytes = 0;
    let gzipBytes = 0;
    for (const f of files) {
      const buf = fs.readFileSync(path.join(PUBLIC_DIR, f));
      rawBytes += buf.length;
      gzipBytes += zlib.gzipSync(buf).length;
    }
    console.log(`frontend_bundle: raw=${rawBytes}B gzip=${gzipBytes}B (${(gzipBytes / 1024).toFixed(2)} KB)`);
    assert.ok(gzipBytes < 150 * 1024, `Bundle gzip ${gzipBytes} exceeds 150 KB`);
  });
});
