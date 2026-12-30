import { buildProgressRing, buildSparkline, buildSplitRing } from "/charts.js";

const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
const API_BASE = "https://myn8n.hellum.dev/webhook/li-app";
const START_PARAM_RE = /^q_[a-zA-Z0-9_-]{4,64}$/;

const state = {
  tab: "status",
  loading: true,
  refreshing: false,
  error: "",
  needsFilter: "ALL",
  focusBatchId: null,
  status: null,
  needsYou: null,
  inbox: null,
  analytics: null,
  form: {
    target_n: 5,
    max_per_company: 2,
    force_48h: false,
    dry_run: true,
    resume_tailoring_mode: "auto",
    job_id: "",
  },
  draftAnswers: {},
  draftSaveVerified: {},
  questionErrors: {},
};

const root = document.getElementById("view-root");
const subEl = document.getElementById("topbar-sub");
const refreshBtn = document.getElementById("refresh-btn");
const authBanner = document.getElementById("auth-banner");
const badgeInbox = document.getElementById("badge-inbox");
const badgeNeeds = document.getElementById("badge-needs");
const toastEl = document.getElementById("toast");
const ptrBanner = document.getElementById("ptr-banner");
const modalBackdrop = document.getElementById("modal-backdrop");
const modalTitle = document.getElementById("modal-title");
const modalBody = document.getElementById("modal-body");
const modalCancel = document.getElementById("modal-cancel");
const modalConfirm = document.getElementById("modal-confirm");

let toastTimer = null;
let pendingModalAction = null;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = String(v);
    else if (k === "text") node.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
  return node;
}

function safeHttpsUrl(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "NA") return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function haptic(type = "light") {
  try {
    if (!tg || !tg.HapticFeedback) return;
    if (type === "select") tg.HapticFeedback.selectionChanged();
    else if (type === "success" || type === "warning" || type === "error") tg.HapticFeedback.notificationOccurred(type);
    else tg.HapticFeedback.impactOccurred(type);
  } catch {}
}

function showToast(msg) {
  toastEl.textContent = String(msg);
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
}

function applyTelegramTheme() {
  if (!tg) return;
  const p = tg.themeParams || {};
  const map = {
    bg_color: "--tg-theme-bg-color",
    secondary_bg_color: "--tg-theme-secondary-bg-color",
    section_bg_color: "--tg-theme-section-bg-color",
    text_color: "--tg-theme-text-color",
    hint_color: "--tg-theme-hint-color",
    link_color: "--tg-theme-link-color",
    button_color: "--tg-theme-button-color",
    button_text_color: "--tg-theme-button-text-color",
    destructive_text_color: "--tg-theme-destructive-text-color",
    section_separator_color: "--tg-theme-section-separator-color",
    header_bg_color: "--tg-theme-header-bg-color",
    bottom_bar_bg_color: "--tg-theme-bottom-bar-bg-color",
  };
  const style = document.documentElement.style;
  for (const [key, cssVar] of Object.entries(map)) {
    if (p[key]) style.setProperty(cssVar, p[key]);
  }
  try {
    if (p.header_bg_color && typeof tg.setHeaderColor === "function") tg.setHeaderColor(p.header_bg_color);
    if (p.secondary_bg_color && typeof tg.setBackgroundColor === "function") tg.setBackgroundColor(p.secondary_bg_color);
  } catch {}
}

function readRawInitData() {
  if (tg && typeof tg.initData === "string" && tg.initData) return tg.initData;
  return "";
}

function detectStartParam() {
  const fromUnsafe = tg && tg.initDataUnsafe ? tg.initDataUnsafe.start_param : "";
  const qs = new URLSearchParams(window.location.search);
  const fromUrl = qs.get("tgWebAppStartParam") || qs.get("startapp") || "";
  const candidate = String(fromUnsafe || fromUrl || "").trim();
  return START_PARAM_RE.test(candidate) ? candidate : null;
}

function syncBackButton() {
  if (!tg || !tg.BackButton) return;
  const shouldShow = !modalBackdrop.hidden || Boolean(state.focusBatchId && state.tab === "inbox");
  try {
    if (shouldShow) tg.BackButton.show();
    else tg.BackButton.hide();
  } catch {}
}

function openModal(title, body, confirmLabel, onConfirm, isDanger = false) {
  modalTitle.textContent = title;
  modalBody.textContent = body;
  modalConfirm.textContent = confirmLabel;
  modalConfirm.className = isDanger ? "btn btn-danger" : "btn btn-primary";
  pendingModalAction = onConfirm;
  modalBackdrop.hidden = false;
  syncBackButton();
}

function closeModal() {
  modalBackdrop.hidden = true;
  pendingModalAction = null;
  syncBackButton();
}

modalCancel.addEventListener("click", () => {
  haptic("light");
  closeModal();
});
modalBackdrop.addEventListener("click", (ev) => {
  if (ev.target === modalBackdrop) closeModal();
});
modalConfirm.addEventListener("click", async () => {
  const fn = pendingModalAction;
  closeModal();
  if (fn) await fn();
});

