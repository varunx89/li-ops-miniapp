import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createRateLimiter,
  parseAllowedUserIds,
  redactSecrets,
  validateStartParam,
  verifyTelegramInitData,
} from "./lib/auth.mjs";
import { validateAnswerPayload, validateControlPayload } from "./lib/validators.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY_BYTES = 65536;
const UPSTREAM_TIMEOUT_MS = 15000;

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
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors https://web.telegram.org https://*.telegram.org",
  ].join("; "),
};

const API_ROUTES = new Map([
  ["GET /api/status", { method: "GET", upstream: "/webhook/li-app/status", mutating: false }],
  ["POST /api/control", { method: "POST", upstream: "/webhook/li-app/control", mutating: true }],
  ["GET /api/needs-you", { method: "GET", upstream: "/webhook/li-app/needs-you", mutating: false }],
  ["GET /api/analytics", { method: "GET", upstream: "/webhook/li-app/analytics", mutating: false }],
  ["GET /api/questions", { method: "GET", upstream: "/webhook/li-app/questions", mutating: false }],
  ["POST /api/questions/answer", { method: "POST", upstream: "/webhook/li-app/questions/answer", mutating: true }],
]);

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    ...extraHeaders,
  });
  res.end(body);
}

function getClientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "");
  if (fwd) return fwd.split(",")[0].trim().slice(0, 64);
  return String(req.socket?.remoteAddress || "unknown").slice(0, 64);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: "PAYLOAD_TOO_LARGE", message: "Request body exceeds 64 KB." };
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, error: "INVALID_JSON", message: "Body must be valid JSON." };
  }
}

function normalizeBaseUrl(raw) {
  const clean = String(raw || "").trim().replace(/\/+$/, "");
  if (!clean) return "";
  try {
    const u = new URL(clean);
    if (u.protocol !== "https:" && u.hostname !== "127.0.0.1") return "";
    return clean;
  } catch {
    return "";
  }
}

