// The tracker: same rules and look as the original index.html, now on Supabase with roles.
// startTracker() mounts into the page shell (app/page.tsx) and returns a cleanup function.
import {
  getSupabase, configured, APP_ENV, itemToRow, rowToItem, rowToSettings, settingsToRow,
  type Item, type Settings,
} from "./supabase";

type Role = "superadmin" | "poster" | "editor" | "sbm";
type BoostState = "none" | "planned" | "running" | "awaiting" | "submitted" | "locked";
type Lock = { at: string; plan: number; spent: number };
type Series = {
  id: string; name: string; short: string; postOn: string[]; boostOn: string;
  collab: string; days: number; approvers: string[]; sub: string;
};

// ---------------------------------------------------------------------------
// Fixed lists
// ---------------------------------------------------------------------------
const STAGES_REEL = ["Editing", "Ready for review", "Changes needed", "Approved", "Scheduled", "Posted", "Boosted"];
const STAGES_INTRO = ["Editing", "Internal review", "Changes needed", "Approved", "Scheduled", "Posted"];
const STAGES_ASSET = ["Editing", "Internal review", "Changes needed", "Approved"];
const STAGE_VAR: Record<string, string> = { "Editing": "--st-edit", "Ready for review": "--st-review", "Internal review": "--st-review", "Changes needed": "--st-changes", "Approved": "--st-approved", "Scheduled": "--st-sched", "Posted": "--st-posted", "Boosted": "--st-boosted" };
const RANK: Record<string, number> = { "Editing": 0, "Ready for review": 1, "Internal review": 1, "Changes needed": 1, "Approved": 3, "Scheduled": 4, "Posted": 5, "Boosted": 6 };
const WAITING = ["Editor", "Village", "SBM", "Zeal Scents", "Jua by Agar", "Partner", "Nobody"];
const BUNDLES = [{ c: 5, k: 10 }, { c: 70, k: 155 }, { c: 350, k: 770 }, { c: 700, k: 1540 }, { c: 1400, k: 3080 }, { c: 3500, k: 7690 }, { c: 7000, k: 15370 }, { c: 17500, k: 38410 }];
const SERIES: Series[] = [
  { id: "zeal", name: "Zeal Scents", short: "Zeal", postOn: ["Ajuma's page"], boostOn: "Ajuma's page", collab: "Zeal Scents", days: 3, approvers: ["SBM", "Zeal Scents"], sub: "Posted and boosted on Ajuma's page, collab with Zeal Scents (credited to Zeal Scents only). Reels need SBM and Zeal Scents to approve. The intro is approved internally, with no collab and no boost." },
  { id: "visits", name: "SBM bank visits", short: "Bank visit", postOn: ["Ajuma's page"], boostOn: "Ajuma's page", collab: "", days: 3, approvers: ["SBM"], sub: "Ajuma at the bank. Posted and boosted on Ajuma's page; collab partner to confirm. Every reel ends with the bank visit end credit, and Bank visit 4 also ends with the Asante SBM credit. Reels need SBM to approve." },
  { id: "jua", name: "Tommaso at Jua by Agar", short: "Tommaso", postOn: ["Ajuma's page"], boostOn: "Ajuma's page", collab: "Jua by Agar", days: 3, approvers: ["SBM", "Jua by Agar"], sub: "Posted and boosted on Ajuma's page, collab with Jua by Agar (credited to Jua by Agar only). Each reel ends with the Jua visit end credit. Reels need SBM and Jua by Agar to approve." },
  { id: "digital", name: "Digital onboarding", short: "Digital", postOn: ["SBM's page", "Ajuma's page"], boostOn: "SBM's page", collab: "Ajuma", days: 7, approvers: ["SBM"], sub: "The click-to-onboard reels. Posted on SBM's page and Ajuma's page as a collab, boosted on SBM's page only. They carry the link, so they get the biggest share of the pool. Reels need SBM to approve, and can't be scheduled until the link is live." },
  { id: "money", name: "Money Model", short: "Money Model", postOn: ["Ajuma's page"], boostOn: "Ajuma's page", collab: "SBM", days: 2, approvers: ["SBM"], sub: "Posted and boosted on Ajuma's page, credited to SBM. Reels need SBM to approve. The intro and outro are internal assets that go inside every reel. Money Model can post during the pause." },
];
const MONTHS = [{ k: "2026-12", n: "December 2026" }, { k: "2027-01", n: "January 2027" }, { k: "2027-02", n: "February 2027" }];
const DEFAULTS: Settings = { pool: 240000, ttPct: 40, maxLive: 2, shares: { zeal: 14, visits: 23, jua: 10, digital: 35, money: 18 }, seriesDue: {}, pause: [], pauseExempt: ["money"], noPostDays: ["2026-12-25", "2026-12-26", "2026-12-31", "2027-01-01", "2027-01-02"], linkLive: false };
const ROLE_NAME: Record<Role, string> = { superadmin: "Super admin", poster: "Poster", editor: "Editor", sbm: "SBM" };
const ORDER: Record<string, number> = {}; SERIES.forEach((s, i) => { ORDER[s.id] = i; });
const TORDER: Record<string, number> = { intro: 0, reel: 1, asset: 2 };