async function apiFetch(path, options = {}) {
  const headers = { Accept: "application/json", ...(options.headers || {}) };
  const initData = readRawInitData();
  if (initData) headers["X-Telegram-Init-Data"] = initData;
  if (options.body) headers["Content-Type"] = "application/json";
  const url = path.startsWith("https://") ? path : `${API_BASE}${path}`;
  const resp = await fetch(url, { ...options, headers });
  let data = {};
  try { data = await resp.json(); } catch { data = {}; }
  if (!resp.ok) {
    const err = new Error(data.message || `Request failed (${resp.status}).`);
    err.status = resp.status;
    err.code = data.error || "HTTP_ERROR";
    throw err;
  }
  return data;
}

function formatAge(iso) {
  if (!iso || iso === "NA") return "No heartbeat yet";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Unknown";
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return hr < 48 ? `${hr}h ago` : `${Math.floor(hr / 24)}d ago`;
}

function statusPill(label, tone = "") {
  return el("span", { class: `pill ${tone}`.trim(), text: label });
}

function toneForPhase(phase) {
  const p = String(phase || "").toUpperCase();
  if (p === "DISCOVER" || p === "APPLY" || p === "RUNNING") return "pill-live";
  if (p.includes("PAUSE") || p.includes("WARN")) return "pill-warn";
  if (p === "DONE" || p === "SUBMITTED") return "pill-ok";
  if (p.includes("FAIL") || p.includes("BLOCK") || p.includes("ERROR")) return "pill-danger";
  return "";
}

function updateBadges() {
  const qCount = Number(state.inbox?.pending_count ?? state.status?.pending_questions_count ?? 0);
  const nCount = Number(state.needsYou?.count ?? state.status?.needs_you_count ?? 0);
  badgeInbox.hidden = qCount <= 0;
  badgeInbox.textContent = qCount > 9 ? "9+" : String(qCount);
  badgeNeeds.hidden = nCount <= 0;
  badgeNeeds.textContent = nCount > 9 ? "9+" : String(nCount);
}

function switchTab(nextTab) {
  if (state.tab !== nextTab) haptic("select");
  state.tab = nextTab;
  for (const btn of document.querySelectorAll(".tab-btn")) {
    const active = btn.dataset.tab === nextTab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  }
  syncBackButton();
  render();
}

for (const btn of document.querySelectorAll(".tab-btn")) {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
}

async function loadAllData(manual = false) {
  if (manual) {
    state.refreshing = true;
    refreshBtn.classList.add("spinning");
    haptic("light");
  }
  state.error = "";
  authBanner.hidden = true;
  try {
    const [status, needsYou, inbox, analytics] = await Promise.all([
      apiFetch("/status"),
      apiFetch("/needs-you"),
      apiFetch("/questions"),
      apiFetch("/analytics"),
    ]);
    state.status = status;
    state.needsYou = needsYou;
    state.inbox = inbox;
    state.analytics = analytics;
    subEl.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    updateBadges();
  } catch (err) {
    state.error = err.message || "Unable to load data.";
    authBanner.textContent = state.error;
    authBanner.hidden = false;
    subEl.textContent = err.status === 401 || err.status === 403 ? "Auth required" : "Offline";
    if (manual) haptic("error");
  } finally {
    state.loading = false;
    state.refreshing = false;
    refreshBtn.classList.remove("spinning");
    render();
  }
}

