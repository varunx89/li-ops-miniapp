import crypto from "node:crypto";

export const MAX_INIT_DATA_BYTES = 8192;
export const MAX_AUTH_AGE_SEC = 600;
export const MAX_FUTURE_SKEW_SEC = 60;
export const START_PARAM_RE = /^q_[a-zA-Z0-9_-]{4,64}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const DIGITS_RE = /^\d{9,12}$/;

/**
 * Parse comma-separated numeric Telegram user IDs into a Set<string>.
 */
export function parseAllowedUserIds(raw) {
  const out = new Set();
  for (const part of String(raw || "").split(",")) {
    const clean = part.trim();
    if (/^\d{1,20}$/.test(clean)) out.add(clean);
  }
  return out;
}

/**
 * Validate Telegram deep-link start_param strictly (never used for authorization).
 */
export function validateStartParam(raw) {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: null };
  }
  const s = String(raw);
  if (!START_PARAM_RE.test(s)) {
    return { ok: false, error: "INVALID_START_PARAM" };
  }
  return { ok: true, value: s };
}

/**
 * Verify raw Telegram WebApp.initData using WebAppData HMAC-SHA256,
 * auth_date freshness (<= 600s, <= +60s future), and strict user.id allowlist.
 */
export function verifyTelegramInitData(
  rawInitData,
  { botToken, allowedUserIds, nowSec = Math.floor(Date.now() / 1000) } = {}
) {
  if (typeof botToken !== "string" || botToken.length < 10) {
    return { ok: false, status: 500, error: "SERVER_MISCONFIGURED", message: "Auth verifier unavailable." };
  }
  if (!allowedUserIds || allowedUserIds.size === 0) {
    return { ok: false, status: 500, error: "SERVER_MISCONFIGURED", message: "Allowlist unavailable." };
  }
  if (typeof rawInitData !== "string" || rawInitData.trim() === "") {
    return { ok: false, status: 401, error: "MISSING_INIT_DATA", message: "Missing Telegram initData header." };
  }
  if (Buffer.byteLength(rawInitData, "utf8") > MAX_INIT_DATA_BYTES) {
    return { ok: false, status: 401, error: "INIT_DATA_TOO_LARGE", message: "Invalid Telegram initData." };
  }

  let params;
  try {
    params = new URLSearchParams(rawInitData);
  } catch {
    return { ok: false, status: 401, error: "MALFORMED_INIT_DATA", message: "Malformed Telegram initData." };
  }

  const seenKeys = new Set();
  const entries = [];
  let providedHash = null;

  for (const [key, value] of params.entries()) {
    if (seenKeys.has(key)) {
      return { ok: false, status: 401, error: "DUPLICATE_FIELD", message: "Duplicate field in initData." };
    }
    seenKeys.add(key);
    if (key === "hash") {
      providedHash = value;
    } else {
      entries.push([key, value]);
    }
  }

  if (!providedHash || !HEX64_RE.test(providedHash)) {
    return { ok: false, status: 401, error: "INVALID_HASH", message: "Invalid initData signature." };
  }

  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join("\n");

  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken, "utf8").digest();
  const computedDigest = crypto.createHmac("sha256", secretKey).update(dataCheckString, "utf8").digest();
  const providedDigest = Buffer.from(providedHash, "hex");

  if (
    computedDigest.length !== providedDigest.length ||
    !crypto.timingSafeEqual(computedDigest, providedDigest)
  ) {
    return { ok: false, status: 401, error: "SIGNATURE_MISMATCH", message: "Invalid initData signature." };
  }

  const map = Object.fromEntries(entries);

  const authDateRaw = map.auth_date;
  if (!authDateRaw || !DIGITS_RE.test(authDateRaw)) {
    return { ok: false, status: 401, error: "INVALID_AUTH_DATE", message: "Missing or invalid auth_date." };
  }
  const authDate = Number(authDateRaw);
  if (!Number.isSafeInteger(authDate)) {
    return { ok: false, status: 401, error: "INVALID_AUTH_DATE", message: "Invalid auth_date." };
  }
  if (nowSec - authDate > MAX_AUTH_AGE_SEC) {
    return { ok: false, status: 401, error: "INIT_DATA_EXPIRED", message: "Session expired. Reopen the Mini App." };
  }
  if (authDate > nowSec + MAX_FUTURE_SKEW_SEC) {
    return { ok: false, status: 401, error: "AUTH_DATE_FUTURE", message: "Invalid auth_date timestamp." };
  }

  let user = null;
  if (map.user) {
    try {
      user = JSON.parse(map.user);
    } catch {
      return { ok: false, status: 401, error: "INVALID_USER_JSON", message: "Malformed user payload." };
    }
  }
  const userId = user && typeof user.id === "number" && Number.isSafeInteger(user.id) && user.id > 0
    ? String(user.id)
    : null;
  if (!userId || !allowedUserIds.has(userId)) {
    return { ok: false, status: 403, error: "USER_NOT_ALLOWED", message: "Access denied for this Telegram account." };
  }

  const spCheck = validateStartParam(map.start_param);
  if (!spCheck.ok) {
    return { ok: false, status: 400, error: "INVALID_START_PARAM", message: "Invalid start_param format." };
  }

  return {
    ok: true,
    userId,
    authDate,
    startParam: spCheck.value,
  };
}

/**
 * Redact known secret substrings before logging or returning messages.
 */
export function redactSecrets(text, secrets = []) {
  let out = String(text ?? "");
  for (const s of secrets) {
    if (typeof s === "string" && s.length >= 6) {
      out = out.split(s).join("[REDACTED]");
    }
  }
  return out;
}

/**
 * Simple in-memory sliding-window rate limiter keyed by scope + identity.
 */
export function createRateLimiter({ maxEntries = 2000 } = {}) {
  const buckets = new Map();

  return function check(key, limit, windowMs, nowMs = Date.now()) {
    const cutoff = nowMs - windowMs;
    if (buckets.size > maxEntries) {
      for (const [k, arr] of buckets.entries()) {
        if (!arr.length || arr[arr.length - 1] <= cutoff) buckets.delete(k);
      }
    }
    const existing = buckets.get(key) || [];
    const active = existing.filter((t) => t > cutoff);
    if (active.length >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((active[0] + windowMs - nowMs) / 1000));
      buckets.set(key, active);
      return { allowed: false, retryAfterSec };
    }
    active.push(nowMs);
    buckets.set(key, active);
    return { allowed: true, retryAfterSec: 0 };
  };
}