export function createAppServer(config = {}) {
  const botToken = config.botToken ?? process.env.BOT_TOKEN ?? "";
  const allowedUserIds =
    config.allowedUserIds instanceof Set
      ? config.allowedUserIds
      : parseAllowedUserIds(config.allowedUserIds ?? process.env.ALLOWED_TELEGRAM_USER_IDS ?? "");
  const n8nBaseUrl = normalizeBaseUrl(config.n8nBaseUrl ?? process.env.N8N_LI05_BASE_URL ?? "");
  const n8nHeaderKey = config.n8nHeaderKey ?? process.env.N8N_LI05_HEADER_KEY ?? "";
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  const nowSecFn = config.nowSecFn ?? (() => Math.floor(Date.now() / 1000));
  const publicDir = config.publicDir ?? PUBLIC_DIR;
  const limiter = createRateLimiter();
  const secrets = [botToken, n8nHeaderKey].filter(Boolean);

  async function forwardToN8n(route, method, bodyObj, verified) {
    if (!n8nBaseUrl || !n8nHeaderKey) {
      return {
        status: 503,
        payload: { ok: false, error: "UPSTREAM_UNCONFIGURED", message: "Backend API is not configured." },
      };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const headers = {
        "User-Agent": "li-miniapp-proxy/1.0",
        "X-LI-MiniApp-Key": n8nHeaderKey,
        Accept: "application/json",
      };
      const init = { method, headers, signal: controller.signal, redirect: "manual" };
      if (method === "POST") {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify({
          ...bodyObj,
          _verified_user_id: verified.userId,
        });
      }
      const resp = await fetchImpl(`${n8nBaseUrl}${route.upstream}`, init);
      const text = await resp.text();
      if (resp.status >= 300 && resp.status < 400) {
        return {
          status: 502,
          payload: { ok: false, error: "UPSTREAM_REDIRECT", message: "Unexpected upstream redirect." },
        };
      }
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        parsed = null;
      }
      if (!parsed || typeof parsed !== "object") {
        return {
          status: resp.ok ? 502 : Math.min(599, Math.max(400, resp.status)),
          payload: {
            ok: false,
            error: "UPSTREAM_INVALID_RESPONSE",
            message: `Upstream returned HTTP ${resp.status}.`,
          },
        };
      }
      return { status: resp.status, payload: parsed };
    } catch (err) {
      const isAbort = err && err.name === "AbortError";
      const safeMsg = isAbort
        ? "Backend request timed out."
        : redactSecrets("Backend connection failed.", secrets);
      return {
        status: isAbort ? 504 : 502,
        payload: { ok: false, error: isAbort ? "UPSTREAM_TIMEOUT" : "UPSTREAM_ERROR", message: safeMsg },
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function serveStatic(req, res, pathname) {
    let relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    if (relPath.includes("\0") || relPath.includes("..")) {
      sendJson(res, 400, { ok: false, error: "BAD_PATH", message: "Invalid path." });
      return;
    }
    const resolved = path.resolve(publicDir, relPath);
    const rootWithSep = path.resolve(publicDir) + path.sep;
    if (resolved !== path.resolve(publicDir) && !resolved.startsWith(rootWithSep)) {
      sendJson(res, 403, { ok: false, error: "FORBIDDEN", message: "Forbidden path." });
      return;
    }
    let data;
    try {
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

    if (pathname === "/healthz" && (req.method === "GET" || req.method === "HEAD")) {
      sendJson(res, 200, { ok: true, service: "li-ops-miniapp" });
      return;
    }

    if (pathname.startsWith("/api/")) {
      const routeKey = `${req.method} ${pathname}`;
      const route = API_ROUTES.get(routeKey);
      if (!route) {
        sendJson(res, 404, { ok: false, error: "NOT_FOUND", message: "API route not found." });
        return;
      }

      const clientIp = getClientIp(req);
      const ipGate = limiter(`ip:${clientIp}`, route.mutating ? 20 : 90, 60000);
      if (!ipGate.allowed) {
        sendJson(
          res,
          429,
          { ok: false, error: "RATE_LIMITED", message: "Too many requests." },
          { "Retry-After": String(ipGate.retryAfterSec) }
        );
        return;
      }

      const rawInitData = String(req.headers["x-telegram-init-data"] || "");
      const verified = verifyTelegramInitData(rawInitData, {
        botToken,
        allowedUserIds,
        nowSec: nowSecFn(),
      });
      if (!verified.ok) {
        sendJson(res, verified.status, {
          ok: false,
          error: verified.error,
          message: verified.message,
        });
        return;
      }

      const headerStartParam = req.headers["x-start-param"];
      if (headerStartParam !== undefined) {
        const spCheck = validateStartParam(String(headerStartParam));
        if (!spCheck.ok) {
          sendJson(res, 400, {
            ok: false,
            error: spCheck.error,
            message: "Invalid start_param format.",
          });
          return;
        }
      }

      const userGate = limiter(`usr:${verified.userId}:${route.mutating ? "w" : "r"}`, route.mutating ? 15 : 60, 60000);
      if (!userGate.allowed) {
        sendJson(
          res,
          429,
          { ok: false, error: "RATE_LIMITED", message: "Too many requests." },
          { "Retry-After": String(userGate.retryAfterSec) }
        );
        return;
      }

      let validatedBody = null;
      if (route.method === "POST") {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendJson(res, bodyRes.status, { ok: false, error: bodyRes.error, message: bodyRes.message });
          return;
        }
        const check = pathname === "/api/control"
          ? validateControlPayload(bodyRes.value)
          : validateAnswerPayload(bodyRes.value);
        if (!check.ok) {
          sendJson(res, 400, { ok: false, error: check.error, message: check.message });
          return;
        }
        validatedBody = check.value;
      }

      const upstreamRes = await forwardToN8n(route, route.method, validatedBody, verified);
      sendJson(res, upstreamRes.status, upstreamRes.payload);
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED", message: "Method not allowed." });
      return;
    }

    const startParamQuery = urlObj.searchParams.get("tgWebAppStartParam") ?? urlObj.searchParams.get("startapp");
    if (startParamQuery !== null && !validateStartParam(startParamQuery).ok) {
      // Ignore malformed deep-link query params on HTML load so page still renders cleanly.
      await serveStatic(req, res, pathname);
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
    console.log(`li-ops-miniapp listening on 0.0.0.0:${port}`);
  });
}
