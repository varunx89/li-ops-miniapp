export const ALLOWED_CONTROL_ACTIONS = new Set([
  "START",
  "DRY_RUN",
  "PAUSE",
  "RESUME",
  "SKIP_JOB",
  "SHEET_RETRY_ONLY",
  "REPLAY_ONE_JOB",
  "RELEASE_STALE_TASK",
]);

export const ALLOWED_TAILORING_MODES = new Set([
  "auto",
  "always_master",
  "force_tailor",
]);

const ID_RE = /^[a-zA-Z0-9._:-]{1,96}$/;
const BATCH_ID_RE = /^(?:q_)?[a-zA-Z0-9._:-]{4,80}$/;

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

/**
 * Validate and normalize POST /api/control payload.
 */
export function validateControlPayload(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: "INVALID_BODY", message: "Request body must be a JSON object." };
  }
  const action = String(body.action || "").trim().toUpperCase();
  if (!ALLOWED_CONTROL_ACTIONS.has(action)) {
    return { ok: false, error: "INVALID_ACTION", message: "Unsupported control action." };
  }

  if (action === "START" || action === "DRY_RUN") {
    const targetRaw = body.target_n === undefined ? 5 : Number(body.target_n);
    const maxCoRaw = body.max_per_company === undefined ? 2 : Number(body.max_per_company);
    if (!Number.isInteger(targetRaw) || targetRaw < 1 || targetRaw > 20) {
      return { ok: false, error: "INVALID_TARGET_N", message: "target_n must be an integer between 1 and 20." };
    }
    if (!Number.isInteger(maxCoRaw) || maxCoRaw < 1 || maxCoRaw > 10) {
      return { ok: false, error: "INVALID_MAX_PER_COMPANY", message: "max_per_company must be between 1 and 10." };
    }
    const mode = String(body.resume_tailoring_mode || "auto").trim();
    if (!ALLOWED_TAILORING_MODES.has(mode)) {
      return { ok: false, error: "INVALID_TAILORING_MODE", message: "Invalid resume_tailoring_mode." };
    }
    return {
      ok: true,
      value: {
        action,
        target_n: targetRaw,
        max_per_company: maxCoRaw,
        force_48h: Boolean(body.force_48h),
        dry_run: action === "DRY_RUN" ? true : Boolean(body.dry_run),
        resume_tailoring_mode: mode,
      },
    };
  }

  if (action === "PAUSE" || action === "RESUME") {
    const runId = String(body.run_id || "").trim();
    if (runId && !ID_RE.test(runId)) {
      return { ok: false, error: "INVALID_RUN_ID", message: "Invalid run_id format." };
    }
    return { ok: true, value: { action, run_id: runId } };
  }

  // SKIP_JOB, SHEET_RETRY_ONLY, REPLAY_ONE_JOB require job_id.
  const jobId = String(body.job_id || "").trim();
  if (!jobId || !ID_RE.test(jobId)) {
    return { ok: false, error: "INVALID_JOB_ID", message: "Valid job_id is required." };
  }
  return { ok: true, value: { action, job_id: jobId } };
}

/**
 * Validate and normalize POST /api/questions/answer payload.
 */
export function validateAnswerPayload(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: "INVALID_BODY", message: "Request body must be a JSON object." };
  }

  if (body.approve_reusable === true) {
    const key = String(body.key || "").trim();
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(key)) {
      return { ok: false, error: "INVALID_KEY", message: "Invalid reusable answer key." };
    }
    const action = body.decision === "dismiss" ? "dismiss" : "approve";
    return {
      ok: true,
      value: {
        mode: "reusable_decision",
        key,
        decision: action,
        job_id: body.job_id && ID_RE.test(String(body.job_id)) ? String(body.job_id) : "",
      },
    };
  }

  const batchId = String(body.batch_id || "").trim();
  if (!batchId || !BATCH_ID_RE.test(batchId)) {
    return { ok: false, error: "INVALID_BATCH_ID", message: "Invalid batch_id format." };
  }
  if (!isPlainObject(body.answers)) {
    return { ok: false, error: "INVALID_ANSWERS", message: "answers must be a JSON object." };
  }

  const cleanAnswers = {};
  const entries = Object.entries(body.answers);
  if (entries.length > 40) {
    return { ok: false, error: "TOO_MANY_ANSWERS", message: "At most 40 answers allowed per batch." };
  }
  for (const [k, v] of entries) {
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(k)) {
      return { ok: false, error: "INVALID_ANSWER_KEY", message: `Invalid answer key: ${k}` };
    }
    if (typeof v === "string") {
      if (v.length > 1000) {
        return { ok: false, error: "ANSWER_TOO_LONG", message: `Answer for ${k} exceeds 1000 chars.` };
      }
      cleanAnswers[k] = v.trim();
    } else if (typeof v === "boolean") {
      cleanAnswers[k] = v;
    } else if (typeof v === "number" && Number.isFinite(v)) {
      cleanAnswers[k] = v;
    } else if (v === null) {
      cleanAnswers[k] = "";
    } else {
      return { ok: false, error: "INVALID_ANSWER_TYPE", message: `Unsupported answer type for ${k}.` };
    }
  }

  return {
    ok: true,
    value: {
      batch_id: batchId,
      answers: cleanAnswers,
      save_to_verified: Boolean(body.save_to_verified),
    },
  };
}

/**
 * Strip URL schemes other than https: (prevents javascript:/data:/http: injection).
 */
export function sanitizeExternalUrl(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "NA") return "";
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "https:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}
