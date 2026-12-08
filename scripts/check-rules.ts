// Checks that the security rules hold outside the website, using only the public key.
// Tries forbidden things as a visitor, then (if you type their passwords) as editor, poster and SBM.
// Every forbidden action must be refused. Allowed edits it makes are put back straight away.
//
//   npm run check-rules            (TEST)
//   npm run check-rules -- --live  (LIVE; read-only checks unless you type passwords)
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const P = {
  test: { url: "https://wslycfxrwcxtnbdlurzv.supabase.co", key: "sb_publishable_buETVkDl3YNHkfsdKjXK1A_BRns6R6Z" },
  live: { url: "https://vteamfdwbhwgkdxzzsgn.supabase.co", key: "sb_publishable_2PVQVKKAHMtLcZx-ZeWz-g_Vos8qzLC" },
};
const target = process.argv.includes("--live") ? "live" : "test";
const { url, key } = P[target];

let pass = 0, failed = 0;
function report(ok: boolean, label: string, detail = "") {
  if (ok) pass++; else failed++;
  console.log(`  ${ok ? "✓" : "✗ FAIL"}  ${label}${detail ? "  (" + detail + ")" : ""}`);
}
const client = () => createClient(url, key, { auth: { persistSession: false } });

// A write is "refused" if it errors or touches no rows.
async function refused(label: string, p: PromiseLike<{ data: any; error: any }>) {
  const { data, error } = await p;
  const ok = !!error || !data || (Array.isArray(data) && data.length === 0);
  report(ok, label, error ? error.message : ok ? "no rows changed" : "IT WENT THROUGH");
}
async function noRows(label: string, p: PromiseLike<{ data: any; error: any }>) {
  const { data, error } = await p;
  const ok = !!error || !data || data.length === 0;
  report(ok, label, error ? error.message : ok ? "nothing visible" : `${data.length} rows visible`);
}

function askHidden(q: string): Promise<string> {
  return new Promise((res) => {
    const stdin = process.stdin;
    process.stdout.write(q);
    if (!stdin.isTTY) { let buf = ""; stdin.on("data", (d) => (buf += d)); stdin.on("end", () => res(buf.trim())); return; }
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding("utf8");
    let s = "";
    const on = (ch: string) => {
      if (ch === "\r" || ch === "\n") { stdin.setRawMode(false); stdin.pause(); stdin.off("data", on); process.stdout.write("\n"); res(s); }
      else if (ch === "\u0003") process.exit(1);
      else if (ch === "\u007f") s = s.slice(0, -1);
      else s += ch;
    };
    stdin.on("data", on);
  });
}

async function signIn(email: string): Promise<SupabaseClient | null> {
  const pw = await askHidden(`Password for ${email} (Enter to skip): `);
  if (!pw) return null;
  const c = client();
  const { error } = await c.auth.signInWithPassword({ email, password: pw });
  if (error) { console.log("  Could not sign in: " + error.message); return null; }
  return c;
}

async function firstReel(c: SupabaseClient, filter?: (r: any) => boolean) {
  const { data } = await c.from("items").select("*").eq("type", "reel").order("post_date");
  return (data || []).find(filter || (() => true));
}

