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

  it("contains zero dangerous DOM sinks or embedded secrets", () => {
    const banned = [
      /\.innerHTML\s*=/,
      /\.outerHTML\s*=/,
      /document\.write\s*\(/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/,
      /myn8n\.hellum\.dev/i,
      /X-LI-MiniApp-Key/i,
      /X-LI-Worker-Key/i,
      /BOT_TOKEN/,
      /N8N_LI05_/,
      /javascript:/i,
    ];
    for (const f of files) {
      const content = fs.readFileSync(path.join(PUBLIC_DIR, f), "utf8");
      for (const re of banned) {
        assert.ok(!re.test(content), `Banned pattern ${re} found in public/${f}`);
      }
    }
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
