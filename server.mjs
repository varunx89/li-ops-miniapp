import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' https://telegram.org",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self' https://myn8n.hellum.dev",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors https://web.telegram.org https://*.telegram.org",
  ].join("; "),
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body, "utf8"),
  });
  res.end(body);
}

/**
 * Create a zero-secret static shell HTTP server for the Telegram Mini App.
 * All authentication and Telegram initData HMAC-SHA256 checks run server-side in n8n LI-05.
 */
export function createAppServer(config = {}) {
  const publicDir = config.publicDir ?? PUBLIC_DIR;
  const resolvedRoot = path.resolve(publicDir);
  const rootWithSep = resolvedRoot + path.sep;

  async function serveStatic(req, res, pathname) {
    const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    if (relPath.includes("\0") || relPath.includes("..") || relPath.includes("\\")) {
      sendJson(res, 400, { ok: false, error: "BAD_PATH", message: "Invalid path." });
      return;
    }
    const resolved = path.resolve(resolvedRoot, relPath);
    if (resolved !== resolvedRoot && !resolved.startsWith(rootWithSep)) {
      sendJson(res, 403, { ok: false, error: "FORBIDDEN", message: "Forbidden path." });
      return;
    }
    let data;
    try {
      const stat = await fs.stat(resolved);
      if (!stat.isFile()) {
        sendJson(res, 404, { ok: false, error: "NOT_FOUND", message: "Not found." });
        return;
      }
      data = await fs.readFile(resolved);
    } catch {
      sendJson(res, 404, { ok: false, error: "NOT_FOUND", message: "Not found." });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": mime,
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
      "Content-Length": data.length,
    });
    if (req.method === "HEAD") {
      res.end();
    } else {
      res.end(data);
    }
  }

  return http.createServer(async (req, res) => {
    let urlObj;
    try {
      urlObj = new URL(req.url || "/", "http://localhost");
    } catch {
      sendJson(res, 400, { ok: false, error: "BAD_URL", message: "Malformed request URL." });
      return;
    }
    const pathname = urlObj.pathname;

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED", message: "Method not allowed." });
      return;
    }

    // Serve both /health and /healthz (Cloud Run reserves /healthz on some ingress paths).
    if (pathname === "/health" || pathname === "/healthz") {
      sendJson(res, 200, { ok: true, service: "li-ops-miniapp" });
      return;
    }

    await serveStatic(req, res, pathname);
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 8080);
  const server = createAppServer();
  server.listen(port, "0.0.0.0", () => {
    console.log(`li-ops-miniapp static shell listening on 0.0.0.0:${port}`);
  });
}
