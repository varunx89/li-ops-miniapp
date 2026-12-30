import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createRateLimiter,
  parseAllowedUserIds,
  redactSecrets,
  validateStartParam,
  verifyTelegramInitData,
} from "../lib/auth.mjs";
import {
  sanitizeExternalUrl,
  validateAnswerPayload,
  validateControlPayload,
} from "../lib/validators.mjs";
import { signInitData, TEST_BOT_TOKEN as BOT_TOKEN } from "./helpers.mjs";

const TEST_UID = "100000001";
const ALLOWED = parseAllowedUserIds(`${TEST_UID}, 123456`);

describe("verifyTelegramInitData", () => {
  const nowSec = 1798625000;

  it("accepts a valid signed initData with signature field and allowlisted user", () => {
    const raw = signInitData({
      auth_date: nowSec - 30,
      query_id: "AAEAA123",
      signature: "fakeEd25519SigValue",
      start_param: "q_JOB123_abc1",
      user: JSON.stringify({ id: Number(TEST_UID), first_name: "TestUser" }),
    });
    const res = verifyTelegramInitData(raw, { botToken: BOT_TOKEN, allowedUserIds: ALLOWED, nowSec });
    assert.equal(res.ok, true);
    assert.equal(res.userId, TEST_UID);
    assert.equal(res.startParam, "q_JOB123_abc1");
  });

  it("rejects missing initData with 401", () => {
    const res = verifyTelegramInitData("", { botToken: BOT_TOKEN, allowedUserIds: ALLOWED, nowSec });
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);
  });

  it("rejects mismatched HMAC signature with 401", () => {
    const raw = signInitData(
      { auth_date: nowSec, user: JSON.stringify({ id: Number(TEST_UID) }) },
      "111111111:AAWrongBotToken_0123456789abcdef"
    );
    const res = verifyTelegramInitData(raw, { botToken: BOT_TOKEN, allowedUserIds: ALLOWED, nowSec });
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);
    assert.equal(res.error, "SIGNATURE_MISMATCH");
  });

  it("rejects tampered user payload with 401", () => {
    const raw = signInitData({ auth_date: nowSec, user: JSON.stringify({ id: 999999 }) });
    const tampered = raw.replace("999999", TEST_UID);
    const res = verifyTelegramInitData(tampered, { botToken: BOT_TOKEN, allowedUserIds: ALLOWED, nowSec });
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);
  });

  it("rejects duplicate keys to prevent parameter pollution", () => {
    const raw = signInitData({ auth_date: nowSec, user: JSON.stringify({ id: Number(TEST_UID) }) });
    const dup = `${raw}&auth_date=${nowSec}`;
    const res = verifyTelegramInitData(dup, { botToken: BOT_TOKEN, allowedUserIds: ALLOWED, nowSec });
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);
    assert.equal(res.error, "DUPLICATE_FIELD");
  });

  it("rejects expired auth_date (> 600s) with 401", () => {
    const raw = signInitData({ auth_date: nowSec - 601, user: JSON.stringify({ id: Number(TEST_UID) }) });
    const res = verifyTelegramInitData(raw, { botToken: BOT_TOKEN, allowedUserIds: ALLOWED, nowSec });
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);
    assert.equal(res.error, "INIT_DATA_EXPIRED");
  });

  it("rejects future auth_date (> +60s) with 401", () => {
    const raw = signInitData({ auth_date: nowSec + 61, user: JSON.stringify({ id: Number(TEST_UID) }) });
    const res = verifyTelegramInitData(raw, { botToken: BOT_TOKEN, allowedUserIds: ALLOWED, nowSec });
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);
    assert.equal(res.error, "AUTH_DATE_FUTURE");
  });

  it("rejects non-allowlisted user.id with 403", () => {
    const raw = signInitData({ auth_date: nowSec, user: JSON.stringify({ id: 55555555 }) });
    const res = verifyTelegramInitData(raw, { botToken: BOT_TOKEN, allowedUserIds: ALLOWED, nowSec });
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
    assert.equal(res.error, "USER_NOT_ALLOWED");
  });

  it("rejects invalid start_param with 400", () => {
    const raw = signInitData({
      auth_date: nowSec,
      start_param: "../etc/passwd",
      user: JSON.stringify({ id: Number(TEST_UID) }),
    });
    const res = verifyTelegramInitData(raw, { botToken: BOT_TOKEN, allowedUserIds: ALLOWED, nowSec });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
    assert.equal(res.error, "INVALID_START_PARAM");
  });

  it("validates start_param regex strictly", () => {
    assert.equal(validateStartParam("q_abc123_XYZ-9").ok, true);
    assert.equal(validateStartParam("q_1").ok, false);
    assert.equal(validateStartParam("admin_bypass").ok, false);
    assert.equal(validateStartParam("q_<script>").ok, false);
  });

  it("redacts secrets and enforces rate limit", () => {
    assert.equal(redactSecrets("err supersecret123", ["supersecret123"]), "err [REDACTED]");
    const lim = createRateLimiter();
    assert.equal(lim("k", 2, 1000, 100).allowed, true);
    assert.equal(lim("k", 2, 1000, 200).allowed, true);
    assert.equal(lim("k", 2, 1000, 300).allowed, false);
    assert.equal(lim("k", 2, 1000, 1200).allowed, true);
  });
});

describe("validators", () => {
  it("validates control payloads", () => {
    assert.equal(validateControlPayload({ action: "START", target_n: 5, max_per_company: 2, resume_tailoring_mode: "auto" }).ok, true);
    assert.equal(validateControlPayload({ action: "START", target_n: 21 }).ok, false);
    assert.equal(validateControlPayload({ action: "SHEET_RETRY_ONLY", job_id: "JOB-001" }).ok, true);
    assert.equal(validateControlPayload({ action: "SHEET_RETRY_ONLY", job_id: "" }).ok, false);
    assert.equal(validateControlPayload({ action: "RELEASE_STALE_TASK", job_id: "JOB-001" }).ok, true);
    assert.equal(validateControlPayload({ action: "RELEASE_STALE_TASK", job_id: "" }).ok, false);
    assert.equal(validateControlPayload({ action: "DROP_TABLE" }).ok, false);
  });

  it("validates answer payloads and external URLs", () => {
    assert.equal(validateAnswerPayload({ batch_id: "q_JOB1_abcd", answers: { relocation: true, ctc: 1000000 }, save_to_verified: true }).ok, true);
    assert.equal(validateAnswerPayload({ batch_id: "bad batch!", answers: {} }).ok, false);
    assert.equal(validateAnswerPayload({ approve_reusable: true, key: "hometown_city", decision: "approve" }).ok, true);
    assert.equal(sanitizeExternalUrl("https://careers.example.com/job/1"), "https://careers.example.com/job/1");
    assert.equal(sanitizeExternalUrl("javascript:alert(1)"), "");
    assert.equal(sanitizeExternalUrl("http://insecure.example.com"), "");
  });
});