async function sendControl(payload, successMsg) {
  try {
    const res = await apiFetch("/control", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    haptic("success");
    showToast(res.message || successMsg || "Command accepted.");
    await loadAllData(false);
  } catch (err) {
    haptic("error");
    showToast(err.message || "Command failed.");
  }
}

function renderSkeleton() {
  return [
    el("div", { class: "skeleton" }),
    el("div", { class: "skeleton" }),
    el("div", { class: "skeleton" }),
  ];
}

function renderStatus() {
  const s = state.status;
  if (!s) {
    return el("div", { class: "card empty-state" },
      el("h3", { text: "No status yet" }),
      el("p", { class: "muted", text: state.error || "Pull down or tap refresh to load live status." })
    );
  }
  const run = s.active_run || s.latest_run || {};
  const phase = String(s.phase || "IDLE").toUpperCase();
  const submitted = Number(run.submitted_count ?? 0);
  const targetN = Number(run.target_n ?? 5);
  const timeouts = Number(run.consecutive_timeouts ?? 0);
  const memMb = s.oracle_mem_available_mb;
  const activeJob = s.active_job;
  const pendingQ = Number(state.inbox?.pending_count ?? s.pending_questions_count ?? 0);
  const needsCnt = Number(state.needsYou?.count ?? s.needs_you_count ?? 0);

  const hero = el("section", { class: "card hero-card" },
    buildProgressRing(submitted, targetN, 88),
    el("div", { class: "hero-meta" },
      el("div", { class: "card-row" },
        statusPill(phase, toneForPhase(phase)),
        run.dry_run ? statusPill("Dry Run", "pill-warn") : null
      ),
      el("h2", { class: "hero-title", text: run.run_id ? String(run.run_id) : "Ready for next run" }),
      el("p", { class: "muted", text: run.status ? `State: ${run.status} · Window: ${run.window_used || "NA"}` : "No active run right now." })
    )
  );

  const metrics = el("section", { class: "grid-2" },
    el("div", { class: "metric-card" },
      el("span", { class: "metric-label", text: "Worker Heartbeat" }),
      el("span", { class: "metric-value", text: formatAge(s.last_heartbeat_at) }),
      el("span", { class: "metric-sub", text: s.last_heartbeat_source || "Last li_queue update" })
    ),
    el("div", { class: "metric-card" },
      el("span", { class: "metric-label", text: "Oracle RAM Free" }),
      el("span", { class: "metric-value", text: (memMb !== null && memMb !== undefined && memMb !== "" && Number.isFinite(Number(memMb))) ? `${Number(memMb)} MiB` : "NA" }),
      el("span", { class: "metric-sub", text: s.active_alive === false && s.active_job_id ? "Worker inactive · min 200 MiB" : "Pre-flight min 200 MiB" })
    ),
    el("div", { class: "metric-card" },
      el("span", { class: "metric-label", text: "Timeout Breaker" }),
      el("div", { class: "card-row" },
        el("span", { class: "metric-value", text: `${timeouts}/2` }),
        el("span", { class: "timeout-dots", "aria-label": `${timeouts} of 2 timeouts` },
          el("span", { class: `timeout-dot ${timeouts >= 1 ? (timeouts >= 2 ? "trip" : "hit") : ""}`.trim() }),
          el("span", { class: `timeout-dot ${timeouts >= 2 ? "trip" : ""}`.trim() })
        )
      ),
      el("span", { class: "metric-sub", text: timeouts >= 2 ? "Paused offline" : "Auto-pauses at 2" })
    ),
    el("div", { class: "metric-card" },
      el("span", { class: "metric-label", text: "Run Counts" }),
      el("span", { class: "metric-value", text: `${Number(run.discovered_count ?? 0)} found` }),
      el("span", { class: "metric-sub", text: `${Number(run.blocked_count ?? 0)} blocked · ${Number(run.human_required_count ?? 0)} manual` })
    )
  );

  const jobCard = el("section", { class: "card" },
    el("h3", { class: "card-title", text: "Active Job" }),
    activeJob
      ? el("div", {},
          el("div", { class: "card-row" },
            el("strong", { text: `${activeJob.company || "NA"} — ${activeJob.job_title || "NA"}` }),
            statusPill(activeJob.status || "RUNNING", "pill-live")
          ),
          el("p", { class: "muted", text: `${activeJob.job_id || "NA"} · ${activeJob.ats_provider || "NA"} · Attempt ${activeJob.attempt_count ?? 1}` }),
          safeHttpsUrl(activeJob.application_url)
            ? el("a", { class: "btn btn-link", href: safeHttpsUrl(activeJob.application_url), target: "_blank", rel: "noopener noreferrer", text: "Open Posting ↗" })
            : null
        )
      : el("p", { class: "muted", text: "No job is dispatched or running right now." })
  );

  const jumps = el("section", { style: "display:flex;flex-direction:column;gap:8px" },
    el("button", { class: "quick-link-card", type: "button", onclick: () => switchTab("inbox") },
      el("div", {}, el("strong", { text: "Question Inbox" }), el("p", { class: "muted", text: pendingQ ? `${pendingQ} pending Q&A batch(es)` : "All caught up" })),
      statusPill(pendingQ ? String(pendingQ) : "0", pendingQ ? "pill-live" : "")
    ),
    el("button", { class: "quick-link-card", type: "button", onclick: () => switchTab("needs") },
      el("div", {}, el("strong", { text: "Needs You Queue" }), el("p", { class: "muted", text: needsCnt ? `${needsCnt} job(s) waiting for review` : "No blocked or manual jobs" })),
      statusPill(needsCnt ? String(needsCnt) : "0", needsCnt ? "pill-warn" : "")
    )
  );

  return [hero, metrics, jobCard, jumps];
}

function renderToggle(label, checked, onChange) {
  return el("div", { class: "toggle-row" },
    el("span", { text: label }),
    el("label", { class: "switch" },
      el("input", { type: "checkbox", checked: Boolean(checked), onchange: (e) => { haptic("select"); onChange(e.target.checked); } }),
      el("span", { class: "slider" })
    )
  );
}

function renderControls() {
  const activeRun = state.status?.active_run || state.status?.latest_run || {};
  const isPaused = Boolean(activeRun.paused) || String(activeRun.status || "").startsWith("PAUSED");

  const startCard = el("section", { class: "card" },
    el("h3", { class: "card-title", text: "Start Run" }),
    el("div", { class: "grid-2" },
      el("div", { class: "field" },
        el("label", { for: "ctrl-target", text: "Target N (1–20)" }),
        el("input", {
          id: "ctrl-target", class: "input", type: "number", min: "1", max: "20",
          value: String(state.form.target_n),
          oninput: (e) => { state.form.target_n = Number(e.target.value); },
        })
      ),
      el("div", { class: "field" },
        el("label", { for: "ctrl-cap", text: "7d Company Cap" }),
        el("input", {
          id: "ctrl-cap", class: "input", type: "number", min: "1", max: "10",
          value: String(state.form.max_per_company),
          oninput: (e) => { state.form.max_per_company = Number(e.target.value); },
        })
      )
    ),
    el("div", { class: "field" },
      el("label", { text: "Resume Tailoring Mode" }),
      el("div", { class: "segmented", role: "group", "aria-label": "Resume tailoring mode" },
        ["auto", "always_master", "force_tailor"].map((mode) =>
          el("button", {
            type: "button",
            class: `seg-btn ${state.form.resume_tailoring_mode === mode ? "active" : ""}`.trim(),
            text: mode === "always_master" ? "Master" : mode === "force_tailor" ? "Tailor" : "Auto",
            onclick: () => { haptic("select"); state.form.resume_tailoring_mode = mode; render(); },
          })
        )
      )
    ),
    renderToggle("Force 48h LinkedIn fallback", state.form.force_48h, (v) => { state.form.force_48h = v; }),
    renderToggle("Dry run (discover & enqueue only)", state.form.dry_run, (v) => { state.form.dry_run = v; }),
    el("div", { class: "btn-row", style: "margin-top:10px" },
      el("button", {
        class: "btn btn-primary", type: "button",
        text: state.form.dry_run ? "Start Dry Run" : "Start Live Run",
        onclick: () => {
          const n = state.form.target_n;
          const cap = state.form.max_per_company;
          if (!Number.isInteger(n) || n < 1 || n > 20) return showToast("Target N must be 1 to 20.");
          if (!Number.isInteger(cap) || cap < 1 || cap > 10) return showToast("Company cap must be 1 to 10.");
          const action = state.form.dry_run ? "DRY_RUN" : "START";
          openModal(
            state.form.dry_run ? "Start Dry Run?" : "Start Live Apply Run?",
            `Target N: ${n}, 7d cap: ${cap}, mode: ${state.form.resume_tailoring_mode}, 48h fallback: ${state.form.force_48h ? "Yes" : "No"}.`,
            state.form.dry_run ? "Start Dry Run" : "Start Live",
            () => sendControl({ action, target_n: n, max_per_company: cap, force_48h: state.form.force_48h, dry_run: state.form.dry_run, resume_tailoring_mode: state.form.resume_tailoring_mode }, "Run started.")
          );
        },
      })
    )
  );

  const runCard = el("section", { class: "card" },
    el("h3", { class: "card-title", text: "Active Run Control" }),
    el("p", { class: "muted", style: "margin-bottom:10px", text: activeRun.run_id ? `Target run: ${activeRun.run_id} (${activeRun.status || "NA"})` : "No active run found." }),
    el("div", { class: "btn-row" },
      el("button", {
        class: "btn btn-danger", type: "button", disabled: !activeRun.run_id || isPaused,
        text: "Pause Run",
        onclick: () => openModal("Pause Active Run?", "The current job finishes cleanly, then no more jobs dispatch.", "Pause", () => sendControl({ action: "PAUSE", run_id: activeRun.run_id || "" }, "Pause requested."), true),
      }),
      el("button", {
        class: "btn btn-secondary", type: "button", disabled: !activeRun.run_id || !isPaused,
        text: "Resume Run",
        onclick: () => openModal("Resume Run?", `Resume ${activeRun.run_id || "active run"}?`, "Resume", () => sendControl({ action: "RESUME", run_id: activeRun.run_id || "" }, "Resume requested.")),
      })
    )
  );

  const jobCard = el("section", { class: "card" },
    el("h3", { class: "card-title", text: "Single Job Action" }),
    el("div", { class: "field" },
      el("label", { for: "ctrl-job-id", text: "Job ID" }),
      el("input", {
        id: "ctrl-job-id", class: "input", type: "text", placeholder: "JOB-...",
        value: state.form.job_id,
        oninput: (e) => { state.form.job_id = e.target.value.trim(); },
      })
    ),
    el("div", { class: "btn-row" },
      el("button", {
        class: "btn btn-secondary", type: "button", text: "Skip Job",
        onclick: () => {
          if (!state.form.job_id) return showToast("Enter a Job ID first.");
          openModal("Skip Job?", `Mark ${state.form.job_id} as SKIPPED_BY_USER?`, "Skip", () => sendControl({ action: "SKIP_JOB", job_id: state.form.job_id }, "Job skipped."), true);
        },
      }),
      el("button", {
        class: "btn btn-secondary", type: "button", text: "Retry Sheet",
        onclick: () => {
          if (!state.form.job_id) return showToast("Enter a Job ID first.");
          openModal("Retry Sheet Only?", `Upsert ${state.form.job_id} to Google Sheets without re-applying?`, "Retry Sheet", () => sendControl({ action: "SHEET_RETRY_ONLY", job_id: state.form.job_id }, "Sheet retry sent."));
        },
      }),
      el("button", {
        class: "btn btn-primary", type: "button", text: "Replay Job",
        onclick: () => {
          if (!state.form.job_id) return showToast("Enter a Job ID first.");
          openModal("Replay One Job?", `Dispatch a fresh single-job apply run for ${state.form.job_id}?`, "Replay", () => sendControl({ action: "REPLAY_ONE_JOB", job_id: state.form.job_id }, "Replay started."));
        },
      }),
      el("button", {
        class: "btn btn-danger", type: "button", text: "Release Stale",
        onclick: () => {
          if (!state.form.job_id) return showToast("Enter a Job ID first.");
          openModal("Release Stale Task?", `Mark RUNNING job ${state.form.job_id} as UNCONFIRMED_SUBMIT (RELEASED_BY_USER)? Only use if confirmed dead.`, "Release", () => sendControl({ action: "RELEASE_STALE_TASK", job_id: state.form.job_id }, "Stale task released."), true);
        },
      })
    )
  );

  return [startCard, runCard, jobCard];
}

function parseQuestions(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw || "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function renderQuestionInput(batchId, q) {
  const key = String(q.id || "");
  if (!state.draftAnswers[batchId]) state.draftAnswers[batchId] = {};
  const draft = state.draftAnswers[batchId];
  const errMsg = state.questionErrors[batchId]?.[key];

  if (q.type === "boolean") {
    if (draft[key] === undefined) draft[key] = false;
    return el("div", { class: "field" },
      renderToggle(q.label + (q.required ? " *" : ""), Boolean(draft[key]), (v) => { draft[key] = v; }),
      errMsg ? el("span", { class: "field-error", text: errMsg }) : null
    );
  }

  let control;
  if (q.type === "select") {
    const opts = Array.isArray(q.options) ? q.options : [];
    control = el("select", {
      class: "select",
      onchange: (e) => { draft[key] = e.target.value; },
    },
      el("option", { value: "", text: "Select an option…" }),
      opts.map((opt) => el("option", { value: String(opt), text: String(opt), selected: String(draft[key] || "") === String(opt) }))
    );
  } else if (q.type === "number") {
    control = el("input", {
      class: "input", type: "number", inputmode: "decimal",
      value: draft[key] === undefined ? "" : String(draft[key]),
      placeholder: q.placeholder ? String(q.placeholder) : "Enter number",
      oninput: (e) => { draft[key] = e.target.value === "" ? "" : Number(e.target.value); },
    });
  } else {
    control = el("input", {
      class: "input", type: "text",
      value: draft[key] === undefined ? "" : String(draft[key]),
      placeholder: q.placeholder ? String(q.placeholder) : "Enter answer",
      oninput: (e) => { draft[key] = e.target.value; },
    });
  }

  return el("div", { class: "field" },
    el("label", { text: q.label || key }, q.required ? el("span", { class: "req-star", text: "*" }) : null),
    control,
    errMsg ? el("span", { class: "field-error", text: errMsg }) : null
  );
}

function renderInbox() {
  const batches = Array.isArray(state.inbox?.pending_batches) ? state.inbox.pending_batches : [];
  const reusable = Array.isArray(state.inbox?.reusable_candidates) ? state.inbox.reusable_candidates : [];
  const visible = state.focusBatchId
    ? batches.filter((b) => String(b.batch_id) === state.focusBatchId || `q_${b.batch_id}` === state.focusBatchId)
    : batches;

  const nodes = [];
  if (state.focusBatchId) {
    nodes.push(el("button", {
      class: "btn btn-link", type: "button", text: "← Show all pending batches",
      onclick: () => { state.focusBatchId = null; syncBackButton(); render(); },
    }));
  }

  if (!visible.length) {
    nodes.push(el("div", { class: "card empty-state" },
      el("h3", { text: state.focusBatchId ? "Batch not pending" : "Inbox clear" }),
      el("p", { class: "muted", text: state.focusBatchId ? "This question batch was already answered or expired." : "No pending Q&A requests from Antigravity." })
    ));
  } else {
    for (const batch of visible) {
      const bId = String(batch.batch_id || "");
      const qs = parseQuestions(batch.questions_json);
      if (state.draftSaveVerified[bId] === undefined) state.draftSaveVerified[bId] = true;

      nodes.push(el("section", { class: "card" },
        el("div", { class: "card-row", style: "margin-bottom:8px" },
          el("div", {},
            el("h3", { class: "card-title", style: "margin:0", text: batch.company || "Question Batch" }),
            el("p", { class: "muted", text: `${batch.job_id || "NA"} · ${formatAge(batch.created_at)}` })
          ),
          statusPill("Pending", "pill-live")
        ),
        qs.map((q) => renderQuestionInput(bId, q)),
        el("label", { class: "check-row" },
          el("input", {
            type: "checkbox", checked: Boolean(state.draftSaveVerified[bId]),
            onchange: (e) => { state.draftSaveVerified[bId] = e.target.checked; },
          }),
          el("span", { text: "Flag answers to save in candidate_profile.json" })
        ),
        el("button", {
          class: "btn btn-primary", type: "button", style: "width:100%;margin-top:8px",
          text: "Submit Answers",
          onclick: async () => {
            const draft = state.draftAnswers[bId] || {};
            const errs = {};
            const payloadAns = {};
            for (const q of qs) {
              const k = String(q.id || "");
              const v = draft[k];
              if (q.type === "boolean") {
                payloadAns[k] = Boolean(v);
              } else if (q.required && (v === undefined || v === null || String(v).trim() === "")) {
                errs[k] = "Required field.";
              } else if (q.type === "number" && v !== "" && v !== undefined && !Number.isFinite(Number(v))) {
                errs[k] = "Enter a valid number.";
              } else if (v !== undefined) {
                payloadAns[k] = q.type === "number" && v !== "" ? Number(v) : v;
              }
            }
            state.questionErrors[bId] = errs;
            if (Object.keys(errs).length) {
              haptic("warning");
              showToast("Complete required fields.");
              render();
              return;
            }
            try {
              await apiFetch("/questions/answer", {
                method: "POST",
                body: JSON.stringify({ batch_id: bId, answers: payloadAns, save_to_verified: Boolean(state.draftSaveVerified[bId]) }),
              });
              haptic("success");
              showToast("Answers delivered to worker.");
              state.focusBatchId = null;
              delete state.draftAnswers[bId];
              await loadAllData(false);
            } catch (err) {
              haptic("error");
              showToast(err.message || "Submit failed.");
            }
          },
        })
      ));
    }
  }

  if (reusable.length) {
    nodes.push(el("p", { class: "section-label", text: "Candidate Profile Suggestions" }));
    for (const item of reusable) {
      nodes.push(el("section", { class: "card" },
        el("div", { class: "card-row" },
          el("strong", { text: item.key || "Field" }),
          statusPill("Review", "pill-warn")
        ),
        el("p", { class: "muted", style: "margin:4px 0 8px", text: `Value: ${String(item.value ?? "NA")} (from ${item.company || item.job_id || "recent run"})` }),
        el("p", { class: "muted", style: "margin-bottom:8px", text: "Approve marks this value for manual update into candidate_profile.json." }),
        el("div", { class: "btn-row" },
          el("button", {
            class: "btn btn-primary", type: "button", text: "Approve",
            onclick: async () => {
              try {
                await apiFetch("/questions/answer", { method: "POST", body: JSON.stringify({ mode: "reusable_decision", key: item.key, job_id: item.job_id || "", decision: "approve" }) });
                haptic("success");
                showToast("Flagged for candidate_profile.json.");
                await loadAllData(false);
              } catch (err) { showToast(err.message || "Failed."); }
            },
          }),
          el("button", {
            class: "btn btn-secondary", type: "button", text: "Dismiss",
            onclick: async () => {
              try {
                await apiFetch("/questions/answer", { method: "POST", body: JSON.stringify({ mode: "reusable_decision", key: item.key, job_id: item.job_id || "", decision: "dismiss" }) });
                haptic("light");
                showToast("Dismissed.");
                await loadAllData(false);
              } catch (err) { showToast(err.message || "Failed."); }
            },
          })
        )
      ));
    }
  }

  return nodes;
}

const NEEDS_FILTERS = [
  ["ALL", "All"],
  ["APPLY_CONFIRMED_UNSHEETED", "Unsheeted"],
  ["BLOCKED_CAPTCHA", "CAPTCHA"],
  ["BLOCKED_WAF", "WAF"],
  ["LOGIN_CREDENTIAL_REQUIRED", "Login"],
  ["HUMAN_ACTION_REQUIRED", "Manual"],
  ["UNCONFIRMED_SUBMIT", "Unconfirmed"],
];

function renderNeedsYou() {
  const all = Array.isArray(state.needsYou?.items) ? state.needsYou.items : [];
  const filtered = state.needsFilter === "ALL" ? all : all.filter((j) => j.status === state.needsFilter);

  const chipRow = el("div", { class: "chips", role: "group", "aria-label": "Filter needs you items" },
    NEEDS_FILTERS.map(([code, label]) =>
      el("button", {
        type: "button",
        class: `chip ${state.needsFilter === code ? "active" : ""}`.trim(),
        text: label,
        onclick: () => { haptic("select"); state.needsFilter = code; render(); },
      })
    )
  );

  if (!filtered.length) {
    return [chipRow, el("div", { class: "card empty-state" },
      el("h3", { text: "Nothing in this view" }),
      el("p", { class: "muted", text: "No blocked, manual, or unsheeted jobs match this filter." })
    )];
  }

  const cards = filtered.map((item) => {
    const safeUrl = safeHttpsUrl(item.application_url);
    const isUnsheeted = item.status === "APPLY_CONFIRMED_UNSHEETED";
    const proofText = [item.error_code !== "NA" ? `Error: ${item.error_code}` : "", item.confirmation_proof !== "NA" ? `Proof: ${item.confirmation_proof}` : "", item.notes !== "NA" ? `Notes: ${item.notes}` : ""].filter(Boolean).join(" · ");

    return el("section", { class: "card" },
      el("div", { class: "card-row" },
        el("strong", { text: item.company || "NA" }),
        statusPill(item.status || "MANUAL", isUnsheeted ? "pill-warn" : toneForPhase(item.status))
      ),
      el("p", { style: "margin:4px 0 2px;font-weight:600", text: item.job_title || "NA" }),
      el("p", { class: "muted", text: `${item.job_id || "NA"} · ${item.ats_provider || "NA"} · Fit ${item.profile_fit ?? 0} · Cred ${item.credibility ?? 0}` }),
      proofText ? el("div", { class: "proof-box", text: proofText }) : null,
      el("div", { class: "btn-row", style: "margin-top:10px" },
        safeUrl
          ? el("a", { class: "btn btn-secondary", href: safeUrl, target: "_blank", rel: "noopener noreferrer", text: "Open Link ↗" })
          : null,
        isUnsheeted
          ? el("button", {
              class: "btn btn-primary", type: "button", text: "Retry Sheet",
              onclick: () => openModal("Retry Sheet Only?", `Upsert ${item.job_id} to Google Sheets without re-applying?`, "Retry Sheet", () => sendControl({ action: "SHEET_RETRY_ONLY", job_id: item.job_id }, "Sheet retry sent.")),
            })
          : el("button", {
              class: "btn btn-secondary", type: "button", text: "Replay",
              onclick: () => openModal("Replay Job?", `Dispatch a fresh single-job apply run for ${item.job_id}?`, "Replay", () => sendControl({ action: "REPLAY_ONE_JOB", job_id: item.job_id }, "Replay started.")),
            }),
        el("button", {
          class: "btn btn-danger", type: "button", text: "Skip",
          onclick: () => openModal("Skip Job?", `Mark ${item.job_id} as SKIPPED_BY_USER?`, "Skip", () => sendControl({ action: "SKIP_JOB", job_id: item.job_id }, "Job skipped."), true),
        })
      )
    );
  });

  return [chipRow, ...cards];
}

function renderBarRow(label, rightText, pct, fillClass = "") {
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  return el("div", { class: "bar-row" },
    el("div", { class: "bar-label" },
      el("span", { text: label }),
      el("span", { class: "muted", text: rightText })
    ),
    el("div", { class: "bar-track" },
      el("div", { class: `bar-fill ${fillClass}`.trim(), style: `width:${safePct}%` })
    )
  );
}

function renderStats() {
  const a = state.analytics;
  if (!a) {
    return el("div", { class: "card empty-state" },
      el("h3", { text: "No analytics yet" }),
      el("p", { class: "muted", text: state.error || "Analytics appear after your first discovery run." })
    );
  }
  const f = a.funnel || {};
  const maxFunnel = Math.max(1, Number(f.discovered) || Number(f.queued) || 1);
  const atsRows = Array.isArray(a.ats_stats) ? a.ats_stats : [];
  const capRows = Array.isArray(a.company_caps_7d) ? a.company_caps_7d : [];
  const resumeSplit = a.resume_split || { MASTER: 0, TAILORED: 0 };
  const skillAlerts = Array.isArray(a.skill_alerts) ? a.skill_alerts : [];
  const trend = Array.isArray(a.daily_trend) ? a.daily_trend : [];
  const blockerCounts = Array.isArray(a.blocker_summary) ? a.blocker_summary : [];
  const maxCap = Math.max(1, Number(a.max_per_company) || 2);

  const funnelCard = el("section", { class: "card" },
    el("h3", { class: "card-title", text: "Funnel Conversion" }),
    renderBarRow("Discovered", String(f.discovered ?? 0), ((f.discovered ?? 0) / maxFunnel) * 100),
    renderBarRow("Queued", String(f.queued ?? 0), ((f.queued ?? 0) / maxFunnel) * 100),
    renderBarRow("Submitted", String(f.submitted ?? 0), ((f.submitted ?? 0) / maxFunnel) * 100, "bar-fill-ok"),
    renderBarRow("Blocked", String(f.blocked ?? 0), ((f.blocked ?? 0) / maxFunnel) * 100, "bar-fill-danger"),
    renderBarRow("Manual / Hold", String(f.manual ?? 0), ((f.manual ?? 0) / maxFunnel) * 100, "bar-fill-warn")
  );

  const trendCard = el("section", { class: "card" },
    el("div", { class: "card-row", style: "margin-bottom:6px" },
      el("h3", { class: "card-title", style: "margin:0", text: "Daily Submissions" }),
      el("span", { class: "muted", text: `${trend.reduce((s, p) => s + (Number(p.count) || 0), 0)} total` })
    ),
    buildSparkline(trend)
  );

  const atsCard = el("section", { class: "card" },
    el("h3", { class: "card-title", text: "ATS Submitted vs Blocked" }),
    atsRows.length
      ? atsRows.map((r) => {
          const sub = Number(r.submitted_count) || 0;
          const blk = Number(r.blocked_count) || 0;
          const tot = Math.max(1, sub + blk, Number(r.encounter_count) || 0);
          return el("div", { class: "bar-row" },
            el("div", { class: "bar-label" },
              el("span", { text: `${r.ats_provider}${r.skill_exists ? " ✓" : ""}` }),
              el("span", { class: "muted", text: `${sub} ok · ${blk} blk · ${Number(r.encounter_count) || 0} seen` })
            ),
            el("div", { class: "bar-track" },
              el("div", { class: "bar-fill bar-fill-ok", style: `width:${(sub / tot) * 100}%` }),
              el("div", { class: "bar-fill bar-fill-danger", style: `width:${(blk / tot) * 100}%` })
            )
          );
        })
      : el("p", { class: "muted", text: "No ATS stats yet." })
  );

  const splitCard = el("section", { class: "card hero-card" },
    buildSplitRing(resumeSplit.MASTER, resumeSplit.TAILORED),
    el("div", { class: "hero-meta" },
      el("h3", { class: "card-title", style: "margin:0", text: "Resume Variants" }),
      el("p", { class: "muted", text: `MASTER: ${Number(resumeSplit.MASTER) || 0} · TAILORED: ${Number(resumeSplit.TAILORED) || 0}` })
    )
  );

  const capCard = el("section", { class: "card" },
    el("h3", { class: "card-title", text: "7-Day Company Cap Meter" }),
    capRows.length
      ? capRows.map((c) => renderBarRow(c.company, `${c.count} / ${maxCap}`, (c.count / maxCap) * 100, c.count >= maxCap ? "bar-fill-danger" : "bar-fill-ok"))
      : el("p", { class: "muted", text: "No confirmed applications in the last 7 days." })
  );

  const blockerCard = el("section", { class: "card" },
    el("h3", { class: "card-title", text: "Blockers Summary" }),
    blockerCounts.length
      ? el("div", { class: "btn-row" }, blockerCounts.map((b) => statusPill(`${b.status}: ${b.count}`, toneForPhase(b.status))))
      : el("p", { class: "muted", text: "Zero blockers recorded." })
  );

  const alertCard = el("section", { class: "card" },
    el("h3", { class: "card-title", text: "ATS Skill-Threshold Alerts" }),
    skillAlerts.length
      ? skillAlerts.map((al) => el("div", { class: "banner banner-warn", style: "margin:6px 0 0", text: `${al.ats_provider}: ${al.reason}` }))
      : el("p", { class: "muted", text: "No pending ATS skill review alerts." })
  );

  return [funnelCard, trendCard, atsCard, splitCard, capCard, blockerCard, alertCard];
}

function render() {
  root.replaceChildren();
  const content = state.loading
    ? renderSkeleton()
    : state.tab === "status" ? renderStatus()
    : state.tab === "controls" ? renderControls()
    : state.tab === "inbox" ? renderInbox()
    : state.tab === "needs" ? renderNeedsYou()
    : renderStats();
  const items = Array.isArray(content) ? content : [content];
  for (const node of items) if (node) root.appendChild(node);
}

// Pull-to-refresh touch gesture.
let ptrStartY = 0;
let ptrArmed = false;
window.addEventListener("touchstart", (e) => {
  if (window.scrollY === 0 && e.touches.length === 1) {
    ptrStartY = e.touches[0].clientY;
    ptrArmed = true;
  }
}, { passive: true });
window.addEventListener("touchmove", (e) => {
  if (!ptrArmed || state.refreshing) return;
  const dy = e.touches[0].clientY - ptrStartY;
  ptrBanner.classList.toggle("visible", dy > 55);
}, { passive: true });
window.addEventListener("touchend", () => {
  if (ptrArmed && ptrBanner.classList.contains("visible")) {
    ptrBanner.classList.remove("visible");
    loadAllData(true);
  }
  ptrArmed = false;
}, { passive: true });

refreshBtn.addEventListener("click", () => loadAllData(true));

// Telegram WebApp lifecycle boot.
if (tg) {
  try {
    tg.ready();
    tg.expand();
    applyTelegramTheme();
    tg.onEvent("themeChanged", applyTelegramTheme);
    if (tg.BackButton) {
      tg.BackButton.onClick(() => {
        if (!modalBackdrop.hidden) closeModal();
        else if (state.focusBatchId && state.tab === "inbox") {
          state.focusBatchId = null;
          syncBackButton();
          render();
        }
      });
    }
  } catch {}
}

const sp = detectStartParam();
if (sp) {
  state.focusBatchId = sp;
  switchTab("inbox");
}
render();
loadAllData(false);
