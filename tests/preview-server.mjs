// Dev-only visual preview server (excluded from Dockerfile via .dockerignore).
// Serves realistic mock data + ?theme=light|dark toggle so you can inspect UI before Cloud Run deploy.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };

const MOCK = {
  "/api/status": {
    ok: true,
    phase: "APPLY",
    last_heartbeat_at: new Date(Date.now() - 48000).toISOString(),
    last_heartbeat_source: "li_queue claimed_at",
    oracle_mem_available_mb: 461,
    pending_questions_count: 1,
    needs_you_count: 2,
    active_run: {
      run_id: "2026-12-31T0800IST-preview",
      status: "RUNNING",
      paused: false,
      dry_run: false,
      target_n: 5,
      discovered_count: 8,
      submitted_count: 2,
      blocked_count: 1,
      human_required_count: 1,
      consecutive_timeouts: 0,
      window_used: "ats+24h",
    },
    active_job: {
      job_id: "JOB-PREVIEW-003",
      company: "Qualcomm",
      job_title: "Associate Engineer",
      ats_provider: "Eightfold",
      status: "RUNNING",
      attempt_count: 1,
      application_url: "https://careers.qualcomm.com/careers/job/446722447362",
    },
  },
  "/api/needs-you": {
    ok: true,
    count: 2,
    items: [
      { job_id: "JOB-P-01", company: "Great Learning", job_title: "AI Engineer", status: "HUMAN_ACTION_REQUIRED", ats_provider: "GoogleForms", profile_fit: 91, credibility: 90, error_code: "GOOGLE_FORM_MANUAL_ONLY", confirmation_proof: "NA", notes: "Manual submit only", application_url: "https://docs.google.com/forms/d/e/example/viewform" },
      { job_id: "JOB-P-02", company: "MetLife", job_title: "Software Engineer I", status: "APPLY_CONFIRMED_UNSHEETED", ats_provider: "Avature", profile_fit: 96, credibility: 96, error_code: "SHEETS_TIMEOUT", confirmation_proof: "proofs/JOB-P-02_confirmed.png", notes: "Retry Sheet only", application_url: "https://metlife.avature.net/en_US/ml/ApplicationMethods?jobId=21680" },
    ],
  },
  "/api/questions": {
    ok: true,
    pending_count: 1,
    pending_batches: [
      {
        batch_id: "q_JOBPREVIEW003_a1b2",
        job_id: "JOB-PREVIEW-003",
        company: "Qualcomm",
        created_at: new Date(Date.now() - 90000).toISOString(),
        questions_json: JSON.stringify([
          { id: "notice_period", label: "Notice period", type: "select", options: ["Immediate", "15 days", "30 days"], required: true },
          { id: "open_relocate", label: "Open to relocate to Hyderabad?", type: "boolean", required: true },
          { id: "expected_ctc_lpa", label: "Expected CTC (INR)", type: "number", required: true, placeholder: "1000000" },
        ]),
      },
    ],
    reusable_candidates: [
      { key: "notice_period", value: "Immediate", company: "Qualcomm", job_id: "JOB-PREVIEW-003" },
    ],
  },
  "/api/analytics": {
    ok: true,
    max_per_company: 2,
    funnel: { discovered: 48, queued: 18, submitted: 6, blocked: 4, manual: 3 },
    ats_stats: [
      { ats_provider: "Avature", encounter_count: 4, submitted_count: 3, blocked_count: 0, skill_exists: true },
      { ats_provider: "Eightfold", encounter_count: 3, submitted_count: 2, blocked_count: 0, skill_exists: true },
      { ats_provider: "Lever", encounter_count: 3, submitted_count: 0, blocked_count: 2, skill_exists: true },
    ],
    company_caps_7d: [
      { company: "MetLife", count: 1 },
      { company: "Qualcomm", count: 2 },
    ],
    resume_split: { MASTER: 5, TAILORED: 1 },
    daily_trend: [
      { label: "Dec 26", count: 1 },
      { label: "Dec 27", count: 2 },
      { label: "Dec 28", count: 1 },
      { label: "Dec 29", count: 3 },
      { label: "Dec 30", count: 1 },
    ],
    blocker_summary: [
      { status: "BLOCKED_WAF", count: 2 },
      { status: "BLOCKED_CAPTCHA", count: 1 },
      { status: "HUMAN_ACTION_REQUIRED", count: 2 },
    ],
    skill_alerts: [
      { ats_provider: "ripplehire", reason: "3 encounters without SKILL.md" },
    ],
  },
};

const themeArg = process.env.THEME === "dark" ? "dark" : "light";
const THEME_INJECT = themeArg === "dark"
  ? `<script>window.Telegram={WebApp:{ready(){},expand(){},onEvent(){},initData:"preview",initDataUnsafe:{},themeParams:{bg_color:"#17212b",secondary_bg_color:"#232e3c",section_bg_color:"#1f2936",text_color:"#f5f5f5",hint_color:"#8e9ba8",link_color:"#6ab2f2",button_color:"#5288c1",button_text_color:"#ffffff",destructive_text_color:"#ef6b6b",header_bg_color:"#17212b",bottom_bar_bg_color:"#1f2936"}}};</script>`
  : `<script>window.Telegram={WebApp:{ready(){},expand(){},onEvent(){},initData:"preview",initDataUnsafe:{},themeParams:{bg_color:"#ffffff",secondary_bg_color:"#f4f4f5",section_bg_color:"#ffffff",text_color:"#111827",hint_color:"#6b7280",link_color:"#2481cc",button_color:"#2481cc",button_text_color:"#ffffff",destructive_text_color:"#d92d20",header_bg_color:"#ffffff",bottom_bar_bg_color:"#f4f4f5"}}};</script>`;

const srv = http.createServer(async (req, res) => {
  const urlPath = new URL(req.url || "/", "http://localhost").pathname;
  if (MOCK[urlPath]) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(MOCK[urlPath]));
    return;
  }
  if (req.method === "POST" && urlPath.startsWith("/api/")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, message: "Mock action accepted." }));
    return;
  }
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const buf = await fs.readFile(path.join(PUBLIC_DIR, rel));
  let out = buf;
  if (rel === "index.html") {
    out = Buffer.from(buf.toString("utf8").replace('<script src="https://telegram.org/js/telegram-web-app.js" defer></script>', THEME_INJECT));
  } else if (rel === "app.js") {
    out = Buffer.from(buf.toString("utf8").replace("https://myn8n.hellum.dev/webhook/li-app", "/api"));
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(rel)] || "application/octet-stream" });
  res.end(out);
});

const port = Number(process.env.PREVIEW_PORT || 4173);
srv.listen(port, "127.0.0.1", () => console.log(`preview (${themeArg}): http://127.0.0.1:${port}`));