// ---------------------------------------------------------------------------
// Pure helpers (dates are YYYY-MM-DD strings in local time, never parsed as UTC)
// ---------------------------------------------------------------------------
type Kid = Node | string | null | undefined | false;
function el(tag: string, attrs?: Record<string, string> | null, kids?: Kid[]): any {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    if (k === "text") e.textContent = attrs[k];
    else if (k === "class") e.className = attrs[k];
    else e.setAttribute(k, attrs[k]);
  }
  (kids || []).forEach((c) => { if (c) e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
  return e;
}
const $ = (id: string): any => document.getElementById(id);
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
function pd(s: string) { const p = String(s || "").split("-"); return new Date(+p[0], (+p[1] || 1) - 1, +p[2] || 1); }
function ymd(d: Date) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function addDays(d: Date, n: number) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; }
function today() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function dayDiff(a: string, b: string) { return Math.round((pd(a).getTime() - pd(b).getTime()) / 86400000); }
function fmt(s: string) { if (!s) return "No date"; return pd(s).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); }
function fmtShort(s: string) { return pd(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" }); }
function fmtStamp(iso: string) { const d = new Date(iso); if (isNaN(d.getTime())) return ""; return d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); }
function kes(n: number) { return "KES " + Math.round(n || 0).toLocaleString("en-US"); }
function num(x: unknown) { const n = +(x as number); return isFinite(n) ? n : 0; }
function stageVar(s: string) { return STAGE_VAR[s] || "--muted"; }
function rank(s: string) { return RANK[s] || 0; }
function pill(s: string) { const p = el("span", { class: "pill", text: s }); p.style.setProperty("--c", "var(" + stageVar(s) + ")"); return p; }
function sdot(sid: string) { const d = el("span", { class: "sd" }); d.style.setProperty("--s", "var(--se-" + sid + ")"); return d; }
function seriesOf(id: string) { return SERIES.find((s) => s.id === id) || null; }
function typeOf(v: Item) { return v.type === "intro" ? "intro" : v.type === "asset" ? "asset" : "reel"; }
function isReel(v: Item) { return typeOf(v) === "reel"; }
function stagesFor(v: Item) { const t = typeOf(v); return t === "reel" ? STAGES_REEL : t === "intro" ? STAGES_INTRO : STAGES_ASSET; }
function approversOf(v: Item) { if (!isReel(v)) return ["Village"]; const s = seriesOf(v.series); return s ? s.approvers : ["SBM"]; }
function missing(v: Item) { const ap = v.approvals || {}; return approversOf(v).filter((a) => !ap[a]); }
function isApproved(v: Item) { return rank(v.stage) >= 3; }
function minStart(v: Item) { return v.postDate ? ymd(addDays(pd(v.postDate), 1)) : ""; }
function effStart(v: Item) { const m = minStart(v); return v.boostStart && v.boostStart > m ? v.boostStart : m; }
function isBoosted(v: Item) { return isReel(v) && num(v.boostDays) > 0 && !!v.postDate; }
function boostEnd(v: Item) { return ymd(addDays(pd(effStart(v)), num(v.boostDays) - 1)); }
function actualOf(v: Item) { return num(v.spentIG) + num(v.spentTT); }
function postOnText(v: Item) { const p = v.postedOn && v.postedOn.length ? v.postedOn : (seriesOf(v.series)?.postOn || []); return p.join(" + "); }
function boostOnText(v: Item) { return v.boostedOn || seriesOf(v.series)?.boostOn || ""; }

/* TikTok bundles: closest bundle or mix to a target */
const memo: Record<number, { items: number[]; sum: number }> = {};
function suggest(target: number) {
  target = Math.round(target);
  if (target <= 0) return { items: [] as number[], sum: 0 };
  if (memo[target]) return memo[target];
  const best = { sc: Infinity, items: [] as number[], sum: 0 };
  (function go(start: number, items: number[], sum: number) {
    if (items.length) { const sc = Math.abs(sum - target) + 15 * items.length; if (sc < best.sc) { best.sc = sc; best.items = items.slice(); best.sum = sum; } }
    if (items.length >= 5 || sum > target * 2 + 200) return;
    for (let i = start; i < BUNDLES.length; i++) { items.push(BUNDLES[i].c); go(i, items, sum + BUNDLES[i].k); items.pop(); }
  })(0, [], 0);
  memo[target] = { items: best.items, sum: best.sum };
  return memo[target];
}
function mixText(items: number[]) {
  if (!items.length) return "No bundle";
  const cnt: Record<number, number> = {}, order: number[] = [];
  items.forEach((c) => { if (!cnt[c]) { cnt[c] = 0; order.push(c); } cnt[c]++; });
  return order.map((c) => (cnt[c] > 1 ? cnt[c] + " × " + c : String(c))).join(" + ") + " coins";
}

// ---------------------------------------------------------------------------
// The mounted tracker
// ---------------------------------------------------------------------------
export function startTracker(): () => void {
  const sb = getSupabase();
  let disposed = false;

  let videos: Item[] = [];
  let S: Settings = clone(DEFAULTS);
  let OWN: { linkLive: boolean; locks: Record<string, Lock> } = { linkLive: false, locks: {} };
  let itemRows: any[] = [], spendRows: any[] = [], lockRows: any[] = [];
  let comments: any[] = [], events: any[] = [], reviewLinks: any[] = [];
  let seen: Record<string, boolean> = {};
  let commentDraft: Record<string, { body: string; time: string }> = {};
  let showAddressed: Record<string, boolean> = {};
  let openReviews: Record<string, boolean> = {};
  let openBudget: Record<string, boolean> = {};
  let closePrompt: Record<string, string> = {};
  // Posts whose "Keep this date" is unticked along with a move, so they can make room.
  let unlockAlso: Record<string, string[]> = {};
  const rvBlocks: Record<string, { box: any; head: any; frame: any; rest: any; url: string }> = {};
  let role: Role | null = null;
  let user: any = null;
  let loaded = false, pending = false;
  let confirming: Record<string, boolean> = {}, unlocking: Record<string, boolean> = {};
  let pausePrompt: Record<string, string> = {};
  // Moving a post: also move the posts after it by the same number of days?
  let shiftPrompt: Record<string, string> = {};
  type Plan = { from: string; days: number; dues: boolean; all: boolean };
  let shiftPlan: Record<string, Plan> = {};
  // Undo: the last change this person can take back (saved in the database).
  let undoInfo: { id: number; label: string; actor_email: string; created_at: string } | null = null;
  let undoBusy = false;
  const UNDO_SHOW_MS = 20 * 1000; // the Undo bar hides itself 20 seconds after it appears
  let undoTimer: any = null;
  const undoShownAt: Record<number, number> = {};
  let shiftDues: Record<string, boolean> = {};
  // Card edits wait here until the person presses Done.
  let held: Record<string, Record<string, unknown>> = {};
  // Cards are folded to one line; these are the open ones.
  let openCards: Record<string, boolean> = {};
  let cache: any = {};
  let teamOpen = false;
  let loginMode: "" | "login" | "recover" = "";
  let channel: any = null, pollTimer: any = null, loadSeq = 0;
  const reloadTimers: Record<string, any> = {};

  // ---- roles ----
  const isAdmin = () => role === "superadmin";
  const isPoster = () => role === "poster";
  const isEditor = () => role === "editor";
  const isCrew = () => isAdmin() || isPoster() || isEditor();
  const seesMoney = () => isAdmin() || isPoster() || role === "sbm";

  // ---- settings-dependent helpers ----
  const isLocked = (v: Item) => !!(OWN.locks && OWN.locks[v.id]);
  const effDue = (v: Item) => v.editDue || (S.seriesDue && S.seriesDue[v.series]) || "";
  function pauseRange() { const p = S.pause; return Array.isArray(p) && p.length === 2 && p[0] && p[1] ? p : null; }
  function inPause(s: string) { const p = pauseRange(); return !!s && !!p && s >= p[0] && s <= p[1]; }
  function pauseApplies(v: Item, s: string) { return inPause(s) && (S.pauseExempt || []).indexOf(v.series) < 0; }
  function isNoPost(s: string) { return !!s && (S.noPostDays || []).indexOf(s) >= 0; }
  function noPostText() { return (S.noPostDays || []).slice().sort().map(fmtShort).join(", "); }
  function pauseText() { const p = pauseRange(); return p ? fmtShort(p[0]) + " to " + fmtShort(p[1]) : ""; }
  function byDate(a: Item, b: Item) {
    const ka = typeOf(a) === "asset" ? "9" + (effDue(a) || "9") : (a.postDate || "8"), kb = typeOf(b) === "asset" ? "9" + (effDue(b) || "9") : (b.postDate || "8");
    return ka.localeCompare(kb) || (TORDER[typeOf(a)] - TORDER[typeOf(b)]) || (a.id > b.id ? 1 : -1);
  }
  function numbering(): Record<string, number> {
    if (cache.nums) return cache.nums;
    const m: Record<string, number> = {};
    SERIES.forEach((s) => {
      videos.filter((v) => v.series === s.id && isReel(v))
        .sort((a, b) => (a.postDate || "9").localeCompare(b.postDate || "9") || (a.id > b.id ? 1 : -1))
        .forEach((v, i) => { m[v.id] = i + 1; });
    });
    return (cache.nums = m);
  }
  function neededForTarget(v: Item): Item | null {
    if (typeOf(v) !== "asset" || !v.neededFor) return null;
    const rs = videos.filter((x) => x.series === v.series && isReel(x) && x.postDate).sort((a, b) => a.postDate.localeCompare(b.postDate));
    if (!rs.length) return null;
    return v.neededFor === "last" ? rs[rs.length - 1] : rs[0];
  }
  function nameOf(v: Item) { const s = seriesOf(v.series), sh = s ? s.short : v.series, t = typeOf(v); if (t === "asset") return v.title || "Untitled asset"; return t === "intro" ? sh + " intro" : sh + " " + (numbering()[v.id] || ""); }

  // ---- boost lifecycle ----
  function boostState(v: Item): BoostState {
    if (!isBoosted(v)) return "none";
    if (isLocked(v)) return "locked";
    const tk = ymd(today());
    if (tk < effStart(v)) return "planned";
    if (tk <= boostEnd(v)) return "running";
    return v.submittedAt ? "submitted" : "awaiting";
  }
  const boostOpen = (v: Item) => { const st = boostState(v); return st === "planned" || st === "none"; };

  // ---- money ----
  function seriesBudget(sid: string) { return S.pool * num(S.shares[sid]) / 100; }
  function seriesCalc(sid: string) {
    cache.sc = cache.sc || {}; if (cache.sc[sid]) return cache.sc[sid];
    const rs = videos.filter((v) => v.series === sid && isReel(v)), B = seriesBudget(sid);
    let lockedSpent = 0, open = 0, spent = 0;
    rs.forEach((v) => { spent += actualOf(v); if (isLocked(v)) lockedSpent += actualOf(v); else open++; });
    const rem = B - lockedSpent;
    return (cache.sc[sid] = { B, lockedSpent, open, rem, per: open ? Math.max(0, rem) / open : 0, spent, count: rs.length });
  }
  function planFor(v: Item) {
    const c = seriesCalc(v.series);
    const perVideo = isLocked(v) ? num(OWN.locks[v.id].plan) : c.per;
    const days = num(v.boostDays) > 0 ? num(v.boostDays) : 0;
    const perDay = days ? perVideo / days : 0;
    const mix = suggest(perDay * S.ttPct / 100);
    const tt = Math.min(mix.sum, perDay), ig = Math.max(0, perDay - tt);
    return { perVideo, days, perDay, mix, tt, ig };
  }
  function spendStatus(v: Item, p: { perVideo: number }) {
    const a = actualOf(v); if (!(a > 0)) return { t: "Nothing spent yet", c: "t-muted" };
    const d = a - p.perVideo;
    if (Math.abs(d) < 1) return { t: kes(a) + " · On budget", c: "t-green" };
    return d > 0 ? { t: kes(a) + " · Overspent by " + kes(d), c: "t-red" } : { t: kes(a) + " · Underspent by " + kes(-d), c: "t-blue" };
  }

  /* boosts live at once */
  // Counts boosts as they will be once pending changes are saved: a post with
  // "move the posts after it too" chosen shifts those posts in the count as well.
  function liveOn(day: Date, exceptId: string | null) {
    let n = 0;
    const plans = Object.keys(shiftPlan).filter((id) => shiftPlan[id].all && held[id] && held[id].postDate).map((id) => ({ id, ...shiftPlan[id] }));
    videos.forEach((v) => {
      if (v.id === exceptId || !isBoosted(v)) return;
      let start = pd(effStart(v));
      plans.forEach((p) => { if (v.id !== p.id && v.postDate && v.postDate >= p.from && !fixedPost(v)) start = addDays(start, p.days); });
      const k = Math.round((day.getTime() - start.getTime()) / 86400000); if (k >= 0 && k < num(v.boostDays)) n++;
    });
    return n;
  }
  function warnFor(v: Item) {
    const msg: string[] = [];
    if (v.postDate && isNoPost(v.postDate)) msg.push("Nobody posts on " + fmt(v.postDate) + ". Move it to another day.");
    if (v.postDate && pauseApplies(v, v.postDate)) msg.push("This posts during the pause (" + pauseText() + ").");
    const due = effDue(v), nft = neededForTarget(v);
    if (nft && due && !isApproved(v) && due >= nft.postDate) msg.push("It's due on or after " + nameOf(nft) + " posts (" + fmt(nft.postDate) + "). Move the due date earlier.");
    if (v.postDate && due && !isApproved(v) && v.postDate <= due) msg.push("It posts on or before its edit deadline (" + fmt(due) + "). Give the editor at least a day before posting.");
    if (!isBoosted(v) || !boostOpen(v)) return msg.join(" ");
    const st = pd(effStart(v)), days = num(v.boostDays);
    let bad: Date | null = null;
    for (let i = 0; i < days; i++) { const d = addDays(st, i); if (liveOn(d, v.id) + 1 > S.maxLive) { bad = d; break; } }
    if (bad) {
      const cnt = liveOn(bad, v.id) + 1;
      let alt: Date | null = null;
      for (let s = 1; s <= 21 && !alt; s++) { const st2 = addDays(st, s); let ok = true; for (let j = 0; j < days; j++) { if (liveOn(addDays(st2, j), v.id) + 1 > S.maxLive) { ok = false; break; } } if (ok) alt = st2; }
      msg.push(cnt + " boosts live on " + fmt(ymd(bad)) + "." + (alt ? " Start this boost on " + fmt(ymd(alt)) + " instead." : " Shorten it or move it."));
    }
    return msg.join(" ");
  }
  function dueStatus(v: Item) {
    const due = effDue(v); if (!due) return null;
    if (isApproved(v)) return { t: "✓ Done", c: "t-muted" };
    const n = dayDiff(due, ymd(today()));
    if (n < 0) return { t: "Overdue by " + (-n) + (n === -1 ? " day" : " days"), c: "t-red" };
    if (n === 0) return { t: "Due today", c: "t-red" };
    return { t: n + (n === 1 ? " day left" : " days left"), c: n <= 3 ? "t-blue" : "t-muted" };
  }
  function stageBlock(v: Item, s: string) {
    if (rank(s) >= 3) { const m = missing(v); if (m.length) return "Needs approval from " + m.join(" and ") + " first. A super admin ticks it under Approvals."; }
    if (v.series === "digital" && isReel(v) && rank(s) >= 4 && !OWN.linkLive) return "Digital reels can't be scheduled or posted until the onboarding link is live.";
    return "";
  }

  // ---- messages ----
  let toastTimer: any = null;
  function toast(msg: string) { const t = $("toast"); if (!t) return; t.textContent = msg; t.style.display = "block"; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.style.display = "none"; }, 6000); }
  function friendly(e: any) {
    if (!e) return "That change wasn't saved.";
    if (e.code === "42501" || /row-level security/i.test(e.message || "")) return "That change wasn't saved. Your role can't do that.";
    return e.message || "That change wasn't saved.";
  }
  function setStatus(text?: string) {
    const s = $("status"); if (!s) return;
    if (text) { s.textContent = text; return; }
    if (!loaded) { s.textContent = "Loading the tracker…"; return; }
    if (!role) s.textContent = "Calendar only. Team members can sign in to see the full tracker.";
    else if (role === "sbm") s.textContent = "Read-only client view. Updates show as soon as the team makes them.";
    else s.textContent = "Live. Changes save for everyone and show straight away.";
  }

  // ---------------------------------------------------------------------------
  // Data
  // ---------------------------------------------------------------------------
  function mergeSettings(d: Partial<Settings> | null): Settings {
    const n = clone(DEFAULTS);
    if (d) {
      if (d.pool != null && isFinite(+d.pool)) n.pool = +d.pool;
      if (d.ttPct != null && isFinite(+d.ttPct)) n.ttPct = +d.ttPct;
      if (d.maxLive && isFinite(+d.maxLive)) n.maxLive = +d.maxLive;
      if (d.shares) for (const k in d.shares) n.shares[k] = num(d.shares[k]);
      if (d.seriesDue) for (const j in d.seriesDue) n.seriesDue[j] = String(d.seriesDue[j] || "");
      if (Array.isArray(d.pause)) n.pause = d.pause.length === 2 ? d.pause.map(String) : [];
      if (Array.isArray(d.noPostDays)) n.noPostDays = d.noPostDays.map(String);
      if (Array.isArray(d.pauseExempt)) n.pauseExempt = d.pauseExempt.map(String);
      n.linkLive = !!d.linkLive;
    }
    return n;
  }
  function rebuild() {
    const sp: Record<string, any> = {}; spendRows.forEach((r) => { sp[r.item_id] = r; });
    videos = itemRows.map((r) => {
      const v = rowToItem(r), s = sp[v.id];
      v.spentIG = s ? num(s.spent_ig) : 0; v.spentTT = s ? num(s.spent_tt) : 0;
      v.spendNote = s ? (s.spend_note || "") : ""; v.submittedAt = s ? s.submitted_at : null;
      return v;
    }).filter((v) => seriesOf(v.series));
    const lk: Record<string, Lock> = {}; lockRows.forEach((r) => { lk[r.item_id] = { at: r.locked_at, plan: num(r.plan), spent: num(r.spent) }; });
    OWN = { linkLive: !!S.linkLive, locks: lk };
  }
  function check<T>(r: { data: T; error: any }): T { if (r.error) throw r.error; return r.data; }
  // Reviews and alerts are extras: if their tables aren't there yet, the rest still loads.
  function soft(r: { data: any; error: any }): any[] { if (r.error) { console.warn("Reviews/alerts not available:", r.error.message); return []; } return r.data || []; }

  // Each fetch returns a function that stores its result, so a stale load can be dropped.
  function fetchTable(name: string): Promise<() => void> {
    if (!sb) return Promise.resolve(() => {});
    if (!role) {
      if (name === "items") return Promise.resolve(sb.from("public_calendar").select("*")).then((r) => { const d = check(r) || []; return () => { itemRows = d; }; });
      if (name === "settings") return Promise.resolve(sb.from("public_settings").select("*").maybeSingle()).then((r) => { const d = check(r); return () => { S = mergeSettings(rowToSettings(d)); }; });
      return Promise.resolve(() => { if (name === "spend") spendRows = []; if (name === "locks") lockRows = []; comments = []; events = []; reviewLinks = []; });
    }
    if (name === "items") return Promise.resolve(sb.from("items").select("*")).then((r) => { const d = check(r) || []; return () => { itemRows = d; }; });
    if (name === "settings") return Promise.resolve(sb.from("settings").select("*").eq("id", 1).maybeSingle()).then((r) => { const d = check(r); return () => { S = mergeSettings(rowToSettings(d)); }; });
    if (name === "comments") return Promise.resolve(sb.from("comments").select("*").order("created_at")).then((r) => { const d = soft(r); return () => { comments = d; }; });
    if (name === "review_links") return Promise.resolve(sb.from("review_links").select("*").order("added_at")).then((r) => { const d = soft(r); return () => { reviewLinks = d; }; });
    if (name === "events") {
      const since = new Date(Date.now() - 21 * 86400000).toISOString();
      return Promise.all([
        Promise.resolve(sb.from("events").select("*").gte("created_at", since).order("created_at", { ascending: false }).limit(400)),
        Promise.resolve(sb.from("event_seen").select("event_id")),
      ]).then(([a, b]) => { const d = soft(a), sn = soft(b); return () => { events = d; seen = {}; sn.forEach((x: any) => { seen[x.event_id] = true; }); }; });
    }
    if (!seesMoney()) return Promise.resolve(() => { if (name === "spend") spendRows = []; if (name === "locks") lockRows = []; });
    if (name === "undo") {
      if (!isCrew()) return Promise.resolve(() => { undoInfo = null; });
      return Promise.resolve(sb.rpc("undo_peek")).then((r) => { const d = soft(r); return () => { undoInfo = d[0] || null; }; });
    }
    if (name === "spend") return Promise.resolve(sb.from("spend").select("*")).then((r) => { const d = check(r) || []; return () => { spendRows = d; }; });
    return Promise.resolve(sb.from("locks").select("*")).then((r) => { const d = check(r) || []; return () => { lockRows = d; }; });
  }
  function loadAll() {
    const seq = ++loadSeq;
    return Promise.all(["settings", "items", "spend", "locks", "comments", "events", "review_links", "undo"].map(fetchTable)).then((setters) => {
      if (disposed || seq !== loadSeq) return;
      setters.forEach((f) => f());
      loaded = true; rebuild(); setStatus(); renderAll();
    }).catch((e) => { if (!disposed && seq === loadSeq) setStatus("Could not load the tracker. " + friendly(e)); });
  }
  function reloadOne(t: string) {
    const seq = loadSeq;
    fetchTable(t).then((set) => { if (disposed || seq !== loadSeq) return; set(); rebuild(); renderAll(); }).catch(() => {});
  }
  function scheduleReload(t: string) { clearTimeout(reloadTimers[t]); reloadTimers[t] = setTimeout(() => reloadOne(t), 250); }
  function subscribe() {
    if (!sb) return;
    if (channel) { sb.removeChannel(channel); channel = null; }
    clearInterval(pollTimer); pollTimer = null;
    if (!role) { pollTimer = setInterval(loadAll, 60000); return; } // the public can't use realtime on private tables
    channel = sb.channel("tracker-" + Math.random().toString(36).slice(2));
    ["items", "spend", "locks", "settings", "comments", "events", "review_links"].forEach((t) => {
      if ((t === "spend" || t === "locks") && !seesMoney()) return;
      channel.on("postgres_changes", { event: "*", schema: "public", table: t }, () => scheduleReload(t));
    });
    channel.subscribe((status: string) => { if (status === "SUBSCRIBED") loadAll(); });
  }

  // ---------------------------------------------------------------------------
  // Saving
  // ---------------------------------------------------------------------------
  function save(id: string, obj: Record<string, unknown>, shift?: Plan, why?: string): Promise<void> {
    if (!sb || !isCrew()) { toast("You can only view this tracker."); return Promise.resolve(); }
    const row = itemToRow(obj);
    const r = itemRows.find((x) => x.id === id); if (r) Object.assign(r, row);
    rebuild(); renderAll();
    return Promise.resolve(sb.from("items").update(row).eq("id", id).select("id")).then((res): any => {
      if (res.error || !res.data || !res.data.length) { toast(res.error ? friendly(res.error) : "That change wasn't saved. Your role can't change it."); reloadOne("items"); return; }
      if ("postDate" in obj && obj.postDate) return reflow(id, String(obj.postDate), shift, why);
      if ("dateLocked" in obj) return reflow(id);
    });
  }
  // Untick "Keep this date" on posts that make room for a move. No reflow here:
  // the move that follows runs it once for everything.
  function unlockQuiet(ids: string[]): Promise<boolean> {
    if (!sb || !ids.length) return Promise.resolve(true);
    return Promise.resolve(sb.from("items").update(itemToRow({ dateLocked: false })).in("id", ids).select("id")).then((res: any) => {
      if (res.error || !res.data || res.data.length !== ids.length) {
        toast(res.error ? friendly(res.error) : "Couldn't untick “Keep this date” on the post in the way, so nothing moved.");
        reloadOne("items"); return false;
      }
      return true;
    });
  }
  // Keep one free day between posts: later posts move along (done in the database).
  // With a shift, the posts after it move by the same number of days first.
  function reflow(pinId: string, chosen?: string, shift?: Plan, why?: string): Promise<void> {
    if (!sb) return Promise.resolve();
    const moveCall = () => shift && shift.days
      ? Promise.resolve(sb.rpc("move_post", { p_pin: pinId, p_from: shift.from, p_days: shift.days, p_all: shift.all, p_dues: shift.dues })).then((res: any) => {
          // Before migration 009: fall back to 008 / the plain reflow.
          if (res.error && res.error.code === "PGRST202") return shift.all
            ? sb.rpc("shift_schedule", { p_pin: pinId, p_from: shift.from, p_days: shift.days, p_dues: shift.dues })
            : sb.rpc("reflow_schedule", { p_pin: pinId });
          return res;
        })
      : Promise.resolve(sb.rpc("reflow_schedule", { p_pin: pinId }));
    return moveCall().then((res: any) => {
      if (res.error) { toast(friendly(res.error)); return; }
      const others = num(res.data);
      return fetchTable("items").then((set) => {
        if (disposed) return;
        set(); rebuild(); renderAll();
        const v = videos.find((x) => x.id === pinId);
        const msgs: string[] = [];
        if (v && chosen && v.postDate && v.postDate !== chosen) msgs.push(nameOf(v) + " landed on " + fmtShort(v.postDate) + ", not " + fmtShort(chosen) + ". " + (why || "The posting rules don't allow " + fmtShort(chosen) + "."));
        if (shift && shift.days && shift.all) msgs.push("The posts after it moved " + Math.abs(shift.days) + (Math.abs(shift.days) === 1 ? " day " : " days ") + (shift.days > 0 ? "later" : "earlier") + ", keeping a free day between posts.");
        else if (others > 0) msgs.push(others + (others === 1 ? " other item moved" : " other items moved") + " to keep posts a day apart and assets ready in time.");
        if (msgs.length) toast(msgs.join(" "));
      });
    });
  }
  function saveSettings(mut: (s: Settings) => void) {
    if (!sb || !isAdmin()) { toast("Only a super admin can change that."); renderAll(true); return; }
    const n = clone(S); mut(n); S = n;
    Promise.resolve(sb.from("settings").update(settingsToRow(n)).eq("id", 1).select("id")).then((res) => {
      if (res.error || !res.data || !res.data.length) { toast(friendly(res.error)); reloadOne("settings"); }
    });
    renderAll(true);
  }
  function setLinkLive(on: boolean) {
    if (!sb || !isAdmin()) { toast("Only a super admin can do that."); return; }
    S.linkLive = on; OWN.linkLive = on; renderAll(true);
    Promise.resolve(sb.from("settings").update({ link_live: on }).eq("id", 1).select("id")).then((res) => {
      if (res.error || !res.data || !res.data.length) { toast(friendly(res.error)); reloadOne("settings"); }
    });
  }
  function lockBoost(v: Item) {
    if (!sb || !isAdmin()) return;
    const pl = planFor(v);
    Promise.resolve(sb.from("locks").insert({ item_id: v.id, plan: Math.round(pl.perVideo) })).then((res) => {
      if (res.error) toast(friendly(res.error)); reloadOne("locks");
    });
  }
  function unlockBoost(v: Item) {
    if (!sb || !isAdmin()) return;
    delete unlocking[v.id];
    Promise.resolve(sb.from("locks").delete().eq("item_id", v.id).select("item_id")).then((res) => {
      if (res.error || !res.data || !res.data.length) toast(friendly(res.error)); reloadOne("locks");
    });
  }
  function submitSpend(v: Item, ig: number, tt: number, note: string) {
    if (!sb) return;
    if (!isFinite(ig) || !isFinite(tt) || ig < 0 || tt < 0) { toast("Enter the amounts spent as numbers of 0 or more."); return; }
    Promise.resolve(sb.from("spend").upsert({ item_id: v.id, spent_ig: ig, spent_tt: tt, spend_note: note, submitted_at: new Date().toISOString() }).select("item_id")).then((res) => {
      if (res.error || !res.data || !res.data.length) { toast(friendly(res.error)); reloadOne("spend"); return; }
      toast("Spend submitted for " + nameOf(v) + ". A super admin can now lock it."); reloadOne("spend");
    });
  }
  // ---- People, links, reviews and alerts
  const myEmail = () => String(user?.email || "").toLowerCase();
  function personName(email: string) {
    const local = String(email || "").split("@")[0];
    if (!local) return "Someone";
    return local.split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  }
  function safeUrl(u: string) { return /^https?:\/\//i.test(String(u || "")) ? String(u) : ""; }
  function linkEl(url: string, text: string) { return el("a", { href: safeUrl(url) || "#", target: "_blank", rel: "noopener noreferrer", class: "extlink", text }); }
  function driveEmbed(url: string) {
    if (!/^https:\/\/(drive|docs)\.google\.com\//i.test(url)) return "";
    const m = /\/file\/d\/([A-Za-z0-9_-]+)/.exec(url) || /[?&]id=([A-Za-z0-9_-]+)/.exec(url);
    return m ? "https://drive.google.com/file/d/" + m[1] + "/preview" : "";
  }
  const commentsOf = (id: string) => comments.filter((c) => c.item_id === id);
  const openComments = (id: string) => commentsOf(id).filter((c) => !c.addressed_at);
  function addComment(v: Item, body: string, at: string) {
    if (!sb || !role) return;
    if (!body.trim()) { toast("Write a comment first."); return; }
    Promise.resolve(sb.from("comments").insert({ item_id: v.id, body: body.trim(), video_time: at.trim() }).select("id")).then((res) => {
      if (res.error) { toast(friendly(res.error)); return; }
      delete commentDraft[v.id]; toast("Comment added. Everyone on the team can see it."); reloadOne("comments");
    });
  }
  function setAddressed(c: any, on: boolean) {
    if (!sb || !(isEditor() || isAdmin())) return;
    c.addressed_at = on ? new Date().toISOString() : null; c.addressed_by = on ? myEmail() : ""; renderReviews(); renderTodo();
    Promise.resolve(sb.from("comments").update({ addressed_at: on ? new Date().toISOString() : null }).eq("id", c.id).select("id")).then((res) => {
      if (res.error || !res.data || !res.data.length) toast(friendly(res.error)); reloadOne("comments");
    });
  }
  // Alerts: what changed since you last looked, for your role only.
  const ALERT_KINDS: Record<Role, string[]> = {
    superadmin: ["review_ready", "release_ready", "comment_added", "spend_submitted"],
    poster: ["release_ready", "approved"],
    editor: ["item_added", "due_changed", "comment_added"],
    sbm: ["review_ready"],
  };
  function alerts(): any[] {
    if (!role) return [];
    const kinds = ALERT_KINDS[role], me = myEmail();
    return events.filter((e) => kinds.indexOf(e.kind) >= 0 && !seen[e.id] && String(e.actor_email || "").toLowerCase() !== me && videos.some((v) => v.id === e.item_id));
  }
  function alertText(e: any, v: Item) {
    const d = e.data || {};
    switch (e.kind) {
      case "item_added": return "New " + (typeOf(v) === "asset" ? "asset" : typeOf(v)) + " added" + (d.edit_due ? ". Edit due " + fmt(d.edit_due) : "") + ".";
      case "due_changed": return d.new ? "Edit due date moved" + (d.old ? " from " + fmtShort(d.old) : "") + " to " + fmt(d.new) + "." : "Edit due date removed.";
      case "review_ready": return "Video ready for review. Watch it and leave your comments.";
      case "release_ready": return "Release-ready video is in" + (d.post_date ? ". Posts " + fmt(d.post_date) : "") + ".";
      case "approved": return "Approved. Ready to schedule.";
      case "spend_submitted": return "Spend submitted: " + kes(num(d.total)) + ". Check it and lock it.";
      case "comment_added": return personName(d.author) + " commented: “" + String(d.excerpt || "") + "”";
    }
    return e.kind;
  }
  function markSeen(ids: number[]) {
    if (!sb || !ids.length) return;
    ids.forEach((id) => { seen[id] = true; }); renderAlerts();
    Promise.resolve(sb.from("event_seen").upsert(ids.map((id) => ({ event_id: id })), { onConflict: "user_id,event_id", ignoreDuplicates: true })).then((res) => {
      if (res.error) console.warn("Couldn't save seen alerts:", res.error.message);
    });
  }
  function openReview(v: Item) {
    openReviews[v.id] = true; renderReviews();
    const b = document.getElementById("rv-" + v.id); if (b) b.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function openAlert(e: any) {
    const v = videos.find((x) => x.id === e.item_id); markSeen([e.id]); if (!v) return;
    if (e.kind === "review_ready" || e.kind === "comment_added" || !isCrew()) openReview(v); else jump(v);
  }
  // Posts keep a free day between them. An intro posts the day before its series' first reel.
  function clashWith(series: string, type: string, day: string, exceptId?: string): Item[] {
    if (!day) return [];
    return videos.filter((x) => typeOf(x) !== "asset" && x.postDate && x.id !== exceptId && Math.abs(dayDiff(x.postDate, day)) < 2
      && !(x.series === series && (typeOf(x) === "intro" || type === "intro")));
  }
  function freeDayFrom(series: string, type: string, day: string, exceptId?: string) {
    let d = pd(day);
    for (let i = 0; i < 120; i++) { const k = ymd(d); if (!isNoPost(k) && !clashWith(series, type, k, exceptId).length) return k; d = addDays(d, 1); }
    return ymd(d);
  }
  function nearText(near: Item[]) { return near.map((x) => nameOf(x) + " (" + fmtShort(x.postDate) + ")").join(" and "); }

  // ---- Add a reel, intro or asset: a pop-up form, then a confirm step.
  function nextFreeDay(after: string) {
    const taken = videos.filter((x) => typeOf(x) !== "asset" && x.postDate).map((x) => x.postDate);
    let d = addDays(pd(after), 2);
    for (let i = 0; i < 120; i++) {
      const k = ymd(d), near = taken.some((t) => Math.abs(dayDiff(t, k)) < 2);
      if (!near && !isNoPost(k)) return k;
      d = addDays(d, 1);
    }
    return ymd(d);
  }
  function suggestDue(sid: string, which: string) {
    const rs = videos.filter((x) => x.series === sid && isReel(x) && x.postDate).sort((a, b) => a.postDate.localeCompare(b.postDate));
    if (!rs.length) return "";
    let d = addDays(pd((which === "last" ? rs[rs.length - 1] : rs[0]).postDate), -2);
    while (isNoPost(ymd(d))) d = addDays(d, -1);
    return ymd(d);
  }
  function closeDialog() { const b = $("dialog"); b.hidden = true; b.textContent = ""; b.onclick = null; }
  const onDialogKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !$("dialog").hidden) closeDialog(); };
  function openAdd(sid: string, type: "reel" | "intro" | "asset") {
    const s = seriesOf(sid); if (!s || !isAdmin()) return;
    const rs = videos.filter((x) => x.series === sid && isReel(x) && x.postDate).sort((a, b) => a.postDate.localeCompare(b.postDate));
    const f: Record<string, any> = {
      title: "", postDate: type === "reel" ? nextFreeDay(rs.length ? rs[rs.length - 1].postDate : ymd(addDays(today(), -2))) : type === "intro" ? (rs[0]?.postDate ? ymd(addDays(pd(rs[0].postDate), -1)) : "") : "",
      boostDays: s.days, collab: s.collab, editDue: "", neededFor: "first", notes: "", tentative: false,
    };
    if (type === "asset") f.editDue = suggestDue(sid, "first");
    const kind = type === "reel" ? "reel" : type === "intro" ? "intro" : "asset";
    const box = $("dialog");
    box.hidden = false;
    box.onclick = (e: MouseEvent) => { if (e.target === box) closeDialog(); };
    const field = (label: string, input: any, hint?: string) => el("label", { class: "fld" }, [label, input, hint ? el("span", { class: "hint t-muted", text: hint }) : null]);
    const inp = (key: string, type2: string, attrs: Record<string, string> = {}) => {
      const i = el("input", { type: type2, ...attrs }); i.value = f[key] == null ? "" : String(f[key]);
      i.addEventListener("input", () => { f[key] = type2 === "number" ? +i.value : i.value; });
      return i;
    };
    const drawForm = (err?: string, near?: Item[]) => {
      box.textContent = "";
      const w = el("div", { class: "pad authbox panel dlg", role: "dialog", "aria-modal": "true", "aria-labelledby": "dlg-h" });
      const x = el("button", { class: "closex", type: "button", "aria-label": "Close", text: "×" }); x.addEventListener("click", closeDialog); w.appendChild(x);
      w.appendChild(el("h2", { class: "sec-h", id: "dlg-h", text: "Add " + (type === "asset" ? "an asset" : "a " + kind) + " to " + s.name }));
      w.appendChild(el("p", { class: "sub", text: type === "asset" ? "Assets are internal pieces (credits, intros, outros) that go inside the reels. They're never posted on their own." : type === "intro" ? "The intro posts the day before the series' first reel, with no collab and no boost. Reel 1 follows the next day." : "Fill in the details, then press Done. You'll get one more check before it's added." }));
      const form = el("form", { class: "dlgform" });
      if (type === "asset") {
        const t1 = inp("title", "text", { required: "required", placeholder: "e.g. Bank visit end credit" });
        form.appendChild(field("Asset name *", t1));
        const nf = el("select"); [["first", "The first reel of " + s.short], ["last", "The last reel of " + s.short], ["", "Not linked to a reel"]].forEach((o) => nf.appendChild(el("option", { value: o[0], text: o[1] })));
        nf.value = f.neededFor;
        const due = inp("editDue", "date", { required: "required" });
        nf.addEventListener("change", () => { f.neededFor = nf.value; if (nf.value) { f.editDue = suggestDue(sid, nf.value); due.value = f.editDue; } });
        form.appendChild(field("Needed before", nf, "Its due date stays ahead of this reel if the schedule moves."));
        form.appendChild(field("Edit due *", due, "Suggested: 2 days before that reel posts."));
      } else if (type === "reel") {
        const pdIn = inp("postDate", "date", { required: "required" });
        pdIn.addEventListener("input", () => { f.closeOk = false; });
        form.appendChild(field("Post date *", pdIn, "Suggested: the next free day after " + s.short + "'s last reel. Later posts move along if needed."));
        form.appendChild(field("Boost days *", inp("boostDays", "number", { min: "0", max: "60", required: "required" }), "Boosted on " + s.boostOn + ". The boost starts the day after posting."));
        form.appendChild(field("Collab", inp("collab", "text", { placeholder: "Leave empty if to confirm" })));
        form.appendChild(field("Edit due", inp("editDue", "date"), "Optional. Leave empty to use the series date."));
      } else {
        form.appendChild(el("div", { class: "fld" }, ["Post date", el("span", { class: "val", text: f.postDate ? fmt(f.postDate) + " (with " + s.short + "'s first reel)" : "Set when the first reel is added" })]));
        form.appendChild(field("Edit due", inp("editDue", "date"), "Optional."));
      }
      const tc = el("input", { type: "checkbox" }); tc.checked = !!f.tentative; tc.addEventListener("change", () => { f.tentative = tc.checked; });
      if (type === "asset" || f.editDue !== undefined) form.appendChild(el("label", { class: "keep" }, [tc, "The edit-due date is tentative"]));
      form.appendChild(field("Notes", inp("notes", "text", { placeholder: "Optional" })));
      form.appendChild(el("div", { class: "authmsg err", role: "alert", text: err || "" }));
      if (near && near.length) {
        const alt = freeDayFrom(sid, type, f.postDate);
        const use = el("button", { class: "btn prim", type: "button", text: "Use " + fmt(alt) + " instead" });
        use.addEventListener("click", () => { f.postDate = alt; f.closeOk = false; drawForm(); });
        const any = el("button", { class: "btn danger", type: "button", text: "Post on " + fmtShort(f.postDate) + " anyway" });
        any.addEventListener("click", () => { f.closeOk = true; drawConfirm(); });
        form.appendChild(el("div", { class: "prompt dayapart", role: "alert" }, [
          el("b", { text: fmt(f.postDate) + " is right next to " + nearText(near) + "." }),
          el("span", { text: "Posts normally keep a free day between them. Pick the next free day, or break the rule for this reel only." }),
          el("div", { class: "row" }, [use, any]),
        ]));
      }
      const done = el("button", { class: "btn prim", type: "submit", text: "Done" });
      const cancel = el("button", { class: "btn", type: "button", text: "Cancel" }); cancel.addEventListener("click", closeDialog);
      form.appendChild(el("div", { class: "row" }, [done, cancel]));
      form.addEventListener("submit", (e: Event) => {
        e.preventDefault();
        if (type === "asset" && !String(f.title).trim()) return drawForm("Give the asset a name.");
        if (type === "asset" && !f.editDue) return drawForm("Set when the asset is due.");
        if (type === "reel" && !f.postDate) return drawForm("Set a post date.");
        if (type === "reel" && isNoPost(f.postDate)) return drawForm("Nobody posts on " + fmt(f.postDate) + ". Pick another day.");
        if (type === "reel" && (!(+f.boostDays >= 0) || +f.boostDays > 60)) return drawForm("Boost days must be between 0 and 60.");
        if (type === "reel" && !f.closeOk) { const near = clashWith(sid, type, f.postDate); if (near.length) return drawForm("", near); }
        drawConfirm();
      });
      w.appendChild(form); box.appendChild(w);
      (form.querySelector("input,select") as HTMLElement | null)?.focus();
    };
    const drawConfirm = () => {
      box.textContent = "";
      const w = el("div", { class: "pad authbox panel dlg", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "dlg-h" });
      const label = type === "asset" ? "“" + String(f.title).trim() + "”" : type === "intro" ? s.short + " intro" : "a new " + s.short + " reel";
      w.appendChild(el("h2", { class: "sec-h", id: "dlg-h", text: "Add " + label + " to " + s.name + "?" }));
      const lines: string[] = [];
      if (type === "reel") {
        lines.push("Posts " + fmt(f.postDate) + " on " + s.postOn.join(" + "));
        if (+f.boostDays > 0) lines.push("Boost: " + f.boostDays + " days from " + fmt(ymd(addDays(pd(f.postDate), 1))) + " on " + s.boostOn);
        lines.push("Collab: " + (String(f.collab).trim() || "to confirm"));
        const clash = videos.some((x) => typeOf(x) !== "asset" && x.postDate && Math.abs(dayDiff(x.postDate, f.postDate)) < 2 && x.postDate >= f.postDate);
        if (f.closeOk) lines.push("Posts right next to another post on purpose. The free-day rule is broken for this reel only.");
        else if (clash) lines.push("Later posts will move along to keep a free day between posts.");
      }
      if (type === "intro") lines.push(f.postDate ? "Posts " + fmt(f.postDate) + ", the day before " + s.short + "'s first reel" : "Posts the day before the first reel");
      if (type === "asset") lines.push("Due " + fmt(f.editDue) + (f.neededFor ? ", before the " + f.neededFor + " " + s.short + " reel" : ""));
      if (type !== "asset" && f.editDue) lines.push("Edit due " + fmt(f.editDue));
      if (f.tentative) lines.push("The due date is marked tentative");
      lines.push("Starts at Editing, waiting on the editor");
      w.appendChild(el("ul", { class: "confirmlist" }, lines.map((t) => el("li", { text: t }))));
      const yes = el("button", { class: "btn prim", type: "button", text: "Yes, add it" });
      const back = el("button", { class: "btn", type: "button", text: "Back" }); back.addEventListener("click", () => drawForm());
      yes.addEventListener("click", () => { yes.disabled = true; addItem(sid, type, f); closeDialog(); });
      w.appendChild(el("div", { class: "row" }, [yes, back]));
      box.appendChild(w); yes.focus();
    };
    drawForm();
  }
  function addItem(sid: string, type: string, f: Record<string, any> = {}) {
    const s = seriesOf(sid); if (!sb || !s || !isAdmin()) { toast("Only a super admin can add items."); return; }
    const mine = videos.filter((v) => v.series === sid && isReel(v)).sort((a, b) => (a.postDate || "").localeCompare(b.postDate || ""));
    const last = mine.length ? mine[mine.length - 1].postDate : ymd(today());
    const date = type === "asset" ? "" : f.postDate || (type === "intro" ? (mine.length ? ymd(addDays(pd(mine[0].postDate), -1)) : ymd(today())) : ymd(addDays(pd(last), 2)));
    const id = sid + "-" + Date.now().toString(36);
    const d = {
      id, series: sid, type, title: type === "asset" ? String(f.title || "New asset").trim() : "", postDate: date, editDue: f.editDue || "", dateTBC: !!f.tentative, neededFor: type === "asset" ? (f.neededFor ?? "first") : "",
      postedOn: type === "reel" ? s.postOn : type === "intro" ? ["Ajuma's page"] : [], boostedOn: type === "reel" ? s.boostOn : "",
      collab: type === "reel" ? (f.collab !== undefined ? String(f.collab).trim() : s.collab) : "", stage: "Editing", waiting: "Editor", approvals: {},
      boostStart: "", boostDays: type === "reel" ? (f.boostDays !== undefined ? +f.boostDays : s.days) : 0, notes: String(f.notes || ""),
      closeOk: type === "reel" && !!f.closeOk,
    };
    Promise.resolve(sb.from("items").insert(itemToRow(d))).then((res) => {
      if (res.error) { toast(friendly(res.error)); reloadOne("items"); return; }
      openCards[id] = true;
      toast((type === "asset" ? String(f.title || "Asset") : type === "intro" ? s.short + " intro" : "New " + s.short + " reel") + " added.");
      reflow(id, date || undefined);
    });
  }
  function removeItem(id: string) {
    if (!sb) return;
    delete confirming[id];
    Promise.resolve(sb.from("items").delete().eq("id", id).select("id")).then((res) => {
      if (res.error || !res.data || !res.data.length) toast(friendly(res.error)); reloadOne("items");
    });
  }

  // ---------------------------------------------------------------------------
  // Summary and lists
  // ---------------------------------------------------------------------------
  function totals() {
    let spentIG = 0, spentTT = 0, committed = 0;
    videos.forEach((v) => {
      if (!isReel(v)) return;
      const p = planFor(v), a = actualOf(v);
      spentIG += num(v.spentIG); spentTT += num(v.spentTT);
      committed += isLocked(v) ? a : Math.max(a, p.perVideo);
    });
    const spent = spentIG + spentTT;
    return { spentIG, spentTT, spent, committed, left: S.pool - spent, planDiff: committed - S.pool };
  }
  function renderTiles() {
    const t = $("tiles"); t.textContent = "";
    const reels = videos.filter(isReel).length;
    const posted = videos.filter((v) => v.stage === "Posted" || v.stage === "Boosted").length;
    const waitingAp = videos.filter((v) => isReel(v) && !isApproved(v) && rank(v.stage) === 1 && missing(v).length).length;
    const overdue = videos.filter((v) => { const d = effDue(v); return d && !isApproved(v) && d < ymd(today()); }).length;
    const tiles: [string, string, string][] = [[String(reels), "reels to boost", ""], [String(posted), "posted", ""], [String(waitingAp), "waiting on SBM or a client", ""]];
    if (isCrew()) tiles.push([String(overdue), "edits overdue", overdue ? "hot" : ""]);
    if (isAdmin() || isPoster()) { const n = videos.filter((v) => boostState(v) === "awaiting").length; tiles.push([String(n), "waiting for spend", n && isPoster() ? "hot" : ""]); }
    if (isAdmin()) { const n = videos.filter((v) => boostState(v) === "submitted").length; tiles.push([String(n), "ready to lock", n ? "hot" : ""]); }
    if (seesMoney()) { const t0 = totals(); tiles.push([kes(t0.spent), "spent on ads so far", ""]); tiles.push([kes(t0.left), "left to spend of " + kes(S.pool), ""]); }
    tiles.forEach((x) => t.appendChild(el("div", { class: "tile" + (x[2] ? " " + x[2] : "") }, [el("b", { text: x[0] }), el("span", { text: x[1] })])));
  }
  function jump(v: Item) {
    if (!openCards[v.id]) { openCards[v.id] = true; renderAll(true); }
    const r = document.getElementById("row-" + v.id);
    if (r) { r.scrollIntoView({ behavior: "smooth", block: "start" }); const f = r.querySelector(".ibody select:not(:disabled),.ibody input:not(:disabled)") as HTMLElement | null; if (f) f.focus({ preventScroll: true }); }
  }
  // ---- "Needs you": what this person should do next, soonest first.
  type Todo = { v: Item; date: string; why: string; hot?: boolean; lock?: boolean; review?: boolean };
  function todos(): Todo[] {
    const tk = ymd(today()), soon = ymd(addDays(today(), 2)), out: Todo[] = [];
    videos.forEach((v) => {
      const st = boostState(v), due = effDue(v), r = rank(v.stage), m = missing(v), t = typeOf(v);
      const overdue = !!due && !isApproved(v) && due < tk;
      if (isAdmin()) {
        if (st === "submitted") out.push({ v, date: boostEnd(v), why: "Spend submitted (" + kes(actualOf(v)) + "). Check it and lock it.", lock: true, hot: true });
        if (r === 1 && m.length && m.indexOf("Village") < 0) out.push({ v, date: v.postDate || due, why: "In review. Tick " + m.join(" and ") + " when they approve." });
        if (r === 1 && m.indexOf("Village") >= 0) out.push({ v, date: due || v.postDate, why: "Ready for your internal approval." });
        if (t !== "asset" && v.postDate && v.postDate >= tk && v.postDate <= soon && !isApproved(v)) out.push({ v, date: v.postDate, why: "Posts " + fmt(v.postDate) + " but isn't approved yet.", hot: true });
        if (overdue) out.push({ v, date: due, why: "Edit is overdue (was due " + fmtShort(due) + ").", hot: true });
        if (st === "awaiting" && dayDiff(tk, boostEnd(v)) > 2) out.push({ v, date: boostEnd(v), why: "Boost ended " + fmtShort(boostEnd(v)) + ". The poster hasn't entered spend yet." });
      }
      if (isPoster()) {
        if (st === "awaiting") out.push({ v, date: boostEnd(v), why: "Boost ended " + fmtShort(boostEnd(v)) + ". Enter what was spent, then press Done.", hot: true });
        if (t !== "asset" && v.postDate && v.postDate >= tk && v.postDate <= soon && r >= 3 && r < 5) out.push({ v, date: v.postDate, why: (v.postDate === tk ? "Posts today" : "Posts " + fmt(v.postDate)) + " on " + postOnText(v) + "." + (r === 3 ? " Approved: schedule it." : ""), hot: v.postDate === tk });
        if (st === "planned" && effStart(v) <= soon) out.push({ v, date: effStart(v), why: "Boost starts " + fmt(effStart(v)) + " on " + boostOnText(v) + " for " + v.boostDays + " days." });
      }
      if ((isEditor() || isAdmin()) && openComments(v.id).length) {
        const oc = openComments(v.id).length;
        out.push({ v, date: v.postDate || due, why: oc + (oc === 1 ? " review comment" : " review comments") + " to deal with. Mark each one addressed when it's done.", hot: isEditor(), review: true });
      }
      if (isEditor()) {
        if (v.stage === "Changes needed") out.push({ v, date: due || v.postDate, why: "Changes requested. " + (v.notes ? "Note: " + v.notes : "Check the notes."), hot: true });
        else if (due && !isApproved(v) && r === 0 && due <= ymd(addDays(today(), 3))) out.push({ v, date: due, why: overdue ? "Overdue (was due " + fmtShort(due) + ")." : "Edit due " + fmt(due) + ".", hot: overdue || due === tk });
      }
    });
    return out.sort((a, b) => (a.date || "9").localeCompare(b.date || "9") || (b.hot ? 1 : 0) - (a.hot ? 1 : 0));
  }
  function renderTodo() {
    const box = $("todolist"); box.textContent = "";
    $("todo-sub").textContent = isAdmin() ? "Approvals to tick, spend to lock, and anything late. Open one to deal with it." : isPoster() ? "Posts and boosts coming up, and spend to enter. Open one to deal with it." : "Edits due soon and changes requested. Open one to deal with it.";
    const list = todos();
    if (!list.length) { box.appendChild(el("div", { class: "empty", text: "Nothing needs you right now. ✓" })); return; }
    list.forEach((x) => {
      const v = x.v;
      const t = el("span", { class: "t" }, [sdot(v.series), el("span", { text: nameOf(v) })]);
      if (typeOf(v) === "asset") t.appendChild(el("span", { class: "tag tent", text: "Asset" }));
      const acts = el("span", { class: "todoacts" });
      if (x.lock && isAdmin()) { const lk = el("button", { class: "btn prim", type: "button", text: "Lock" }); lk.addEventListener("click", () => lockBoost(v)); acts.appendChild(lk); }
      const op = el("button", { class: "btn", type: "button", text: x.review ? "Review" : "Open" }); op.addEventListener("click", () => (x.review ? openReview(v) : jump(v))); acts.appendChild(op);
      box.appendChild(el("div", { class: "nrow todo" + (x.hot ? " hot" : "") }, [el("span", { class: "d", text: x.date ? fmtShort(x.date) : "–" }), t, acts, el("span", { class: "w", text: x.why })]));
    });
  }
  // "Open" on a list row: takes you to that item's card (or, for SBM, its review if it has one).
  function goBtn(v: Item) {
    if (!isCrew() && !(v.reviewLink || commentsOf(v.id).length)) return null;
    const b = el("button", { class: "btn small", type: "button", text: isCrew() ? "Open" : "Review", "aria-label": (isCrew() ? "Open " : "Review ") + nameOf(v) });
    b.addEventListener("click", () => (isCrew() ? jump(v) : openReview(v)));
    return b;
  }
  function renderDue() {
    const box = $("duelist"); box.textContent = "";
    const list = videos.filter((v) => effDue(v) && !isApproved(v)).sort((a, b) => effDue(a).localeCompare(effDue(b)) || byDate(a, b)).slice(0, 8);
    if (!list.length) { box.appendChild(el("div", { class: "empty", text: "No edits waiting. Everything with a deadline is approved." })); return; }
    list.forEach((v) => {
      const ds = dueStatus(v)!, m = missing(v);
      const t = el("span", { class: "t" }, [sdot(v.series), el("span", { text: nameOf(v) }), pill(v.stage || "Editing")]);
      if (typeOf(v) === "asset") t.appendChild(el("span", { class: "tag tent", text: "Asset" }));
      if (v.dateTBC) t.appendChild(el("span", { class: "tag tent", text: "Tentative" }));
      const w = rank(v.stage) === 1 && m.length ? "Waiting on " + m.join(" and ") : (v.waiting && v.waiting !== "Nobody" ? "Waiting on " + v.waiting : "Nobody blocking");
      box.appendChild(el("div", { class: "nrow" }, [el("span", { class: "d", text: fmtShort(effDue(v)) }), t, el("span", { class: "todoacts" }, [el("span", { class: ds.c, text: ds.t }), goBtn(v)]), el("span", { class: "w", text: w })]));
    });
  }
  function renderNext() {
    const box = $("nextlist"); box.textContent = "";
    const tk = ymd(today());
    const list = videos.filter((v) => typeOf(v) !== "asset" && v.postDate && v.stage !== "Posted" && v.stage !== "Boosted").sort((a, b) => a.postDate.localeCompare(b.postDate));
    let up = list.filter((v) => v.postDate >= tk).slice(0, 8);
    if (!up.length) up = list.slice(0, 8);
    if (!up.length) { box.appendChild(el("div", { class: "empty", text: "Nothing waiting to post." })); return; }
    up.forEach((v) => {
      const m = missing(v);
      const w = !isApproved(v) && m.length ? "Needs " + m.join(" and ") + " to approve" : (v.waiting && v.waiting !== "Nobody" ? "Waiting on " + v.waiting : "Nobody blocking");
      const t = el("span", { class: "t" }, [sdot(v.series), el("span", { text: nameOf(v) })]);
      box.appendChild(el("div", { class: "nrow" }, [el("span", { class: "d", text: fmtShort(v.postDate) }), t, el("span", { class: "todoacts" }, [pill(v.stage || "Editing"), goBtn(v)]), el("span", { class: "w", text: w })]));
    });
  }

  // ---------------------------------------------------------------------------
  // Calendar (with boost bars)
  // ---------------------------------------------------------------------------
  type Bar = { v: Item; s: string; e: string; lane: number };
  function boostBars(): Bar[] {
    if (cache.bars) return cache.bars;
    const nums = numbering();
    const bs: Bar[] = videos.filter(isBoosted).map((v) => ({ v, s: effStart(v), e: boostEnd(v), lane: 0 }))
      .sort((a, b) => a.s.localeCompare(b.s) || (ORDER[a.v.series] - ORDER[b.v.series]) || ((nums[a.v.id] || 0) - (nums[b.v.id] || 0)));
    const ends: string[] = [];
    bs.forEach((b) => { let l = 0; while (ends[l] !== undefined && ends[l] >= b.s) l++; ends[l] = b.e; b.lane = l; });
    return (cache.bars = bs);
  }
  function barState(b: Bar) { const tk = ymd(today()); return tk < b.s ? "planned" : tk <= b.e ? "running" : "ended"; }
  function calSubText() {
    const bars = "Boosts run as bars from start to end: outlined while planned, solid while running, faded once ended.";
    if (!role) return "Each reel and intro sits on the day it posts, with a dot for its series. Intros have a dashed outline. " + bars + " Striped days have no posts.";
    let t = "Each reel and intro sits on the day it posts, coloured by its stage, with a dot for its series. Intros have a dashed outline." + (isCrew() ? " Click one to jump to it." : "") + " " + bars;
    if (isCrew()) t += " Posts keep one free day between them: moving or adding one pushes the later ones along, around any post marked Keep this date, and each intro posts the day before its series' first reel.";
    if (isCrew()) t += " At the bottom of a day, ✎ counts edits due that day (red once overdue), and the boost line shows how many boosts are running (orange above the limit).";
    return t + " Striped days have no posts (" + noPostText() + ").";
  }
  function renderCalendar() {
    $("cal-sub").textContent = calSubText();
    const root = $("cals"); root.textContent = "";
    const byD: Record<string, Item[]> = {}, dueD: Record<string, number> = {};
    videos.forEach((v) => {
      if (v.postDate && typeOf(v) !== "asset") (byD[v.postDate] = byD[v.postDate] || []).push(v);
      const d = effDue(v); if (d && !isApproved(v)) dueD[d] = (dueD[d] || 0) + 1;
    });
    const todayKey = ymd(today()), bars = boostBars(), nums = numbering();
    MONTHS.forEach((m) => {
      const y = +m.k.slice(0, 4), mo = +m.k.slice(5, 7) - 1;
      const offset = (new Date(y, mo, 1).getDay() + 6) % 7, days = new Date(y, mo + 1, 0).getDate();
      const box = el("div", { class: "cal" }); box.appendChild(el("h3", { text: m.n }));
      const sc = el("div", { class: "cscroll" }), grid = el("div", { class: "cgrid" });
      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach((h) => grid.appendChild(el("div", { class: "ch", text: h })));
      for (let i = 0; i < offset; i++) grid.appendChild(el("div", { class: "cd blank" }));
      for (let d = 1; d <= days; d++) {
        const date = new Date(y, mo, d), key = ymd(date), dow = date.getDay();
        const row = Math.floor((offset + d - 1) / 7);
        const rsk = ymd(new Date(y, mo, Math.max(1, row * 7 - offset + 1)));
        const rek = ymd(new Date(y, mo, Math.min(days, row * 7 - offset + 7)));
        const weekBars = bars.filter((b) => b.s <= rek && b.e >= rsk);
        const L = weekBars.reduce((mx, b) => Math.max(mx, b.lane + 1), 0);
        const np = isNoPost(key), pz = inPause(key) || np;
        const cell = el("div", { class: "cd" + (key === todayKey ? " today" : "") + ((dow === 0 || dow === 6) ? " wk" : "") + (pz ? " pause" : "") });
        const cn = el("span", { class: "cn", text: String(d) }); if (pz) cn.appendChild(el("i", { text: np ? "no posts" : "pause" }));
        cell.appendChild(cn);
        if (L) {
          const lanes = el("div", { class: "lanes" });
          for (let l = 0; l < L; l++) {
            const b = weekBars.find((x) => x.lane === l && x.s <= key && x.e >= key);
            if (!b) { lanes.appendChild(el("div", { class: "bspace" })); continue; }
            const first = key === b.s, last = key === b.e;
            const label = nameOf(b.v) + " boost · " + boostOnText(b.v);
            const seg = el("div", { class: "bseg " + barState(b) + (first ? " first" : "") + (last ? " last" : ""), title: label + " · " + fmtShort(b.s) + " to " + fmtShort(b.e) });
            seg.style.setProperty("--s", "var(--se-" + b.v.series + ")");
            if (first || key === rsk) {
              const span = dayDiff(b.e < rek ? b.e : rek, key) + 1;
              const lb = el("span", { class: "lbl", text: label }); lb.style.setProperty("--span", String(span));
              seg.appendChild(lb);
            }
            if (last) seg.appendChild(el("span", { class: "end", text: "ends" }));
            lanes.appendChild(seg);
          }
          cell.appendChild(lanes);
        }
        (byD[key] || []).sort((a, b) => (ORDER[a.series] - ORDER[b.series]) || (TORDER[typeOf(a)] - TORDER[typeOf(b)]) || ((nums[a.id] || 0) - (nums[b.id] || 0))).forEach((v) => {
          const intro = typeOf(v) === "intro" ? " intro" : "";
          if (!role) {
            const c = el("span", { class: "chip pub" + intro, title: nameOf(v) });
            c.style.setProperty("--c", "var(--se-" + v.series + ")");
            c.appendChild(sdot(v.series)); c.appendChild(document.createTextNode(nameOf(v)));
            cell.appendChild(c); return;
          }
          const c = el(isCrew() ? "button" : "span", { class: "chip" + intro + (isCrew() ? "" : " pub"), title: nameOf(v) + " · " + (v.stage || "") });
          if (isCrew()) { c.type = "button"; c.addEventListener("click", () => jump(v)); }
          c.style.setProperty("--c", "var(" + stageVar(v.stage) + ")");
          c.appendChild(sdot(v.series)); c.appendChild(document.createTextNode(nameOf(v)));
          c.appendChild(el("small", { text: v.stage || "" }));
          cell.appendChild(c);
        });
        if (isCrew()) {
          const foot = el("div", { class: "foot" });
          if (dueD[key]) foot.appendChild(el("span", { class: "due" + (key < todayKey ? " hot" : ""), text: "✎ " + dueD[key] + (dueD[key] === 1 ? " edit due" : " edits due") }));
          if ((byD[key] || []).some((x) => x.closeOk)) foot.appendChild(el("span", { class: "closeok", title: "A super admin let this post sit next to another one", text: "⇆ back to back" }));
          const live = liveOn(date, null);
          if (live > 0) foot.appendChild(el("span", { class: "live" + (live > S.maxLive ? " hot" : ""), text: live + (live === 1 ? " boost live" : " boosts live") }));
          if (foot.childNodes.length) cell.appendChild(foot);
        }
        grid.appendChild(cell);
      }
      sc.appendChild(grid); box.appendChild(sc); root.appendChild(box);
    });
    const lg = $("legend"); lg.textContent = "";
    if (role) {
      lg.appendChild(el("b", { text: "Stage:" }));
      STAGES_REEL.forEach((s) => { const i = el("i"); i.style.setProperty("--c", "var(" + stageVar(s) + ")"); lg.appendChild(el("span", null, [i, s === "Ready for review" ? "In review" : s])); });
    }
    lg.appendChild(el("b", { text: "Series:" }));
    SERIES.forEach((s) => { const i = el("i"); i.style.setProperty("--c", "var(--se-" + s.id + ")"); lg.appendChild(el("span", null, [i, s.short])); });
    lg.appendChild(el("b", { text: "Boost:" }));
    [["planned", "Planned"], ["running", "Running"], ["ended", "Ended"]].forEach((x) => lg.appendChild(el("span", null, [el("span", { class: "bl " + x[0] }), x[1]])));
    lg.appendChild(el("span", null, [el("span", { class: "npd" }), "No posts"]));
  }

  // ---------------------------------------------------------------------------
  // Boost pool (money: super admin, poster, SBM)
  // ---------------------------------------------------------------------------
  function stateLabel(st: BoostState) { return ({ none: "No boost", planned: "Planned", running: "Running", awaiting: "Waiting for spend", submitted: "Spend submitted", locked: "Locked" } as Record<BoostState, string>)[st]; }
  function renderBudget() {
    const w = $("bwrap"); w.textContent = "";
    const t = totals(), admin = isAdmin();
    w.appendChild(el("h2", { class: "sec-h", text: "Boost pool", id: "budget-h" }));
    w.appendChild(el("p", { class: "sub", text: "One pool for every reel. Each series takes a share. Money spent on a locked reel is final; what is left of the series' share is split across its open reels, so adding or deleting a reel only moves money that hasn't been spent." }));
    const set = el("div", { class: "bset" });
    const pi = el("input", { type: "number", min: "0", step: "any" }); pi.value = S.pool; pi.style.width = "130px"; pi.disabled = !admin;
    pi.addEventListener("change", () => saveSettings((x) => { x.pool = num(pi.value); }));
    set.appendChild(el("label", { class: "fld" }, ["Total pool (KES)", pi]));
    set.appendChild(el("div", { class: "fld" }, ["Split of each boost day", el("span", { class: "val", text: "Instagram " + (100 - S.ttPct) + "% · TikTok " + S.ttPct + "%" })]));
    set.appendChild(el("div", { class: "fld" }, ["Most boosts live at once", el("span", { class: "val", text: String(S.maxLive) })]));
    w.appendChild(set);
    const bar = el("div", { class: "bar" });
    const p1 = el("div", { class: "pl" }); p1.style.width = Math.min(100, Math.max(0, t.committed / S.pool * 100)) + "%";
    const p2 = el("div", { class: "sp" }); p2.style.width = Math.min(100, Math.max(0, t.spent / S.pool * 100)) + "%";
    bar.appendChild(p1); bar.appendChild(p2); w.appendChild(bar);
    const n = el("div", { class: "bnum" });
    [[kes(t.spent), "spent in total"], [kes(t.spentIG), "spent on Instagram"], [kes(t.spentTT), "spent on TikTok"], [kes(t.left), "left to spend"]].forEach((x) => n.appendChild(el("div", null, [el("b", { text: x[0] }), el("span", { text: x[1] })])));
    const pdf = t.planDiff, pt = Math.abs(pdf) < 1 ? ["On budget", "t-green"] : pdf > 0 ? [kes(pdf) + " over", "t-red"] : [kes(-pdf) + " under", "t-blue"];
    n.appendChild(el("div", null, [el("b", { class: pt[1], text: pt[0] }), el("span", { text: "plan against the pool" })]));
    w.appendChild(n);
    let total = 0; SERIES.forEach((s) => { total += num(S.shares[s.id]); });
    const sc = el("div", { class: "bscroll" }), tb = el("table", { class: "btable" });
    const hr = el("tr"); ["Series", "Share (%)", "Budget", "Spent on locked reels", "Left for open reels", "Open reels", "Per open reel", "Spent so far"].forEach((h) => hr.appendChild(el("th", { text: h })));
    tb.appendChild(el("thead", null, [hr]));
    const body = el("tbody");
    SERIES.forEach((s) => {
      const c = seriesCalc(s.id);
      const inp = el("input", { type: "number", min: "0", step: "any" }); inp.value = num(S.shares[s.id]); inp.disabled = !admin;
      inp.setAttribute("aria-label", "Share of the pool for " + s.name);
      inp.addEventListener("change", () => saveSettings((x) => { x.shares[s.id] = num(inp.value); }));
      const tr = el("tr");
      tr.appendChild(el("td", null, [sdot(s.id), " " + s.name])); tr.appendChild(el("td", null, [inp]));
      tr.appendChild(el("td", { text: kes(c.B) })); tr.appendChild(el("td", { text: kes(c.lockedSpent) }));
      tr.appendChild(el("td", { class: c.rem < 0 ? "t-red" : "", text: kes(c.rem) })); tr.appendChild(el("td", { text: String(c.open) }));
      tr.appendChild(el("td", { text: c.open ? kes(c.per) : "No open reels" })); tr.appendChild(el("td", { text: kes(c.spent) }));
      body.appendChild(tr);
    });
    tb.appendChild(body); sc.appendChild(tb); w.appendChild(sc);
    if (Math.round(total * 100) !== 10000) w.appendChild(el("div", { class: "badnote", text: "The shares add up to " + (Math.round(total * 10) / 10) + "%, not 100%. The plan will not match the pool until they do." }));

    // Spend per reel, one table per series
    const boosted = videos.filter(isBoosted);
    if (boosted.length) {
      w.appendChild(el("h3", { class: "sec-h3", text: "Spend per reel" }));
      w.appendChild(el("p", { class: "sub", text: "One fold per series. Click a series to see every reel in it." }));
      const groups = el("div", { class: "spgroups" });
      SERIES.forEach((s) => {
        const rs = boosted.filter((v) => v.series === s.id).sort((a, b) => effStart(a).localeCompare(effStart(b)));
        if (!rs.length) return;
        const c = seriesCalc(s.id);
        let sIG = 0, sTT = 0;
        rs.forEach((v) => { sIG += num(v.spentIG); sTT += num(v.spentTT); });
        const open = !!openBudget[s.id];
        const g = el("div", { class: "spgroup" + (open ? " open" : "") }); g.style.setProperty("--s", "var(--se-" + s.id + ")");
        const nAw = rs.filter((v) => boostState(v) === "awaiting").length, nSub = rs.filter((v) => boostState(v) === "submitted").length, nRun = rs.filter((v) => boostState(v) === "running").length;
        const flags = el("span", { class: "spflags" });
        if (nRun) flags.appendChild(el("span", { class: "tag run", text: nRun + " running" }));
        if (nAw) flags.appendChild(el("span", { class: "tag hotg", text: nAw + " waiting for spend" }));
        if (nSub) flags.appendChild(el("span", { class: "tag ready", text: nSub + " ready to lock" }));
        const hd = el("button", { class: "sphead", type: "button", "aria-expanded": open ? "true" : "false" }, [
          el("span", { class: "chev", "aria-hidden": "true", text: "›" }),
          el("h4", null, [sdot(s.id), " " + s.name]),
          el("span", { class: "t-muted", text: rs.length + (rs.length === 1 ? " reel" : " reels") + " · " + kes(sIG + sTT) + " spent of " + kes(c.B) + " · boosted on " + s.boostOn }),
          flags,
        ]);
        hd.addEventListener("click", () => { openBudget[s.id] = !open; renderBudget(); });
        g.appendChild(hd);
        const sc2 = el("div", { class: "bscroll" }), tb2 = el("table", { class: "btable sptable" });
        sc2.hidden = !open;
        const hr2 = el("tr"); ["Reel", "Boost dates", "State", "Plan", "Instagram", "TikTok", "Total", "Against plan"].forEach((h, i) => hr2.appendChild(el("th", { class: i >= 3 && i <= 6 ? "num" : "", text: h })));
        tb2.appendChild(el("thead", null, [hr2]));
        const b2 = el("tbody");
        rs.forEach((v) => {
          const p = planFor(v), st = boostState(v), a = actualOf(v), done = st === "submitted" || st === "locked";
          let vs = { t: "–", c: "t-muted" };
          if (done) { const d = a - p.perVideo; vs = Math.abs(d) < 1 ? { t: "On budget", c: "t-green" } : d > 0 ? { t: kes(d) + " over", c: "t-red" } : { t: kes(-d) + " under", c: "t-blue" }; }
          const tr = el("tr");
          tr.appendChild(el("td", { text: nameOf(v) }));
          tr.appendChild(el("td", { text: fmtShort(effStart(v)) + " – " + fmtShort(boostEnd(v)) }));
          tr.appendChild(el("td", { text: stateLabel(st) }));
          tr.appendChild(el("td", { class: "num", text: kes(p.perVideo) }));
          tr.appendChild(el("td", { class: "num", text: kes(v.spentIG) })); tr.appendChild(el("td", { class: "num", text: kes(v.spentTT) }));
          tr.appendChild(el("td", { class: "num", text: kes(a) })); tr.appendChild(el("td", { class: vs.c, text: vs.t }));
          b2.appendChild(tr);
        });
        const ft = el("tr", { class: "tot" });
        ft.appendChild(el("td", { text: "Total" })); ft.appendChild(el("td")); ft.appendChild(el("td"));
        ft.appendChild(el("td", { class: "num", text: kes(c.B) }));
        ft.appendChild(el("td", { class: "num", text: kes(sIG) })); ft.appendChild(el("td", { class: "num", text: kes(sTT) }));
        ft.appendChild(el("td", { class: "num", text: kes(sIG + sTT) })); ft.appendChild(el("td"));
        b2.appendChild(ft);
        tb2.appendChild(b2); sc2.appendChild(tb2); g.appendChild(sc2); groups.appendChild(g);
      });
      w.appendChild(groups);
    }
    w.appendChild(el("div", { class: "fld" }, ["TikTok bundles (the tracker picks the best fit for each day)"]));
    const bl = el("div", { class: "bundles" });
    BUNDLES.forEach((b) => bl.appendChild(el("span", { text: b.c.toLocaleString("en-US") + " coins · " + kes(b.k) })));
    w.appendChild(bl);
  }

  // ---------------------------------------------------------------------------
  // Series blocks (editor, poster, super admin)
  // ---------------------------------------------------------------------------
  function canField(f: string, v: Item) {
    if (isAdmin()) return true;
    if (isEditor()) return f === "editDue" || f === "notes" || f === "waiting" || (f === "title" && typeOf(v) === "asset") || (f === "stage" && rank(v.stage) < 3);
    if (isPoster()) return f === "postDate" || f === "waiting" || (f === "stage" && rank(v.stage) >= 3);
    return false;
  }
  function hold(v: Item, o: Record<string, unknown>) {
    const orig = videos.find((x) => x.id === v.id) as Record<string, any> | undefined;
    const h = { ...(held[v.id] || {}), ...o };
    if (orig) for (const k in h) { if (JSON.stringify(h[k] ?? "") === JSON.stringify(orig[k] ?? "")) delete h[k]; }
    if (Object.keys(h).length) held[v.id] = h; else delete held[v.id];
    showDone(v.id);
  }
  function showDone(id: string) {
    const bar = document.getElementById("done-" + id), card = document.getElementById("row-" + id);
    const on = !!held[id];
    if (bar) bar.hidden = !on;
    if (card) card.classList.toggle("dirty", on);
    const fx = document.getElementById("fx-" + id);
    if (fx) { fx.textContent = ""; if (on) fillEffects(fx, id); }
  }
  const SPEND_KEYS = ["spentIG", "spentTT", "spendNote"];
  function doneItem(id: string) {
    const h = held[id]; if (!h) return;
    const orig = videos.find((x) => x.id === id);
    const itemPart: Record<string, unknown> = {}; let spendTouched = false;
    for (const k in h) { if (SPEND_KEYS.indexOf(k) >= 0) spendTouched = true; else itemPart[k] = h[k]; }
    const plan = shiftPlan[id];
    const label = orig ? changeLabel(orig, itemPart, plan) : "";
    const nd = itemPart.postDate ? String(itemPart.postDate) : "";
    const free = nd ? (unlockAlso[id] || []) : [];
    let why = "";
    if (nd) { const l = landing(id, nd); if (l.sim[id] && l.sim[id] !== nd) why = whyNot(id, nd, l.sim, l.free); }
    delete held[id]; delete shiftPlan[id]; delete shiftPrompt[id]; delete unlockAlso[id];
    if (Object.keys(itemPart).length) tracked(label, () => unlockQuiet(free).then((ok) => ok ? save(id, itemPart, nd ? plan : undefined, why) : undefined));
    if (spendTouched && orig) {
      const v = { ...orig, ...h } as Item;
      submitSpend(v, num(v.spentIG), num(v.spentTT), String(v.spendNote || ""));
    }
    renderAll(true);
  }
  // ---- Undo: the database saves the items before and after each Done.
  function tracked(label: string, run: () => Promise<void>) {
    if (!sb) { run(); return; }
    Promise.resolve(sb.rpc("undo_begin", { p_label: label })).then((r: any) => {
      const gid = r && !r.error ? r.data : null; // before migration 009 there is simply no undo
      return run().then(() => gid ? Promise.resolve(sb.rpc("undo_end", { p_id: gid })) : null);
    }).then(() => reloadOne("undo")).catch(() => {});
  }
  const FIELD_NAME: Record<string, string> = { postDate: "post date", editDue: "edit due", stage: "stage", approvals: "approvals", dateLocked: "keep this date", boostStart: "boost start", boostDays: "boost days", reviewLink: "review link", releaseLink: "release link", notes: "notes", waiting: "waiting on", title: "name", dateTBC: "tentative", closeOk: "back to back" };
  function changeLabel(orig: Item, part: Record<string, unknown>, plan?: Plan) {
    const bits: string[] = [];
    for (const k in part) {
      const a = (orig as any)[k], b = part[k];
      if (k === "postDate" || k === "editDue" || k === "boostStart") bits.push(FIELD_NAME[k] + " " + (a ? fmtShort(String(a)) : "none") + " → " + (b ? fmtShort(String(b)) : "none"));
      else if (k === "stage" || k === "boostDays" || k === "waiting") bits.push(FIELD_NAME[k] + " " + (a || "–") + " → " + (b || "–"));
      else bits.push(FIELD_NAME[k] || k);
    }
    let t = nameOf(orig) + ": " + bits.join(", ");
    if (plan && plan.all && "postDate" in part) t += ", and the posts after it";
    return t;
  }
  function renderUndo() {
    let bar = $("undobar");
    if (!bar) { bar = el("div", { id: "undobar", role: "status" }); document.body.appendChild(bar); }
    bar.textContent = "";
    // The countdown starts when the bar first shows on this screen. After a refresh, only a
    // change from the last minute is offered (by the database's clock, with room for slow saves).
    const u = undoInfo;
    if (u && !undoShownAt[u.id] && Date.now() - new Date(u.created_at).getTime() < 60 * 1000) undoShownAt[u.id] = Date.now();
    const left = u && undoShownAt[u.id] ? UNDO_SHOW_MS - (Date.now() - undoShownAt[u.id]) : 0;
    const gone = u ? localStorage.getItem("undo-hidden") === String(u.id) : true;
    clearTimeout(undoTimer);
    if (!u || gone || !isCrew() || (left <= 0 && !undoBusy)) { bar.hidden = true; document.body.classList.remove("hasundo"); return; }
    undoTimer = setTimeout(renderUndo, Math.max(left, 1000));
    const who = String(u.actor_email || "").toLowerCase() === myEmail() ? "" : " (by " + personName(u.actor_email) + ")";
    const b = el("button", { class: "btn prim small", type: "button", text: undoBusy ? "Undoing…" : "Undo" }); b.disabled = undoBusy;
    b.addEventListener("click", () => doUndo(u.id, u.label));
    const x = el("button", { class: "btn linkish", type: "button", text: "✕", "aria-label": "Hide" });
    x.addEventListener("click", () => { localStorage.setItem("undo-hidden", String(u.id)); renderUndo(); });
    bar.appendChild(el("span", { text: "Last change" + who + ": " + u.label }));
    bar.appendChild(b); bar.appendChild(x);
    bar.hidden = false; document.body.classList.add("hasundo");
  }
  function doUndo(gid: number, label: string) {
    if (!sb || undoBusy) return;
    undoBusy = true; renderUndo();
    Promise.resolve(sb.rpc("undo_apply", { p_id: gid })).then((r: any) => {
      undoBusy = false;
      if (r.error) { toast(friendly(r.error)); reloadOne("undo"); return; }
      const sk: any[] = (r.data && r.data.skipped) || [];
      const why: Record<string, string> = { changed: "changed again since", boost: "its boost has started", deleted: "deleted" };
      const seen: Record<string, boolean> = {}, kept: string[] = [];
      sk.forEach((x) => { const key = x.id + x.why; if (seen[key]) return; seen[key] = true; const v = videos.find((y) => y.id === x.id); kept.push((v ? nameOf(v) : x.id) + " (" + (why[x.why] || x.why) + ")"); });
      toast("Undone: " + label + "." + (kept.length ? " Left as is: " + kept.join(", ") + "." : ""));
      loadAll();
    }).catch(() => { undoBusy = false; renderUndo(); });
  }
  function cancelItem(id: string) { delete held[id]; delete unlockAlso[id]; delete pausePrompt[id]; delete closePrompt[id]; delete shiftPrompt[id]; delete shiftPlan[id]; renderAll(true); }
  const viewOf = (v: Item): Item => (held[v.id] ? ({ ...v, ...held[v.id] } as Item) : v);
  const onLeave = (e: BeforeUnloadEvent) => { if (Object.keys(held).length) { e.preventDefault(); e.returnValue = ""; } };

  function inputOf(v: Item, name: keyof Item, type: string, opts: { label?: string; disabled?: boolean; min?: string; onchange?: (val: string) => void }) {
    const i = el("input", { type });
    const val = v[name] as unknown;
    i.value = val == null ? "" : String(val);
    i.id = v.id + "-" + String(name); i.setAttribute("aria-label", (opts.label || String(name)) + " for " + nameOf(v));
    if (opts.disabled) i.disabled = true;
    if (opts.min) i.min = opts.min;
    i.addEventListener("change", () => {
      if (opts.onchange) { opts.onchange(i.value); return; }
      const o: Record<string, unknown> = {}; o[name as string] = type === "number" ? (i.value === "" ? 0 : +i.value) : i.value; hold(v, o);
    });
    return i;
  }
  function lab(text: string, child: Node, extra?: Node | null) { const k: Kid[] = [text, child]; if (extra) k.push(extra); return el("label", { class: "fld" }, k); }
  function setPost(v: Item, val: string) {
    if (val && isNoPost(val)) { toast("Nobody posts on " + fmt(val) + ". No-post days: " + noPostText() + "."); renderAll(true); return; }
    const orig = videos.find((x) => x.id === v.id);
    delete shiftPlan[v.id]; delete shiftPrompt[v.id]; delete unlockAlso[v.id];
    if (orig && orig.postDate && val && val !== orig.postDate && laterPosts(v.id, orig.postDate).length) { shiftPrompt[v.id] = val; renderAll(true); return; }
    if (orig && orig.postDate && val && val !== orig.postDate) shiftPlan[v.id] = { from: orig.postDate, days: dayDiff(val, orig.postDate), dues: shiftDues[v.id] !== false, all: false };
    afterShift(v, val);
  }
  function afterShift(v: Item, val: string) {
    if (val && pauseApplies(v, val)) { pausePrompt[v.id] = val; renderAll(true); return; }
    if (shiftPlan[v.id] && shiftPlan[v.id].all) applyPost(v, val); else checkApart(v, val);
  }
  // A post the schedule never moves: kept date, allowed back-to-back, posted, or its boost has started.
  const fixedPost = (x: Item) => !!x.dateLocked || !!x.closeOk || rank(x.stage) >= 5 || !boostOpen(x);
  function laterPosts(id: string, from: string) {
    return videos.filter((x) => typeOf(x) !== "asset" && x.postDate && x.id !== id && x.postDate >= from)
      .sort((a, b) => a.postDate.localeCompare(b.postDate) || nameOf(a).localeCompare(nameOf(b)));
  }
  // Where posts will land after a change: the same rules as reflow_schedule
  // in the database (free day between posts, no-post days, fixed posts stay).
  // `free`: posts with "Keep this date" that will be unticked with this change.
  function simSchedule(over: Record<string, string>, pin: string, free: string[] = []): Record<string, string> {
    const order = (sid: string) => SERIES.findIndex((x) => x.id === sid);
    const all = videos.filter((x) => typeOf(x) !== "asset" && (over[x.id] || x.postDate))
      .map((x) => ({ v: x, d: over[x.id] || x.postDate, fixed: fixedPost(x) && free.indexOf(x.id) < 0 }));
    const list = all.filter((p) => typeOf(p.v) !== "intro" || p.fixed);
    const fixedDays = list.filter((p) => p.fixed && !p.v.closeOk).map((p) => p.d);
    list.sort((a, b) => a.d.localeCompare(b.d) || (+(b.v.id === pin) - +(a.v.id === pin)) || (+b.fixed - +a.fixed) || order(a.v.series) - order(b.v.series) || a.v.id.localeCompare(b.v.id));
    const out: Record<string, string> = {}; let prev = ""; const tk = ymd(today());
    // A movable intro posts the day before its series' first reel (never in the past).
    const intros = all.filter((p) => typeOf(p.v) === "intro" && !p.fixed);
    const firstReel: Record<string, string> = {};
    list.forEach((p) => { if (isReel(p.v) && !firstReel[p.v.series]) firstReel[p.v.series] = p.v.id; });
    const bad = (d: string) => isNoPost(d) || fixedDays.some((f) => Math.abs(dayDiff(d, f)) < 2);
    list.forEach((p) => {
      if (p.v.closeOk) { out[p.v.id] = p.d; return; }
      let d = p.d;
      const intro = firstReel[p.v.series] === p.v.id ? intros.find((q) => q.v.series === p.v.series) : undefined;
      let lead = 0;
      if (!p.fixed) {
        lead = intro && p.d >= tk ? 1 : 0;
        if (lead && d <= tk) d = ymd(addDays(pd(tk), 1));
        if (prev && dayDiff(d, prev) - lead < 2) d = ymd(addDays(pd(prev), 2 + lead));
        for (let i = 0; i < 200 && (bad(d) || (lead && bad(ymd(addDays(pd(d), -1))))); i++) d = ymd(addDays(pd(d), 1));
      } else if (intro) {
        const b = ymd(addDays(pd(d), -1)); lead = b >= tk && !isNoPost(b) ? 1 : 0;
      }
      out[p.v.id] = d; if (!prev || d > prev) prev = d;
      if (intro) out[intro.v.id] = ymd(addDays(pd(d), -lead));
    });
    intros.forEach((p) => { if (!out[p.v.id]) out[p.v.id] = p.d; });
    return out;
  }
  // Where a moved post (and everything it pushes) will really land.
  function landing(id: string, nd: string) {
    const plan = shiftPlan[id], free = unlockAlso[id] || [], days = plan ? plan.days : 0;
    const over: Record<string, string> = {}; over[id] = nd;
    const moving = plan && plan.all ? laterPosts(id, plan.from).filter((x) => !fixedPost(x) || free.indexOf(x.id) >= 0) : [];
    moving.forEach((x) => { over[x.id] = ymd(addDays(pd(x.postDate), days)); });
    return { over, moving, days, free, sim: simSchedule(over, id, free) };
  }
  function fixedWhy(x: Item) {
    if (rank(x.stage) >= 5) return "it's already " + String(x.stage).toLowerCase();
    if (!boostOpen(x)) return "its boost has started";
    if (x.closeOk) return "it's allowed back to back";
    return "“Keep this date” is ticked";
  }
  // The posts that stop a post landing on the day it was given.
  function blockers(id: string, nd: string, sim: Record<string, string>, free: string[]) {
    const me = videos.find((x) => x.id === id); if (!me) return { fixed: [] as Item[], loose: [] as Item[] };
    const near = videos.filter((x) => x.id !== id && typeOf(x) !== "asset" && !x.closeOk && sim[x.id] && Math.abs(dayDiff(sim[x.id], nd)) < 2
      && !(x.series === me.series && (typeOf(x) === "intro" || typeOf(me) === "intro")));
    const isFixed = (x: Item) => fixedPost(x) && free.indexOf(x.id) < 0;
    return { fixed: near.filter(isFixed), loose: near.filter((x) => !isFixed(x) && sim[x.id] < nd) };
  }
  // In plain words: why a post won't land on the day it was given.
  function whyNot(id: string, nd: string, sim: Record<string, string>, free: string[]) {
    const b = blockers(id, nd, sim, free), out: string[] = [];
    b.fixed.forEach((x) => out.push(nameOf(x) + " (" + fmtShort(x.postDate) + ") can't move because " + fixedWhy(x) + ", and posts need a free day either side of it."));
    b.loose.forEach((x) => out.push(nameOf(x) + " posts " + fmtShort(sim[x.id]) + ", and posts keep a free day between them."));
    const skipped: string[] = [];
    for (let d = ymd(addDays(pd(nd), 1)); sim[id] && d < sim[id]; d = ymd(addDays(pd(d), 1))) if (isNoPost(d)) skipped.push(fmtShort(d));
    if (skipped.length) out.push(skipped.join(" and ") + (skipped.length === 1 ? " is a no-post day." : " are no-post days."));
    if (!out.length) out.push("The posting rules don't allow that day.");
    return out.join(" ");
  }
  // "Pressing Done will…": everything a change affects, shown above the Done button.
  function fillEffects(box: any, id: string) {
    const orig = videos.find((x) => x.id === id), h = held[id]; if (!orig || !h) return;
    const view = { ...orig, ...h } as Item, plan = shiftPlan[id], tk = ymd(today());
    const lines: Kid[] = [], warns: string[] = [], acts: Kid[] = [];
    const more = (arr: string[], max: number) => arr.length > max ? arr.slice(0, max).concat("and " + (arr.length - max) + " more") : arr;
    if ("postDate" in h) {
      const nd = String(h.postDate || ""), od = orig.postDate;
      lines.push("Post date: " + (od ? fmt(od) : "none") + " → " + (nd ? fmt(nd) : "none") + ".");
      if (nd) {
        const { over, moving, days, free, sim } = landing(id, nd);
        free.forEach((fid) => {
          const x = videos.find((y) => y.id === fid); if (!x) return;
          const k = el("button", { class: "btn", type: "button", text: "Keep " + nameOf(x) + " fixed" });
          k.addEventListener("click", () => { unlockAlso[id] = free.filter((y) => y !== fid); showDone(id); });
          lines.push(el("span", {}, ["“Keep this date” is unticked on " + nameOf(x) + " so it can make room. ", k]));
        });
        if (moving.length) lines.push(moving.length + (moving.length === 1 ? " post" : " posts") + " after it move " + Math.abs(days) + (Math.abs(days) === 1 ? " day " : " days ") + (days > 0 ? "later" : "earlier") + ", with their planned boosts.");
        const pushed = videos.filter((x) => x.id !== id && sim[x.id] && sim[x.id] !== (over[x.id] || x.postDate))
          .map((x) => nameOf(x) + " is pushed " + fmtShort(over[x.id] || x.postDate) + " → " + fmtShort(sim[x.id]) + " to keep a free day.");
        more(pushed, 6).forEach((t) => lines.push(t));
        if (sim[id] && sim[id] !== nd) {
          warns.push(nameOf(orig) + " will land on " + fmt(sim[id]) + ", not " + fmt(nd) + ". " + whyNot(id, nd, sim, free));
          // Ways to get the day that was asked for.
          blockers(id, nd, sim, free).fixed
            .filter((x) => x.dateLocked && !x.closeOk && rank(x.stage) < 5 && boostOpen(x) && canField("postDate", x))
            .forEach((x) => {
              const b = el("button", { class: "btn prim", type: "button", text: "Let " + nameOf(x) + " move to make room" });
              b.addEventListener("click", () => { unlockAlso[id] = free.concat(x.id); showDone(id); });
              acts.push(b);
            });
          if (isAdmin()) {
            const a = el("button", { class: "btn danger", type: "button", text: "Post on " + fmtShort(nd) + " anyway" });
            a.addEventListener("click", () => { delete unlockAlso[id]; applyPost(orig, nd, true); });
            acts.push(a);
          }
          if (acts.length) acts.push(el("span", { class: "hint t-muted", text: "“Anyway” lets this post sit right next to another one. Nothing else moves." }));
        }
        // Edit due dates
        const dues: string[] = [];
        [orig, ...moving].forEach((x) => {
          if (!x.editDue || isApproved(x)) return;
          let d = x.editDue; const post = sim[x.id] || over[x.id] || x.postDate;
          if (days > 0 && plan && plan.dues) d = ymd(addDays(pd(d), days));
          if (post && dayDiff(post, d) < 2 && d > tk) { const c = ymd(addDays(pd(post), -2)); d = c < tk ? tk : c; }
          if (d !== x.editDue) dues.push((x.id === id ? "Edit due" : "Edit due for " + nameOf(x)) + ": " + fmtShort(x.editDue) + " → " + fmtShort(d));
        });
        more(dues, 4).forEach((t) => lines.push(t + (t.indexOf("and ") === 0 ? " edit due dates move." : ".")));
        if (dues.length) lines.push("The editor gets an alert for each changed due date.");
        if (days > 0 && [orig, ...moving].some((x) => x.editDue && !isApproved(x))) {
          const c = el("input", { type: "checkbox" }); c.checked = !plan || plan.dues;
          c.addEventListener("change", () => { shiftDues[id] = c.checked; if (shiftPlan[id]) shiftPlan[id].dues = c.checked; showDone(id); });
          lines.push(el("label", { class: "keep" }, [c, "Move edit due dates " + days + (days === 1 ? " day" : " days") + " later with the posts (videos not yet approved)"]));
        }
        // Assets that must be ready before the first or last reel
        const series = new Set([orig.series, ...moving.map((x) => x.series)]);
        videos.filter((a) => typeOf(a) === "asset" && series.has(a.series) && (a.neededFor === "first" || a.neededFor === "last") && rank(a.stage) < 3).forEach((a) => {
          const ds = videos.filter((x) => x.series === a.series && isReel(x) && (sim[x.id] || x.postDate)).map((x) => sim[x.id] || x.postDate).sort();
          if (!ds.length) return;
          let d = ymd(addDays(pd(a.neededFor === "first" ? ds[0] : ds[ds.length - 1]), -2));
          while (isNoPost(d)) d = ymd(addDays(pd(d), -1));
          if (effDue(a) && effDue(a) > d) lines.push(nameOf(a) + " is due earlier: " + fmtShort(effDue(a)) + " → " + fmtShort(d) + ".");
        });
        // Numbers in the series
        if (isReel(orig)) {
          const mine = videos.filter((x) => x.series === orig.series && isReel(x) && (sim[x.id] || x.postDate));
          const now = numbering(), after: Record<string, number> = {};
          mine.slice().sort((a, b) => (sim[a.id] || a.postDate).localeCompare(sim[b.id] || b.postDate) || (a.id > b.id ? 1 : -1)).forEach((x, i) => { after[x.id] = i + 1; });
          const sw = mine.filter((x) => after[x.id] !== now[x.id]);
          if (sw.length) warns.push("The order changes, so the numbers swap: " + sw.map((x) => nameOf(x) + " becomes " + (seriesOf(x.series)?.short || "") + " " + after[x.id]).join(", ") + ".");
        }
        if (nd < tk) warns.push(fmt(nd) + " has already passed.");
        if (!isApproved(view) && dayDiff(nd, tk) <= 2 && nd >= tk) warns.push("It posts " + fmt(nd) + " but isn't approved yet.");
        if (isBoosted(view)) lines.push("Boost: " + fmtShort(effStart(view)) + " – " + fmtShort(boostEnd(view)) + ".");
      }
    }
    if ("editDue" in h) {
      lines.push("Edit due: " + (orig.editDue ? fmtShort(orig.editDue) : "none") + " → " + (h.editDue ? fmtShort(String(h.editDue)) : "none") + ". The editor gets an alert.");
      if (h.editDue && view.postDate && !isApproved(view) && dayDiff(view.postDate, String(h.editDue)) < 2) warns.push("That leaves less than 2 days between the edit and posting (" + fmt(view.postDate) + ") for review and approval.");
      if (h.editDue && String(h.editDue) < tk) warns.push("The new edit due date has already passed.");
    }
    if ("stage" in h) {
      const a = orig.stage || "Editing", b = String(h.stage);
      lines.push("Stage: " + a + " → " + b + ".");
      if (rank(b) >= 5 && rank(a) < 5) lines.push("Its post date becomes fixed: the schedule won't move it any more.");
      if (rank(b) < 5 && rank(a) >= 5) lines.push("Its post date can move again with the schedule.");
      if (rank(b) < 3 && rank(a) >= 3) warns.push("It's no longer approved. The poster won't see it as ready.");
      if (rank(b) >= 5 && view.postDate && view.postDate > tk) warns.push("Marked " + b + ", but the post date (" + fmt(view.postDate) + ") hasn't come yet.");
      if (b === "Boosted" && !isBoosted(view)) warns.push("Marked Boosted, but this reel has no boost days.");
    }
    if ("approvals" in h) {
      const o = orig.approvals || {}, n = (h.approvals || {}) as Record<string, boolean>, ch: string[] = [];
      Object.keys({ ...o, ...n }).forEach((k) => { if (!!o[k] !== !!n[k]) ch.push(k + (n[k] ? " ticked" : " unticked")); });
      if (ch.length) lines.push("Approvals: " + ch.join(", ") + ".");
    }
    if ("dateLocked" in h) lines.push(h.dateLocked ? "Keep this date: the schedule won't move it when other posts shift." : "Date unlocked: the schedule may move it again.");
    if ("boostStart" in h || "boostDays" in h) lines.push(isBoosted(view) ? "Boost: " + fmtShort(effStart(view)) + " – " + fmtShort(boostEnd(view)) + " (" + num(view.boostDays) + " days)." : "No boost.");
    if ("reviewLink" in h) lines.push(h.reviewLink ? "SBM gets an alert: the video is ready to review." : "Review link removed.");
    if ("releaseLink" in h) lines.push(h.releaseLink ? "The poster gets an alert: the final video is ready." : "Release-ready link removed.");
    if ("closeOk" in h) lines.push(h.closeOk ? "Allowed to post right next to another post." : "Back to the free-day rule.");
    if ("dateTBC" in h) lines.push(h.dateTBC ? "Marked tentative." : "No longer tentative.");
    if (SPEND_KEYS.some((k) => k in h)) lines.push("Spend is sent for checking. The super admin gets an alert.");
    const rest = ["notes", "waiting", "title"].filter((k) => k in h).map((k) => FIELD_NAME[k]);
    if (rest.length) lines.push("Also changes: " + rest.join(", ") + ".");
    if (!lines.length && !warns.length) return;
    box.appendChild(el("div", { class: "fxh", text: "Pressing Done will:" }));
    box.appendChild(el("ul", { class: "fxlist" }, lines.map((t) => el("li", {}, [t]))));
    warns.forEach((t) => box.appendChild(el("div", { class: "fxwarn", text: "⚠ " + t })));
    if (acts.length) box.appendChild(el("div", { class: "prompt dayapart" }, acts));
  }
  function chooseShift(v: Item, val: string, yes: boolean) {
    const orig = videos.find((x) => x.id === v.id);
    delete shiftPrompt[v.id];
    if (orig && orig.postDate) shiftPlan[v.id] = { from: orig.postDate, days: dayDiff(val, orig.postDate), dues: shiftDues[v.id] !== false, all: yes };
    else delete shiftPlan[v.id];
    afterShift(v, val);
  }
  function shiftBox(v: Item, val: string) {
    const orig = videos.find((x) => x.id === v.id); if (!orig) return null;
    const days = dayDiff(val, orig.postDate), n = Math.abs(days), dir = days > 0 ? "later" : "earlier", dn = n + (n === 1 ? " day " : " days ") + dir;
    const all = laterPosts(v.id, orig.postDate), moving = all.filter((x) => !fixedPost(x)), stay = all.filter(fixedPost);
    const kids: Kid[] = [el("b", { text: "Moving " + nameOf(v) + " from " + fmt(orig.postDate) + " to " + fmt(val) + " (" + dn + ")." })];
    kids.push(el("span", { text: moving.length
      ? " Move the " + moving.length + (moving.length === 1 ? " post" : " posts") + " after it " + dn + " too? The order and the free days between posts stay the same."
      : " The posts after it are all fixed, so they stay where they are." }));
    const shown = moving.slice(0, 8).map((x) => el("li", { text: nameOf(x) + ": " + fmtShort(x.postDate) + " → " + fmtShort(ymd(addDays(pd(x.postDate), days))) }));
    if (moving.length > 8) shown.push(el("li", { class: "t-muted", text: "and " + (moving.length - 8) + " more" }));
    if (shown.length) kids.push(el("ul", { class: "confirmlist" }, shown));
    if (stay.length) kids.push(el("span", { class: "hint t-muted", text: "Staying put (fixed): " + stay.map((x) => nameOf(x) + " (" + fmtShort(x.postDate) + ")").join(", ") + "." }));
    if (moving.length) {
      const y = el("button", { class: "btn prim", type: "button", text: "Yes, move all " + (moving.length + 1) }); y.addEventListener("click", () => chooseShift(v, val, true));
      kids.push(y);
    }
    const o = el("button", { class: moving.length ? "btn" : "btn prim", type: "button", text: "Only move " + nameOf(v) }); o.addEventListener("click", () => chooseShift(v, val, false));
    const c2 = el("button", { class: "btn", type: "button", text: "Cancel" }); c2.addEventListener("click", () => { delete shiftPrompt[v.id]; renderAll(true); });
    kids.push(o, c2);
    kids.push(el("span", { class: "hint t-muted", text: "Either way, posts keep a free day between them and skip no-post days. You'll see everything that changes above the Done button before anything saves." }));
    return el("div", { class: "prompt dayapart", role: "alert" }, kids);
  }
  function checkApart(v: Item, val: string) {
    delete pausePrompt[v.id];
    if (val && clashWith(v.series, typeOf(v), val, v.id).length) { closePrompt[v.id] = val; renderAll(true); return; }
    applyPost(v, val);
  }
  function applyPost(v: Item, val: string, anyway?: boolean) {
    const o: Record<string, unknown> = { postDate: val }; if (v.boostStart && val && v.boostStart <= val) o.boostStart = "";
    if (anyway) o.closeOk = true; else if (isAdmin() && v.closeOk) o.closeOk = false;
    delete pausePrompt[v.id]; delete closePrompt[v.id]; hold(v, o); renderAll(true);
  }
  function setLink(v: Item, key: "reviewLink" | "releaseLink", val: string) {
    val = val.trim();
    if (val && !safeUrl(val)) { toast("Paste the full link, starting with https://"); renderAll(true); return; }
    const o: Record<string, unknown> = {}; o[key] = val; hold(v, o);
  }
  function setStage(v: Item, s: string, selEl: any) {
    const why = stageBlock(v, s);
    if (why) { toast(why); selEl.value = v.stage || "Editing"; return; }
    const o: Record<string, unknown> = { stage: s }; if (rank(s) >= 4) o.waiting = "Nobody";
    hold(v, o);
  }
  function tick(v: Item, name: string, on: boolean) {
    if (!isAdmin()) { toast("Only a super admin ticks approvals."); renderAll(true); return; }
    const ap: Record<string, boolean> = { ...(v.approvals || {}) }; ap[name] = on;
    const o: Record<string, unknown> = { approvals: ap }, m = approversOf(v).filter((a) => !ap[a]);
    if (on && !m.length && rank(v.stage) < 3) { o.stage = "Approved"; o.waiting = "Nobody"; }
    else if (on && m.length && v.waiting === name) o.waiting = m[0];
    if (!on && rank(v.stage) >= 3) { o.stage = isReel(v) ? "Ready for review" : "Internal review"; o.waiting = name; }
    hold(v, o); renderAll(true);
  }
  function editHalf(v: Item) {
    const t = typeOf(v), h = el("div", { class: "half edit" });
    h.appendChild(el("div", { class: "ht", text: "Edit" }));
    const g = el("div", { class: "fgrid" });
    if (t === "asset") g.appendChild(el("div", { class: "wide" }, [lab("Asset name", inputOf(v, "title", "text", { label: "Asset name", disabled: !canField("title", v) }))]));
    if (t !== "asset") {
      const frozen = !boostOpen(v);
      const follows = t === "intro" && videos.some((x) => x.series === v.series && isReel(x) && x.postDate);
      const pi = inputOf(v, "postDate", "date", { label: "Post date", disabled: !canField("postDate", v) || frozen || follows, onchange: (val) => setPost(v, val) });
      const fst = boostState(v);
      const ph = frozen ? (fst === "running" ? "Fixed: the boost is running" : fst === "locked" ? "Fixed: spend is locked" : "Fixed: the boost has ended") : follows ? "Posts the day before " + (seriesOf(v.series)?.short || "") + " 1" : "";
      const pl = lab("Post date", pi, ph ? el("span", { class: "hint t-muted", text: ph }) : null);
      if (!follows) {
        const kc = el("input", { type: "checkbox" }); kc.checked = !!v.dateLocked;
        kc.disabled = !canField("postDate", v) || frozen;
        kc.setAttribute("aria-label", "Keep the post date of " + nameOf(v));
        kc.addEventListener("change", () => hold(v, { dateLocked: kc.checked }));
        g.appendChild(el("div", { class: "fld" }, [pl, el("label", { class: "keep" }, [kc, "Keep this date"])]));
      } else g.appendChild(pl);
    }
    const dueIn = inputOf(v, "editDue", "date", { label: "Edit due", disabled: !canField("editDue", v), onchange: (val) => hold(v, { editDue: val }) });
    if (!v.editDue && effDue(v)) dueIn.value = effDue(v);
    const ds = dueStatus(v), dueExtra = el("span", { class: "hint " + (ds ? ds.c : "t-muted"), text: ds ? ds.t : "No deadline" });
    const dueLab = lab("Edit due", dueIn, dueExtra);
    if (!v.editDue && effDue(v)) dueLab.appendChild(el("span", { class: "hint t-muted", text: "From the series date" }));
    const nf = neededForTarget(v);
    if (nf) dueLab.appendChild(el("span", { class: "hint t-muted", text: "Needed before " + nameOf(nf) + " (" + fmtShort(nf.postDate) + ")" }));
    const tc = el("input", { type: "checkbox" }); tc.checked = !!v.dateTBC; tc.disabled = !isAdmin();
    tc.setAttribute("aria-label", "Edit due date is tentative for " + nameOf(v));
    tc.addEventListener("change", () => hold(v, { dateTBC: tc.checked }));
    const tentBox = el("label", { class: "keep" }, [tc, "Tentative"]);
    g.appendChild(isAdmin() || v.dateTBC ? el("div", { class: "fld" }, [dueLab, tentBox]) : dueLab);
    if (typeOf(v) === "asset") {
      const ns = el("select"); [["", "Not linked"], ["first", "First reel of the series"], ["last", "Last reel of the series"]].forEach((o) => ns.appendChild(el("option", { value: o[0], text: o[1] })));
      ns.value = v.neededFor || ""; ns.disabled = !isAdmin(); ns.setAttribute("aria-label", "Needed before, for " + nameOf(v));
      ns.addEventListener("change", () => hold(v, { neededFor: ns.value }));
      g.appendChild(lab("Needed before", ns));
    }
    const st = el("select", { class: "stagesel" });
    const cur = v.stage || "Editing";
    let stages = stagesFor(v).slice();
    if (isEditor()) stages = stages.filter((s) => rank(s) < 3);
    if (isPoster()) stages = stages.filter((s) => rank(s) >= 3);
    if (stages.indexOf(cur) < 0) stages = stages.concat([cur]);
    stages.forEach((s) => st.appendChild(el("option", { value: s, text: s })));
    st.value = cur; st.id = v.id + "-stage"; st.setAttribute("aria-label", "Stage for " + nameOf(v));
    st.disabled = !canField("stage", v);
    st.style.setProperty("--c", "var(" + stageVar(cur) + ")");
    st.addEventListener("change", () => setStage(v, st.value, st));
    g.appendChild(lab("Stage", st));
    const wt = el("select"); WAITING.forEach((o) => wt.appendChild(el("option", { value: o, text: o })));
    wt.value = WAITING.indexOf(v.waiting) >= 0 ? v.waiting : "Editor"; wt.id = v.id + "-waiting"; wt.setAttribute("aria-label", "Waiting on for " + nameOf(v));
    wt.disabled = !canField("waiting", v);
    wt.addEventListener("change", () => hold(v, { waiting: wt.value }));
    g.appendChild(lab("Waiting on", wt));
    const ticks = el("div", { class: "ticks" }), ap = v.approvals || {}, posted = rank(v.stage) >= 5;
    approversOf(v).forEach((a) => {
      const cb = el("input", { type: "checkbox" }); cb.checked = !!ap[a];
      if (!isAdmin() || (posted && ap[a])) cb.disabled = true;
      cb.addEventListener("change", () => tick(v, a, cb.checked));
      ticks.appendChild(el("label", { class: ap[a] ? "done" : "" }, [cb, a + (isReel(v) ? "" : " (internal)")]));
    });
    g.appendChild(el("div", { class: "fld wide" }, [(isReel(v) ? "Approvals" : "Internal approval") + (isAdmin() ? "" : " (ticked by a super admin)"), ticks]));
    g.appendChild(el("div", { class: "wide" }, [lab("Notes", inputOf(v, "notes", "text", { label: "Notes", disabled: !canField("notes", v) }))]));
    if (t !== "asset") {
      const canL = isAdmin() || isEditor(), oc = openComments(v.id).length, all = commentsOf(v.id).length;
      const vid = el("div", { class: "wide videolinks" });
      if (canL) {
        const rl = inputOf(v, "reviewLink", "url", { label: "Review link", onchange: (val) => setLink(v, "reviewLink", val) }); rl.placeholder = "Paste the Google Drive link for review";
        const rx = el("span", { class: "hint t-muted" }, [v.reviewLink ? "SBM gets an alert when this changes." : "Adding it alerts SBM that the video is ready to review."]);
        vid.appendChild(lab("Review link (Google Drive)", rl, rx));
        const rr = inputOf(v, "releaseLink", "url", { label: "Release-ready link", onchange: (val) => setLink(v, "releaseLink", val) }); rr.placeholder = "Paste the final video link once it's approved";
        vid.appendChild(lab("Release-ready link", rr, el("span", { class: "hint t-muted", text: "Adding it alerts the poster that the final video is ready." })));
      } else if (isPoster()) {
        vid.appendChild(el("div", { class: "fld" }, ["Release-ready video", v.releaseLink ? linkEl(v.releaseLink, "Open the final video ↗") : el("span", { class: "val t-muted", text: "Not in yet. You'll get an alert when the editor adds it." })]));
      }
      if (v.reviewLink || all) {
        const ob = el("button", { class: "btn", type: "button", text: "Open review" + (all ? " · " + oc + " open " + (oc === 1 ? "comment" : "comments") : "") });
        ob.addEventListener("click", () => openReview(v)); vid.appendChild(ob);
      }
      if (vid.childNodes.length) g.appendChild(vid);
    }
    h.appendChild(g);
    if (shiftPrompt[v.id]) { const sbx = shiftBox(v, shiftPrompt[v.id]); if (sbx) h.appendChild(sbx); }
    if (pausePrompt[v.id]) {
      const val = pausePrompt[v.id];
      const y = el("button", { class: "btn danger", type: "button", text: "Yes, keep " + fmtShort(val) }); y.addEventListener("click", () => { delete pausePrompt[v.id]; if (shiftPlan[v.id] && shiftPlan[v.id].all) applyPost(v, val); else checkApart(v, val); });
      const n = el("button", { class: "btn", type: "button", text: "No" }); n.addEventListener("click", () => { delete pausePrompt[v.id]; renderAll(true); });
      h.appendChild(el("div", { class: "prompt" }, [fmt(val) + " is in the pause (" + pauseText() + "). Post then anyway?", y, n]));
    }
    if (closePrompt[v.id]) {
      const val = closePrompt[v.id], near = clashWith(v.series, t, val, v.id), alt = freeDayFrom(v.series, t, val, v.id);
      const use = el("button", { class: "btn prim", type: "button", text: "Use " + fmtShort(alt) + " instead" }); use.addEventListener("click", () => applyPost(v, alt));
      const kids: Kid[] = [el("b", { text: fmt(val) + " is right next to " + nearText(near) + "." }), use];
      if (isAdmin()) {
        const any = el("button", { class: "btn danger", type: "button", text: "Post on " + fmtShort(val) + " anyway" }); any.addEventListener("click", () => applyPost(v, val, true));
        kids.push(any);
      } else {
        const keep = el("button", { class: "btn", type: "button", text: "Keep " + fmtShort(val) + ", let the schedule adjust" }); keep.addEventListener("click", () => applyPost(v, val));
        kids.push(keep);
      }
      const no = el("button", { class: "btn", type: "button", text: "Cancel" }); no.addEventListener("click", () => { delete closePrompt[v.id]; renderAll(true); });
      kids.push(no);
      kids.push(el("span", { class: "hint t-muted", text: isAdmin() ? "Posts normally keep a free day between them. “Anyway” breaks the rule for this post only." : "Posts keep a free day between them. Only a super admin can break that rule, so the schedule will space them out." }));
      h.appendChild(el("div", { class: "prompt dayapart", role: "alert" }, kids));
    }
    return h;
  }
  function stateTag(v: Item, st: BoostState) {
    if (st === "none") return null;
    if (st === "planned") return el("span", { class: "tag plan", text: "Planned · " + fmtShort(effStart(v)) + " – " + fmtShort(boostEnd(v)) });
    if (st === "running") return el("span", { class: "tag run", text: "Running until " + fmtShort(boostEnd(v)) });
    if (isEditor()) return el("span", { class: "tag ended", text: "Ended " + fmtShort(boostEnd(v)) });
    if (st === "awaiting") return el("span", { class: "tag hotg", text: "Waiting for spend" });
    if (st === "submitted") return el("span", { class: "tag ready", text: "Ready to lock" });
    return el("span", { class: "tag lock", text: "🔒 Locked " + fmtShort(OWN.locks[v.id].at.slice(0, 10)) });
  }
  function boostHalf(v: Item) {
    const t = typeOf(v), h = el("div", { class: "half boost" });
    if (t !== "reel") {
      h.appendChild(el("div", { class: "ht", text: t === "intro" ? "No boost" : "Internal asset" }));
      h.appendChild(el("div", { class: "nob", text: t === "intro" ? "Intros post with no collab and are not boosted." : (v.series === "money" ? "Used in Money Model reels. Not posted on its own and not boosted." : "Not posted on its own and not boosted.") }));
      return h;
    }
    const st = boostState(v), money = seesMoney();
    const ht = el("div", { class: "ht" }, ["Boost"]);
    const tg = stateTag(v, st); if (tg) ht.appendChild(tg);
    h.appendChild(ht);
    const g = el("div", { class: "fgrid" });
    const ms = minStart(v), canB = (isAdmin() || isPoster()) && boostOpen(v);
    const bs = el("input", { type: "date" }); bs.value = effStart(v); if (ms) bs.min = ms; bs.id = v.id + "-boostStart"; bs.disabled = !canB;
    bs.setAttribute("aria-label", "Boost start for " + nameOf(v));
    bs.addEventListener("change", () => {
      if (bs.value && v.postDate && bs.value <= v.postDate) { toast("A boost starts the day after posting at the earliest."); bs.value = effStart(v); return; }
      hold(v, { boostStart: !bs.value || bs.value === ms ? "" : bs.value });
    });
    const bhint = !v.postDate ? "Set a post date" : st === "running" ? "Running until " + fmtShort(boostEnd(v)) : !boostOpen(v) ? "Ended " + fmtShort(boostEnd(v)) : (effStart(v) === ms ? "Day after posting" : "Held back");
    g.appendChild(lab("Boost starts", bs, el("span", { class: "hint t-muted", text: bhint })));
    g.appendChild(lab("Boost days", inputOf(v, "boostDays", "number", { label: "Boost days", disabled: !canB })));
    if (money) {
      const p = planFor(v);
      g.appendChild(el("div", { class: "fld" }, ["Plan for this reel", el("span", { class: "val", text: kes(p.perVideo) + " · " + kes(p.perDay) + "/day" })]));
      g.appendChild(el("div", { class: "fld" }, ["Instagram per day", el("span", { class: "val", text: kes(p.ig) })]));
      g.appendChild(el("div", { class: "fld" }, ["TikTok per day", el("span", { class: "val", text: mixText(p.mix.items) + " · " + kes(p.tt) })]));
      const canS = (isAdmin() || isPoster()) && (st === "awaiting" || st === "submitted");
      const mk = (key: "spentIG" | "spentTT", label: string) => {
        const i = el("input", { type: "number", min: "0", step: "any" });
        const cur = num(v[key]);
        i.value = v.submittedAt || cur || held[v.id]?.[key] !== undefined ? String(cur) : ""; i.disabled = !canS;
        i.setAttribute("aria-label", label + " for " + nameOf(v));
        i.addEventListener("change", () => { const o: Record<string, unknown> = {}; o[key] = i.value === "" ? 0 : +i.value; hold(v, o); });
        return i;
      };
      const opens = st === "planned" || st === "running" ? "Opens " + fmtShort(ymd(addDays(pd(boostEnd(v)), 1))) + ", the day after the boost ends" : "";
      g.appendChild(lab("Spent on Instagram", mk("spentIG", "Spent on Instagram"), opens ? el("span", { class: "hint t-muted", text: opens }) : null));
      g.appendChild(lab("Spent on TikTok", mk("spentTT", "Spent on TikTok")));
      const ss = spendStatus(v, p);
      g.appendChild(el("div", { class: "fld" }, ["Spent in total", el("span", { class: "val " + ss.c, text: ss.t })]));
      const note = el("input", { type: "text" }); note.value = v.spendNote || ""; note.disabled = !canS;
      note.setAttribute("aria-label", "Spend note for " + nameOf(v));
      note.addEventListener("change", () => hold(v, { spendNote: note.value }));
      g.appendChild(el("div", { class: "wide" }, [lab("Spend note", note)]));
      if (canS || v.submittedAt) {
        const tip = canS && st === "awaiting" ? "The boost has ended. Enter what was spent, then press Done to send it to a super admin to lock."
          : canS ? "Spend submitted " + fmtStamp(v.submittedAt || "") + ". You can still correct it and press Done until it's locked."
          : "Spend submitted " + fmtStamp(v.submittedAt || "") + ".";
        g.appendChild(el("div", { class: "wide hint t-muted", text: tip }));
      }
    }
    h.appendChild(g);
    if (isAdmin() && st !== "none") {
      const lr = el("div", { class: "lockrow" });
      if (st === "locked") {
        if (unlocking[v.id]) {
          const y = el("button", { class: "btn danger", type: "button", text: "Yes, unlock" }); y.addEventListener("click", () => unlockBoost(v));
          const no = el("button", { class: "btn", type: "button", text: "No" }); no.addEventListener("click", () => { delete unlocking[v.id]; renderAll(true); });
          lr.appendChild(el("span", { class: "t-red", text: "Unlocking lets the spend be changed. Are you sure?" })); lr.appendChild(y); lr.appendChild(no);
        } else {
          const u = el("button", { class: "btn", type: "button", text: "Unlock" }); u.addEventListener("click", () => { unlocking[v.id] = true; renderAll(true); }); lr.appendChild(u);
        }
      } else if (st === "submitted") {
        const lk = el("button", { class: "btn prim", type: "button", text: "Lock" }); lk.addEventListener("click", () => lockBoost(v));
        lr.appendChild(lk); lr.appendChild(el("span", { class: "hint t-muted", text: "Locking makes the spend final." }));
      } else if (st === "awaiting") {
        lr.appendChild(el("span", { class: "hint t-muted", text: "Waiting for the poster to submit spend." }));
      }
      if (lr.childNodes.length) h.appendChild(lr);
    }
    return h;
  }
  function itemBlock(orig: Item) {
    const v = viewOf(orig);
    const t = typeOf(v), st = boostState(v);
    const attn = ((isAdmin() || isPoster()) && st === "awaiting") || (isAdmin() && st === "submitted");
    const isOpen = !!openCards[v.id] || !!held[v.id];
    const box = el("div", { class: "item" + (t === "asset" ? " asset" : "") + (attn ? " attn" : "") + (isOpen ? " open" : ""), id: "row-" + v.id });
    // One-line summary: click to open or fold the card.
    const w0 = warnFor(v);
    const when = t === "asset" ? (effDue(v) ? "Due " + fmt(effDue(v)) : "No due date") : (v.postDate ? "Posts " + fmt(v.postDate) : "No post date");
    const head = el("div", { class: "ihead isum", role: "button", tabindex: "0", "aria-expanded": isOpen ? "true" : "false", title: isOpen ? "Fold this card" : "Open this card to see and change it" }, [
      el("span", { class: "chev", "aria-hidden": "true", text: "›" }),
      el("span", { class: "nm", text: nameOf(v) }),
      el("span", { class: "ty" + (t === "asset" ? " asset" : ""), text: t === "reel" ? "Reel" : t === "intro" ? "Intro" : "Asset · internal" }),
      pill(v.stage || "Editing"),
      el("span", { class: "when", text: when }),
    ]);
    if (t === "asset") { const ds0 = dueStatus(v); if (ds0) head.appendChild(el("span", { class: "hint " + ds0.c, text: ds0.t })); }
    if (t === "reel") { const tg0 = stateTag(v, st); if (tg0) { tg0.style.setProperty("--s", "var(--se-" + v.series + ")"); head.appendChild(tg0); } }
    if (v.dateTBC) head.appendChild(el("span", { class: "tag tent", text: "Tentative" }));
    if (v.closeOk) head.appendChild(el("span", { class: "tag tent", title: "A super admin let this post sit next to another one", text: "Close to another post" }));
    { const oc = openComments(v.id).length; if (oc) head.appendChild(el("span", { class: "tag cmt", text: oc + (oc === 1 ? " comment" : " comments") })); }
    if (w0) head.appendChild(el("span", { class: "warnicon", title: w0, text: "⚠" }));
    if (v.changedAt) head.appendChild(el("span", { class: "chg", text: "Changed " + fmtStamp(v.changedAt) }));
    const toggle = () => { if (held[v.id] && openCards[v.id]) { toast("Press Done or Cancel first."); return; } openCards[v.id] = !box.classList.contains("open"); box.classList.toggle("open", openCards[v.id]); head.setAttribute("aria-expanded", openCards[v.id] ? "true" : "false"); };
    head.addEventListener("click", toggle);
    head.addEventListener("keydown", (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    box.appendChild(head);
    const body = el("div", { class: "ibody" });
    if (t !== "asset") {
      const badges = el("div", { class: "badges" });
      badges.appendChild(el("span", { class: "badge", text: "Post on: " + postOnText(v) }));
      if (t === "reel") {
        const posted = v.postedOn && v.postedOn.length ? v.postedOn : (seriesOf(v.series)?.postOn || []);
        const bo = boostOnText(v), notOn = posted.filter((p) => p !== bo);
        if (bo && notOn.length) badges.appendChild(el("span", { class: "badge warnb", text: "⚠ Boost on " + bo + " only, not " + notOn.map((p) => p.replace(/ page$/, "")).join(" or ") }));
        else badges.appendChild(el("span", { class: "badge", text: "Boost on: " + (bo || "not boosted") }));
      }
      badges.appendChild(el("span", { class: "where", text: t === "intro" ? "No collab" : v.collab ? "Collab: " + v.collab : "Collab: to confirm" }));
      body.appendChild(badges);
    }
    body.appendChild(el("div", { class: "halves" }, [editHalf(v), boostHalf(v)]));
    if (held[v.id]) box.classList.add("dirty");
    const dn = el("button", { class: "btn prim", type: "button", text: "Done" }); dn.addEventListener("click", () => doneItem(v.id));
    const cx = el("button", { class: "btn", type: "button", text: "Cancel" }); cx.addEventListener("click", () => cancelItem(v.id));
    const fx = el("div", { class: "effects", id: "fx-" + v.id }); if (held[v.id]) fillEffects(fx, v.id);
    const bar = el("div", { class: "donebar", id: "done-" + v.id }, [fx, el("span", { class: "t-muted", text: "Unsaved changes to " + nameOf(v) + "." }), dn, cx]);
    bar.hidden = !held[v.id];
    const doneBar = bar;
    if (w0) body.appendChild(el("div", { class: "warnline", text: "Warning: " + w0 }));
    if (isAdmin()) {
      const acts = el("div", { class: "lockrow" });
      if (isLocked(v)) acts.appendChild(el("span", { class: "hint t-muted", text: "Locked reels can't be deleted." }));
      else if (confirming[v.id]) {
        const y = el("button", { class: "btn danger", type: "button", text: "Yes, delete " + nameOf(v) }); y.addEventListener("click", () => removeItem(v.id));
        const n = el("button", { class: "btn", type: "button", text: "No" }); n.addEventListener("click", () => { delete confirming[v.id]; renderAll(true); });
        acts.appendChild(y); acts.appendChild(n);
      } else {
        const d = el("button", { class: "btn", type: "button", text: "Delete" }); d.setAttribute("aria-label", "Delete " + nameOf(v));
        d.addEventListener("click", () => {
          if (actualOf(v) > 0) { toast("This reel has spend entered, so it can't be deleted. Lock it instead."); return; }
          confirming[v.id] = true; renderAll(true);
        });
        acts.appendChild(d);
      }
      body.appendChild(acts);
    }
    box.appendChild(body);
    box.appendChild(doneBar);
    return box;
  }
  function renderSeries() {
    const root = $("series"); root.textContent = "";
    SERIES.forEach((s) => {
      const mine = videos.filter((v) => v.series === s.id).sort(byDate);
      const reels = mine.filter(isReel).length, intros = mine.filter((v) => typeOf(v) === "intro").length, assets = mine.filter((v) => typeOf(v) === "asset").length;
      const g = el("div", { class: "sgroup" }); g.style.setProperty("--s", "var(--se-" + s.id + ")");
      const acts = el("div", { class: "acts" });
      const di = el("input", { type: "date" }); di.value = (S.seriesDue && S.seriesDue[s.id]) || ""; di.setAttribute("aria-label", "All edits due by for " + s.name); di.disabled = !isAdmin();
      di.addEventListener("change", () => saveSettings((x) => { x.seriesDue = x.seriesDue || {}; x.seriesDue[s.id] = di.value; }));
      acts.appendChild(el("label", { class: "fld" }, ["All edits due by", di]));
      if (isAdmin()) {
        const a1 = el("button", { class: "btn", type: "button", text: "+ Add reel" }); a1.addEventListener("click", () => openAdd(s.id, "reel")); acts.appendChild(a1);
        if (!intros) { const a2 = el("button", { class: "btn", type: "button", text: "+ Add intro" }); a2.addEventListener("click", () => openAdd(s.id, "intro")); acts.appendChild(a2); }
        const a3 = el("button", { class: "btn", type: "button", text: "+ Add asset" }); a3.addEventListener("click", () => openAdd(s.id, "asset")); acts.appendChild(a3);
      }
      const anyOpen = mine.some((v) => openCards[v.id]);
      const fa = el("button", { class: "btn", type: "button", text: anyOpen ? "Fold all" : "Open all" });
      fa.addEventListener("click", () => { mine.forEach((v) => { if (anyOpen) { if (!held[v.id]) delete openCards[v.id]; } else openCards[v.id] = true; }); renderAll(true); });
      acts.appendChild(fa);
      const cnt = reels + (reels === 1 ? " reel" : " reels") + (intros ? " + intro" : "") + (assets ? " + " + assets + (assets === 1 ? " asset" : " assets") : "");
      g.appendChild(el("div", { class: "shead" }, [el("div", { class: "ti" }, [el("h2", { text: s.name + " · " + cnt }), el("span", { text: s.sub })]), acts]));
      if (s.id === "digital") {
        const lb = el("div", { class: "banner" });
        if (OWN.linkLive) lb.style.setProperty("--st-changes", "var(--green)");
        const lbx = el("div", { class: "linkbox" }, [OWN.linkLive ? "Onboarding link is live. Digital reels can be scheduled and posted." : "Onboarding link is not live yet. Digital reels can't be scheduled or posted until it is."]);
        if (isAdmin()) { const tb = el("button", { class: "btn", type: "button", text: OWN.linkLive ? "Mark as not live" : "Mark link as live" }); tb.addEventListener("click", () => setLinkLive(!OWN.linkLive)); lbx.appendChild(tb); }
        lb.appendChild(lbx); g.appendChild(lb);
      }
      const list = el("div", { class: "items" });
      const posts = mine.filter((v) => typeOf(v) !== "asset"), assetsOnly = mine.filter((v) => typeOf(v) === "asset");
      if (posts.length) {
        list.appendChild(el("div", { class: "subhead" }, [el("b", { text: "Reels" + (intros ? " and intro" : "") + " · by post date" }), el("span", { text: "Posted on social. Click one to open it. " + reels + (reels === 1 ? " reel" : " reels") + (intros ? " + intro" : "") }) ]));
        posts.forEach((v) => list.appendChild(itemBlock(v)));
      }
      if (assetsOnly.length) {
        list.appendChild(el("div", { class: "subhead asset" }, [el("b", { text: "Assets" + " · by due date" }), el("span", { text: "Internal pieces that go inside the reels. Never posted on their own. Approved by Village." })]));
        assetsOnly.forEach((v) => list.appendChild(itemBlock(v)));
      }
      if (!mine.length) list.appendChild(el("div", { class: "item empty", text: "Nothing here yet." }));
      g.appendChild(list); root.appendChild(g);
    });
  }

  // ---------------------------------------------------------------------------
  // Alerts and video review
  // ---------------------------------------------------------------------------
  function renderAlerts() {
    const sec = $("alerts"), box = $("alertlist"); if (!sec) return;
    box.textContent = "";
    const list = alerts();
    sec.hidden = !role || !list.length;
    if (!list.length) return;
    $("alerts-sub").textContent = list.length + (list.length === 1 ? " new update" : " new updates") + " since you last looked. Open one, or mark them seen.";
    const all = $("alerts-all"); all.onclick = () => markSeen(list.map((e) => e.id));
    list.slice(0, 40).forEach((e) => {
      const v = videos.find((x) => x.id === e.item_id)!;
      const t = el("span", { class: "t" }, [sdot(v.series), el("span", { text: nameOf(v) })]);
      if (typeOf(v) === "asset") t.appendChild(el("span", { class: "tag tent", text: "Asset" }));
      const acts = el("span", { class: "todoacts" });
      const review = e.kind === "review_ready" || e.kind === "comment_added" || !isCrew();
      const op = el("button", { class: "btn" + (e.kind === "review_ready" ? " prim" : ""), type: "button", text: review ? "Review" : "Open" }); op.addEventListener("click", () => openAlert(e));
      const ok = el("button", { class: "btn", type: "button", text: "Seen", "aria-label": "Mark this alert as seen" }); ok.addEventListener("click", () => markSeen([e.id]));
      acts.appendChild(op); acts.appendChild(ok);
      const by = e.actor_email ? " · " + personName(e.actor_email) : "";
      box.appendChild(el("div", { class: "nrow todo alert" + (e.kind === "review_ready" || e.kind === "spend_submitted" ? " hot" : "") }, [
        el("span", { class: "d", text: fmtShort(ymd(new Date(e.created_at))) }), t, acts,
        el("span", { class: "w" }, [alertText(e, v), el("span", { class: "t-muted", text: by + " · " + fmtStamp(e.created_at) })]),
      ]));
    });
  }
  function reviewable() {
    return videos.filter((v) => typeOf(v) !== "asset" && (v.reviewLink || commentsOf(v.id).length))
      .sort((a, b) => (rank(a.stage) >= 5 ? 1 : 0) - (rank(b.stage) >= 5 ? 1 : 0) || byDate(a, b));
  }
  function renderReviews() {
    const sec = $("reviews"), box = $("reviewlist"); if (!sec) return;
    if (!role) { sec.hidden = true; box.textContent = ""; for (const k in rvBlocks) delete rvBlocks[k]; return; }
    const list = reviewable();
    sec.hidden = !list.length && role !== "sbm";
    $("reviews-sub").textContent = role === "sbm" ? "Videos from the editor. Watch each one and leave your comments. Everyone on the team sees them."
      : isEditor() ? "Your review links and what people said. Mark a comment addressed once you've dealt with it and it goes away."
      : "Review links from the editor and everyone's comments. The editor or a super admin marks comments addressed.";
    const empty = $("reviewempty"); empty.hidden = !!list.length;
    const want = list.map((v) => v.id);
    Array.from(box.children).forEach((ch: any) => { if (want.indexOf(ch.dataset.id) < 0) { box.removeChild(ch); delete rvBlocks[ch.dataset.id]; } });
    list.forEach((v, i) => {
      let b = rvBlocks[v.id];
      if (!b) {
        const bx = el("div", { class: "rv item", id: "rv-" + v.id }); bx.dataset.id = v.id;
        b = rvBlocks[v.id] = { box: bx, head: el("div"), frame: el("div", { class: "rvframe" }), rest: el("div", { class: "rvrest" }), url: "" };
        bx.appendChild(b.head); bx.appendChild(b.frame); bx.appendChild(b.rest);
      }
      fillReview(b, v);
      if (box.children[i] !== b.box) box.insertBefore(b.box, box.children[i] || null);
    });
  }
  function fillReview(b: { box: any; head: any; frame: any; rest: any; url: string }, v: Item) {
    const open = !!openReviews[v.id], oc = openComments(v.id), all = commentsOf(v.id), done = all.filter((c) => c.addressed_at);
    const versions = reviewLinks.filter((r) => r.item_id === v.id);
    b.box.classList.toggle("open", open);
    const head = el("button", { class: "ihead isum rvhead", type: "button", "aria-expanded": open ? "true" : "false" }, [
      el("span", { class: "chev", "aria-hidden": "true", text: "›" }),
      el("span", { class: "nm", text: nameOf(v) }),
      pill(v.stage || "Editing"),
      el("span", { class: "when", text: v.postDate ? "Posts " + fmt(v.postDate) : "No post date" }),
    ]);
    if (versions.length > 1) head.appendChild(el("span", { class: "tag tent", text: "Version " + versions.length }));
    head.appendChild(el("span", { class: "tag cmt" + (oc.length ? "" : " none"), text: oc.length ? oc.length + (oc.length === 1 ? " open comment" : " open comments") : "No open comments" }));
    head.addEventListener("click", () => { openReviews[v.id] = !open; renderReviews(); });
    b.head.replaceWith(head); b.head = head;
    // The video player is kept between updates so it doesn't restart.
    const embed = open && v.reviewLink ? driveEmbed(v.reviewLink) : "";
    if (embed !== b.url) {
      b.frame.textContent = ""; b.url = embed;
      if (embed) b.frame.appendChild(el("iframe", { src: embed, title: "Review video for " + nameOf(v), allow: "autoplay; fullscreen", allowfullscreen: "true", loading: "lazy" }));
    }
    b.frame.hidden = !embed;
    const r = b.rest; r.textContent = ""; r.hidden = !open;
    if (!open) return;
    const links = el("div", { class: "rvlinks" });
    if (v.reviewLink) {
      links.appendChild(linkEl(v.reviewLink, "Open in Google Drive ↗"));
      if (!embed) links.appendChild(el("span", { class: "hint t-muted", text: "This link can't play here. Open it in Google Drive." }));
    } else links.appendChild(el("span", { class: "t-muted", text: "No review link yet." }));
    if (versions.length > 1) {
      const vl = el("span", { class: "hint t-muted" }, ["Earlier versions: "]);
      versions.slice(0, -1).forEach((x, i) => { if (i) vl.appendChild(document.createTextNode(", ")); vl.appendChild(linkEl(x.url, "v" + (i + 1) + " (" + fmtShort(ymd(new Date(x.added_at))) + ")")); });
      links.appendChild(vl);
    }
    if (isCrew() && isReel(v)) {
      const m = missing(v);
      links.appendChild(el("span", { class: "hint " + (m.length && !isApproved(v) ? "t-amber" : "t-green"), text: isApproved(v) ? "Approved" : m.length ? "Waiting on " + m.join(" and ") + " to approve" : "" }));
      if (isAdmin() && !isApproved(v)) { const ap = el("button", { class: "btn", type: "button", text: "Tick approvals in the card" }); ap.addEventListener("click", () => jump(v)); links.appendChild(ap); }
    }
    if (isPoster() && v.releaseLink) links.appendChild(linkEl(v.releaseLink, "Release-ready video ↗"));
    r.appendChild(links);
    // Comments
    const canAddress = isEditor() || isAdmin();
    const cl = el("div", { class: "cmts" });
    const cmt = (c: any) => {
      const meta = el("div", { class: "cmeta" }, [el("b", { text: personName(c.author_email) }), el("span", { class: "t-muted", text: (ROLE_NAME[c.author_role as Role] || "") + " · " + fmtStamp(c.created_at) })]);
      if (c.video_time) meta.appendChild(el("span", { class: "tag tent", text: "at " + c.video_time }));
      if (c.link_url && v.reviewLink && c.link_url !== v.reviewLink) meta.appendChild(el("span", { class: "tag tent", text: "On an earlier version" }));
      const row = el("div", { class: "cmt" + (c.addressed_at ? " done" : "") }, [meta, el("p", { class: "cbody", text: c.body })]);
      if (c.addressed_at) row.appendChild(el("span", { class: "hint t-green", text: "✓ Addressed by " + personName(c.addressed_by) + " · " + fmtStamp(c.addressed_at) }));
      if (canAddress) {
        const bt = el("button", { class: "btn" + (c.addressed_at ? "" : " prim"), type: "button", text: c.addressed_at ? "Reopen" : "Mark addressed" });
        bt.addEventListener("click", () => setAddressed(c, !c.addressed_at)); row.appendChild(bt);
      }
      return row;
    };
    if (!oc.length) cl.appendChild(el("div", { class: "empty", text: all.length ? "Every comment has been addressed. ✓" : "No comments yet." }));
    oc.forEach((c) => cl.appendChild(cmt(c)));
    if (done.length) {
      const sh = el("button", { class: "btn linkish", type: "button", text: showAddressed[v.id] ? "Hide addressed comments" : "Show " + done.length + " addressed " + (done.length === 1 ? "comment" : "comments") });
      sh.addEventListener("click", () => { showAddressed[v.id] = !showAddressed[v.id]; renderReviews(); });
      cl.appendChild(sh);
      if (showAddressed[v.id]) done.forEach((c) => cl.appendChild(cmt(c)));
    }
    r.appendChild(el("h4", { class: "rvh", text: "Comments" }));
    r.appendChild(cl);
    // New comment
    const dr = commentDraft[v.id] || (commentDraft[v.id] = { body: "", time: "" });
    const ta = el("textarea", { rows: "3", maxlength: "4000", placeholder: "What should change? e.g. “The logo at the end is too small.”", "aria-label": "Your comment on " + nameOf(v) });
    ta.value = dr.body; ta.addEventListener("input", () => { dr.body = ta.value; });
    const tm = el("input", { type: "text", maxlength: "20", placeholder: "0:42", "aria-label": "Time in the video (optional)" });
    tm.value = dr.time; tm.addEventListener("input", () => { dr.time = tm.value; });
    const post = el("button", { class: "btn prim", type: "submit", text: "Post comment" });
    const form = el("form", { class: "cform" }, [
      el("label", { class: "fld wide" }, ["Add a comment (shows your name)", ta]),
      el("div", { class: "row" }, [el("label", { class: "fld" }, ["Time in the video (optional)", tm]), post]),
    ]);
    form.addEventListener("submit", (e: Event) => { e.preventDefault(); post.disabled = true; addComment(v, ta.value, tm.value); setTimeout(() => { post.disabled = false; }, 1500); });
    r.appendChild(form);
  }

  // ---------------------------------------------------------------------------
  // Layout per role
  // ---------------------------------------------------------------------------
  function layout() {
    $("testbar").hidden = APP_ENV === "live";
    $("tiles").hidden = !role;
    $("todo").hidden = !isCrew();
    $("lists").hidden = !role;
    $("due-panel").hidden = !isCrew();
    $("next-panel").hidden = !role;
    $("budget").hidden = !seesMoney();
    $("series").hidden = !isCrew();
    $("intro").textContent = role
      ? "Every reel, intro and asset from December to February: when the edit is due, who has to approve it, when it posts, and how the KES 240,000 boost pool is being used. Changes save for everyone."
      : "When each reel posts and when its boost runs, December to February.";
  }
  function typing() {
    const a = document.activeElement as HTMLElement | null;
    return !!a && (a.tagName === "INPUT" || a.tagName === "SELECT" || a.tagName === "TEXTAREA") && ($("series").contains(a) || $("budget").contains(a) || $("reviews").contains(a));
  }
  function renderAll(force?: boolean) {
    if (disposed) return;
    if (!force && typing()) { pending = true; return; }
    pending = false; cache = {};
    if (role) { renderTiles(); renderNext(); renderAlerts(); }
    renderUndo();
    renderReviews();
    if (isCrew()) { renderDue(); renderTodo(); }
    renderCalendar();
    if (seesMoney()) renderBudget();
    if (isCrew()) renderSeries();
  }
  const onFocusOut = () => { if (pending) setTimeout(() => renderAll(), 150); };
  const onVisible = () => { if (document.visibilityState === "visible" && sb) loadAll(); };

  // ---------------------------------------------------------------------------
  // Sign in, sign out, password reset, team
  // ---------------------------------------------------------------------------
  function renderAuthBar() {
    const b = $("authbar"); b.textContent = "";
    if (!sb) return;
    if (!user || !role) {
      if (loginMode !== "login") { const si = el("button", { class: "btn prim", type: "button", text: "Team sign in" }); si.addEventListener("click", () => { loginMode = "login"; renderLogin(); renderAuthBar(); }); b.appendChild(si); }
      return;
    }
    b.appendChild(el("span", { class: "who", text: user.email || "" }));
    b.appendChild(el("span", { class: "rolepill", text: ROLE_NAME[role] }));
    if (isAdmin()) { const tb = el("button", { class: "btn", type: "button", text: teamOpen ? "Close team" : "Team" }); tb.addEventListener("click", () => { teamOpen = !teamOpen; renderTeam(); renderAuthBar(); }); b.appendChild(tb); }
    const so = el("button", { class: "btn", type: "button", text: "Sign out" }); so.addEventListener("click", () => { sb.auth.signOut(); }); b.appendChild(so);
  }
  const EYE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7a10.6 10.6 0 0 0 5.4-1.4"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  // A password box with an eye button that shows or hides what was typed.
  function pwField(label: string, attrs: Record<string, string>) {
    const input = el("input", { type: "password", required: "required", ...attrs });
    const eye = el("button", { class: "eye", type: "button", "aria-label": "Show password", "aria-pressed": "false" });
    eye.innerHTML = EYE;
    eye.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      eye.innerHTML = show ? EYE_OFF : EYE;
      eye.setAttribute("aria-label", show ? "Hide password" : "Show password");
      eye.setAttribute("aria-pressed", show ? "true" : "false");
      input.focus();
    });
    return { input, field: el("label", { class: "fld" }, [label, el("span", { class: "pwwrap" }, [input, eye])]) };
  }
  function closeLogin() { if (loginMode === "recover") return; loginMode = ""; renderLogin(); renderAuthBar(); }
  const onLoginKey = (e: KeyboardEvent) => { if (e.key === "Escape" && loginMode) closeLogin(); };

  function renderLogin(msg?: string, kind?: "err" | "ok") {
    const box = $("login");
    if (!sb || !loginMode) { box.hidden = true; box.textContent = ""; return; }
    box.hidden = false; box.textContent = "";
    const w = el("div", { class: "pad authbox panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "login-h" });
    if (loginMode === "login") {
      const x = el("button", { class: "closex", type: "button", "aria-label": "Close", text: "×" });
      x.addEventListener("click", closeLogin); w.appendChild(x);
    }
    box.onclick = (e: MouseEvent) => { if (e.target === box) closeLogin(); };
    const m = el("div", { class: "authmsg" + (kind ? " " + kind : ""), role: "status", text: msg || "" });
    const say = (text: string, k?: "err" | "ok") => { m.className = "authmsg" + (k ? " " + k : ""); m.textContent = text; };
    if (loginMode === "login") {
      w.appendChild(el("h2", { class: "sec-h", id: "login-h", text: "Team sign in" }));
      w.appendChild(el("p", { class: "sub", text: "For Village, the editors, the poster and SBM. Everyone else sees the calendar only." }));
      const em = el("input", { type: "email", autocomplete: "username", required: "required" });
      const pwf = pwField("Password", { autocomplete: "current-password" }), pw = pwf.input;
      const go = el("button", { class: "btn prim", type: "submit", text: "Sign in" });
      const cancel = el("button", { class: "btn", type: "button", text: "Cancel" });
      const forgot = el("button", { class: "linkbtn", type: "button", text: "Forgot password?" });
      const f = el("form", null, [el("label", { class: "fld" }, ["Email", em]), pwf.field, el("div", { class: "row" }, [go, cancel, forgot]), m]);
      f.addEventListener("submit", (e: Event) => {
        e.preventDefault(); say("Signing in…"); go.disabled = true;
        sb.auth.signInWithPassword({ email: em.value.trim(), password: pw.value }).then(({ error }) => {
          go.disabled = false;
          if (error) say(/invalid login/i.test(error.message) ? "That email and password don't match. Check them and try again." : error.message, "err");
          else { loginMode = ""; renderLogin(); }
        });
      });
      cancel.addEventListener("click", () => { loginMode = ""; renderLogin(); renderAuthBar(); });
      forgot.addEventListener("click", () => {
        const e = em.value.trim();
        if (!e) { say("Type your email above first, then press Forgot password.", "err"); em.focus(); return; }
        sb.auth.resetPasswordForEmail(e, { redirectTo: window.location.origin + "/" }).then(({ error }) => {
          if (error) say(error.message, "err"); else say("If that email is on the team, a reset link is on its way. Check your inbox.", "ok");
        });
      });
      w.appendChild(f); box.appendChild(w); em.focus();
    } else {
      w.appendChild(el("h2", { class: "sec-h", id: "login-h", text: "Set a new password" }));
      const f1 = pwField("New password (at least 6 characters)", { autocomplete: "new-password", minlength: "6" }), p1 = f1.input;
      const f2 = pwField("Type it again", { autocomplete: "new-password", minlength: "6" }), p2 = f2.input;
      const go = el("button", { class: "btn prim", type: "submit", text: "Save password" });
      const f = el("form", null, [f1.field, f2.field, el("div", { class: "row" }, [go]), m]);
      f.addEventListener("submit", (e: Event) => {
        e.preventDefault();
        if (p1.value.length < 6) { say("Use at least 6 characters.", "err"); return; }
        if (p1.value !== p2.value) { say("The two passwords don't match.", "err"); return; }
        go.disabled = true;
        sb.auth.updateUser({ password: p1.value }).then(({ error }) => {
          go.disabled = false;
          if (error) { say(error.message, "err"); return; }
          say("Password changed. You're signed in.", "ok");
          setTimeout(() => { loginMode = ""; renderLogin(); }, 2500);
        });
      });
      w.appendChild(f); box.appendChild(w); p1.focus();
    }
  }
  function renderTeam() {
    const box = $("team");
    if (!sb || !isAdmin() || !teamOpen) { box.hidden = true; box.textContent = ""; return; }
    box.hidden = false; box.textContent = "";
    const w = el("div", { class: "pad" });
    w.appendChild(el("h2", { class: "sec-h", id: "team-h", text: "Team" }));
    w.appendChild(el("p", { class: "sub", text: "Who can sign in and what they can do. Adding someone here gives them a role. They also need a login: in Supabase, open Authentication → Users → Add user → Create new user, type their email and their group's password, and tick Auto confirm user." }));
    const list = el("div", { text: "Loading…" }); w.appendChild(list);
    const em = el("input", { type: "email", placeholder: "name@example.com" });
    const rs = el("select"); (["superadmin", "poster", "editor", "sbm"] as Role[]).forEach((r) => rs.appendChild(el("option", { value: r, text: ROLE_NAME[r] })));
    rs.value = "sbm";
    const add = el("button", { class: "btn prim", type: "button", text: "Add" });
    add.addEventListener("click", () => {
      const e = em.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { toast("Type a full email address."); return; }
      Promise.resolve(sb.from("profiles").insert({ email: e, role: rs.value })).then((r) => { if (r.error) toast(r.error.code === "23505" ? "That email is already on the team." : friendly(r.error)); else { toast(e + " added as " + ROLE_NAME[rs.value as Role] + "."); renderTeam(); } });
    });
    w.appendChild(el("div", { class: "addrow" }, [el("label", { class: "fld" }, ["Email", em]), el("label", { class: "fld" }, ["Role", rs]), add]));
    box.appendChild(w);
    const removing: Record<string, boolean> = {};
    Promise.resolve(sb.from("profiles").select("email,role,user_id")).then((r) => {
      if (r.error) { list.textContent = friendly(r.error); return; }
      const order: Record<string, number> = { superadmin: 0, poster: 1, editor: 2, sbm: 3 };
      const rows = (r.data || []).sort((a: any, b: any) => (order[a.role] - order[b.role]) || a.email.localeCompare(b.email));
      const draw = () => {
        list.textContent = "";
        const sc = el("div", { class: "bscroll" }), tb = el("table", { class: "btable ttable" });
        const hr = el("tr"); ["Email", "Role", "Login", ""].forEach((h) => hr.appendChild(el("th", { text: h })));
        tb.appendChild(el("thead", null, [hr]));
        const body = el("tbody");
        rows.forEach((p: any) => {
          const sel = el("select"); (["superadmin", "poster", "editor", "sbm"] as Role[]).forEach((x) => sel.appendChild(el("option", { value: x, text: ROLE_NAME[x] })));
          sel.value = p.role; sel.setAttribute("aria-label", "Role for " + p.email);
          sel.addEventListener("change", () => {
            Promise.resolve(sb.from("profiles").update({ role: sel.value }).eq("email", p.email).select("email")).then((x) => {
              if (x.error || !x.data || !x.data.length) { toast(friendly(x.error)); sel.value = p.role; } else { p.role = sel.value; toast(p.email + " is now " + ROLE_NAME[p.role as Role] + "."); }
            });
          });
          const act = el("td");
          if (removing[p.email]) {
            const y = el("button", { class: "btn danger", type: "button", text: "Yes, remove" });
            y.addEventListener("click", () => {
              Promise.resolve(sb.from("profiles").delete().eq("email", p.email).select("email")).then((x) => {
                if (x.error || !x.data || !x.data.length) toast(friendly(x.error)); else toast(p.email + " removed. Also delete their login in Supabase → Authentication → Users.");
                renderTeam();
              });
            });
            const n = el("button", { class: "btn", type: "button", text: "No" }); n.addEventListener("click", () => { delete removing[p.email]; draw(); });
            act.appendChild(y); act.appendChild(document.createTextNode(" ")); act.appendChild(n);
          } else {
            const rm = el("button", { class: "btn", type: "button", text: "Remove" }); rm.addEventListener("click", () => { removing[p.email] = true; draw(); });
            act.appendChild(rm);
          }
          const tr = el("tr");
          tr.appendChild(el("td", { text: p.email })); tr.appendChild(el("td", null, [sel]));
          tr.appendChild(el("td", { class: p.user_id ? "t-green" : "t-red", text: p.user_id ? "Yes" : "Not created yet" }));
          tr.appendChild(act); body.appendChild(tr);
        });
        tb.appendChild(body); sc.appendChild(tb); list.appendChild(sc);
      };
      draw();
    });
  }
  function afterRole() {
    if (disposed) return;
    loaded = false; held = {}; confirming = {}; unlocking = {}; pausePrompt = {}; shiftPrompt = {}; shiftPlan = {}; closePrompt = {}; unlockAlso = {}; undoInfo = null;
    if (!isAdmin()) teamOpen = false;
    layout(); renderAuthBar(); renderTeam(); setStatus(); subscribe(); loadAll(); renderAll(true);
  }
  function applySession(session: any) {
    if (disposed || !sb) return;
    user = session ? session.user : null;
    if (!user) { role = null; afterRole(); return; }
    Promise.resolve(sb.rpc("my_role")).then((r) => {
      if (disposed) return;
      const rl = (r.data as Role | null) || null;
      if (!rl) {
        role = null; user = null; loginMode = "login";
        sb.auth.signOut();
        renderLogin("This account isn't on the team list. Ask Village to add you.", "err");
        afterRole(); return;
      }
      role = rl; afterRole();
    });
  }

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------
  layout(); renderAll(true);
  document.addEventListener("focusout", onFocusOut);
  document.addEventListener("visibilitychange", onVisible);
  document.addEventListener("keydown", onLoginKey);
  document.addEventListener("keydown", onDialogKey);
  window.addEventListener("beforeunload", onLeave);
  let authSub: { unsubscribe: () => void } | null = null;
  if (!configured || !sb) {
    setStatus("The site isn't set up yet: the Supabase settings are missing.");
  } else {
    let lastUid: string | null | undefined = undefined;
    const { data } = sb.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") { loginMode = "recover"; setTimeout(() => renderLogin(), 0); }
      const uid = session && session.user ? session.user.id : null;
      if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") { if (session) user = session.user; if (uid === lastUid) return; }
      if (uid === lastUid && event !== "INITIAL_SESSION") return;
      lastUid = uid;
      // Supabase advises not calling it from inside this callback, so defer.
      setTimeout(() => applySession(session), 0);
    });
    authSub = data.subscription;
  }

  return () => {
    disposed = true;
    document.removeEventListener("focusout", onFocusOut);
    document.removeEventListener("visibilitychange", onVisible);
    document.removeEventListener("keydown", onLoginKey);
    document.removeEventListener("keydown", onDialogKey);
    window.removeEventListener("beforeunload", onLeave);
    clearInterval(pollTimer); clearTimeout(toastTimer); clearTimeout(undoTimer);
    const ub = $("undobar"); if (ub) ub.remove(); document.body.classList.remove("hasundo");
    Object.keys(reloadTimers).forEach((k) => clearTimeout(reloadTimers[k]));
    if (authSub) authSub.unsubscribe();
    if (channel && sb) sb.removeChannel(channel);
  };
}
