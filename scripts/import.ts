// Loads data/tracker-data.json into a Supabase project, replacing items, spend and locks.
//
//   SUPABASE_SECRET_KEY=<paste-secret-key-here> npm run import-data            (TEST, the default)
//   SUPABASE_SECRET_KEY=<paste-secret-key-here> npm run import-data -- --live  (LIVE, asks first)
//
// The secret key bypasses security rules. Type it only in your own terminal. Never commit it.
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";

const PROJECTS = {
  test: "https://wslycfxrwcxtnbdlurzv.supabase.co",
  live: "https://vteamfdwbhwgkdxzzsgn.supabase.co",
} as const;

const target: keyof typeof PROJECTS = process.argv.includes("--live") ? "live" : "test";
const fileArg = process.argv.find((a) => a.startsWith("--file="));
const file = resolve(fileArg ? fileArg.slice(7) : "data/tracker-data.json");
const key = process.env.SUPABASE_SECRET_KEY;

function fail(msg: string): never { console.error("\n✗ " + msg + "\n"); process.exit(1); }
const orNull = (s: unknown) => (s ? String(s) : null);

async function main() {
  if (!key) fail("SUPABASE_SECRET_KEY isn't set. Run:\n  SUPABASE_SECRET_KEY=<paste-secret-key-here> npm run import-data" + (target === "live" ? " -- --live" : ""));
  const data = JSON.parse(readFileSync(file, "utf8"));
  const items: any[] = data.items || [];
  console.log(`Loading ${items.length} items from ${file}\ninto ${target.toUpperCase()} (${PROJECTS[target]}).`);
  console.log("This replaces every item, all spend and all locks there.");

  if (target === "live") {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const ans = await rl.question('Type LIVE to continue: ');
    rl.close();
    if (ans.trim() !== "LIVE") fail("Stopped. Nothing was changed.");
  }

  const sb = createClient(PROJECTS[target], key!, { auth: { persistSession: false } });

  // Once LIVE is in use, refuse to wipe it unless asked very explicitly.
  if (target === "live") {
    const { count, error } = await sb.from("items").select("id", { count: "exact", head: true });
    if (error) fail("couldn't check LIVE: " + error.message);
    if ((count || 0) > 0 && !process.argv.includes("--replace-live-data")) {
      fail(`LIVE already has ${count} items, so the import won't run there. It would replace the team's real work.\n  If you really mean to wipe LIVE and start again, add --replace-live-data.`);
    }
  }
  const step = async (label: string, p: PromiseLike<{ error: any }>) => {
    const { error } = await p;
    if (error) fail(label + ": " + error.message);
    console.log("  ✓ " + label);
  };

  await step("cleared locks", sb.from("locks").delete().neq("item_id", ""));
  await step("cleared spend", sb.from("spend").delete().neq("item_id", ""));
  await step("cleared items", sb.from("items").delete().neq("id", ""));

  const rows = items.map((v) => ({
    id: v.id, series: v.series, type: v.type === "video" ? "reel" : v.type || "reel", title: v.title || "",
    post_date: orNull(v.postDate), edit_due: orNull(v.editDue), date_tbc: !!v.dateTBC, date_locked: !!v.dateLocked, needed_for: v.neededFor || "",
    posted_on: v.postedOn || [], boosted_on: v.boostedOn || "", collab: v.collab || "",
    stage: v.stage || "Editing", waiting: v.waiting || "Editor", approvals: v.approvals || {},
    boost_start: orNull(v.boostStart), boost_days: +v.boostDays || 0, notes: v.notes || "",
    changed_at: v.changedAt || new Date().toISOString(),
  }));
  await step(`added ${rows.length} items`, sb.from("items").insert(rows));

  const spend = items.filter((v) => +v.spentIG || +v.spentTT || v.spendNote).map((v) => ({
    item_id: v.id, spent_ig: +v.spentIG || 0, spent_tt: +v.spentTT || 0, spend_note: v.spendNote || "",
  }));
  if (spend.length) await step(`added spend for ${spend.length} reels`, sb.from("spend").insert(spend));

  const locks = Object.entries((data.owner && data.owner.locks) || {}).map(([id, l]: [string, any]) => ({
    item_id: id, locked_at: l.at, plan: +l.plan || 0, spent: +l.spent || 0,
  }));
  if (locks.length) await step(`added ${locks.length} locks`, sb.from("locks").insert(locks));

  const s = data.settings || {};
  await step("saved settings", sb.from("settings").upsert({
    id: 1, pool: s.pool ?? 240000, tt_pct: s.ttPct ?? 40, max_live: s.maxLive ?? 2,
    shares: s.shares || {}, series_due: s.seriesDue || {},
    pause: s.pause || [], pause_exempt: s.pauseExempt || [], no_post_days: s.noPostDays || [],
    link_live: !!(data.owner && data.owner.linkLive), changed_at: new Date().toISOString(),
  }));

  const rf = await sb.rpc("reflow_schedule");
  if (rf.error) fail("schedule check: " + rf.error.message);
  console.log(`  ✓ schedule checked (one free day between posts): ${rf.data} moved`);

  console.log(`\nDone. ${target.toUpperCase()} now matches ${file}.\n`);
}

main().catch((e) => fail(e.message || String(e)));