async function main() {
  console.log(`\nChecking the rules on ${target.toUpperCase()} (${url})\n`);

  console.log("Visitor (not logged in)");
  const anon = client();
  const cal = await anon.from("public_calendar").select("*");
  report(!cal.error && (cal.data || []).length > 0, "can read the public calendar", cal.error?.message || `${cal.data?.length} rows`);
  const cols = Object.keys((cal.data || [])[0] || {});
  report(!cols.some((c) => ["notes", "stage", "approvals", "waiting"].includes(c)), "public calendar has no notes, stages or approvers", cols.join(", "));
  await noRows("can't read items", anon.from("items").select("id"));
  await noRows("can't read spend", anon.from("spend").select("item_id"));
  await noRows("can't read locks", anon.from("locks").select("item_id"));
  await noRows("can't read settings (money)", anon.from("settings").select("pool"));
  await noRows("can't read the team list", anon.from("profiles").select("email"));
  await refused("can't change an item", anon.from("items").update({ notes: "hacked" }).eq("id", "zeal-2").select("id"));
  await refused("can't tick an approval", anon.from("items").update({ approvals: { SBM: true } }).eq("id", "zeal-2").select("id"));
  await refused("can't add spend", anon.from("spend").insert({ item_id: "zeal-1", spent_ig: 1 }).select("item_id"));
  await refused("can't lock", anon.from("locks").insert({ item_id: "zeal-1" }).select("item_id"));
  await refused("can't change settings", anon.from("settings").update({ pool: 1 }).eq("id", 1).select("id"));
  await refused("can't add to the team", anon.from("profiles").insert({ email: "x@example.com", role: "superadmin" }).select("email"));

  if (target === "live") console.log("\n(On LIVE, only skip the next logins unless you mean to test there.)");

  console.log("\nEditor");
  const ed = await signIn("raphaelomumbo@gmail.com");
  if (ed) {
    const r = await firstReel(ed, (x) => x.stage === "Editing" || x.stage === "Ready for review" || x.stage === "Changes needed");
    await noRows("can't read spend", ed.from("spend").select("item_id"));
    if (r) {
      await refused("can't tick an approval", ed.from("items").update({ approvals: { ...r.approvals, SBM: true } }).eq("id", r.id).select("id"));
      await refused("can't set a stage to Approved", ed.from("items").update({ stage: "Approved" }).eq("id", r.id).select("id"));
      await refused("can't set a stage to Posted", ed.from("items").update({ stage: "Posted" }).eq("id", r.id).select("id"));
      await refused("can't change boost days", ed.from("items").update({ boost_days: 9 }).eq("id", r.id).select("id"));
      await refused("can't change the post date", ed.from("items").update({ post_date: "2027-02-20" }).eq("id", r.id).select("id"));
      const ok = await ed.from("items").update({ notes: r.notes + " ·check" }).eq("id", r.id).select("id");
      report(!ok.error && (ok.data || []).length === 1, "can change a note", ok.error?.message || "");
      await ed.from("items").update({ notes: r.notes }).eq("id", r.id);
    }
    await refused("can't lock", ed.from("locks").insert({ item_id: "zeal-1" }).select("item_id"));
    await refused("can't change settings", ed.from("settings").update({ pool: 1 }).eq("id", 1).select("id"));
    await refused("can't delete an item", ed.from("items").delete().eq("id", "zeal-4").select("id"));
  }

  console.log("\nPoster");
  const po = await signIn("danniella@villagecreativegroup.com");
  if (po) {
    const r = await firstReel(po, (x) => x.stage !== "Posted" && x.stage !== "Boosted");
    if (r) {
      await refused("can't tick an approval", po.from("items").update({ approvals: { ...r.approvals, SBM: true } }).eq("id", r.id).select("id"));
      await refused("can't change notes", po.from("items").update({ notes: "x" }).eq("id", r.id).select("id"));
      await refused("can't start a boost on the post day", po.from("items").update({ boost_start: r.post_date }).eq("id", r.id).select("id"));
      await refused("can't enter spend before a boost ends", po.from("spend").upsert({ item_id: r.id, spent_ig: 100 }).select("item_id"));
    }
    await refused("can't lock", po.from("locks").insert({ item_id: "zeal-1" }).select("item_id"));
    await refused("can't change settings", po.from("settings").update({ link_live: true }).eq("id", 1).select("id"));
  }

  console.log("\nSBM");
  const sbm = await signIn("charlene.kibenwa@sbmbank.co.ke");
  if (sbm) {
    const sp = await sbm.from("spend").select("item_id");
    report(!sp.error, "can read spend", sp.error?.message || "");
    await refused("can't change an item", sbm.from("items").update({ notes: "x" }).eq("id", "zeal-2").select("id"));
    await refused("can't add spend", sbm.from("spend").upsert({ item_id: "zeal-1", spent_ig: 1 }).select("item_id"));
    await refused("can't lock", sbm.from("locks").insert({ item_id: "zeal-1" }).select("item_id"));
  }

  console.log(`\n${failed ? "✗" : "✓"} ${pass} passed, ${failed} failed.\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
