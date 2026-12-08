// Supabase client and the one place where camelCase (code) meets snake_case (database).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Next.js inlines NEXT_PUBLIC_* at build time, so these must be written out literally.
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

// Anything other than an explicit "live" shows the TEST bar: the safe default.
export const APP_ENV: "live" | "test" = process.env.NEXT_PUBLIC_APP_ENV === "live" ? "live" : "test";
export const configured = !!(URL && KEY);

let client: SupabaseClient | null = null;
export function getSupabase(): SupabaseClient | null {
  if (!configured) return null;
  if (!client) {
    client = createClient(URL!, KEY!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }
  return client;
}

export type Item = {
  id: string;
  series: string;
  type: string;
  title: string;
  postDate: string;
  editDue: string;
  dateTBC: boolean;
  dateLocked: boolean;
  neededFor: string;
  reviewLink: string;
  releaseLink: string;
  closeOk: boolean;
  postedOn: string[];
  boostedOn: string;
  collab: string;
  stage: string;
  waiting: string;
  approvals: Record<string, boolean>;
  boostStart: string;
  boostDays: number;
  notes: string;
  changedAt: string;
  // merged in from the spend table
  spentIG: number;
  spentTT: number;
  spendNote: string;
  submittedAt: string | null;
};

const ITEM_COLS: Record<string, string> = {
  id: "id", series: "series", type: "type", title: "title",
  postDate: "post_date", editDue: "edit_due", dateTBC: "date_tbc", dateLocked: "date_locked", neededFor: "needed_for", reviewLink: "review_link", releaseLink: "release_link", closeOk: "close_ok",
  postedOn: "posted_on", boostedOn: "boosted_on", collab: "collab",
  stage: "stage", waiting: "waiting", approvals: "approvals",
  boostStart: "boost_start", boostDays: "boost_days", notes: "notes", changedAt: "changed_at",
};
const DATE_KEYS: Record<string, true> = { postDate: true, editDue: true, boostStart: true };
const EMPTY: Record<string, unknown> = { postedOn: [], approvals: {}, boostDays: 0, dateTBC: false, dateLocked: false, closeOk: false };

export function itemToRow(obj: Record<string, unknown>): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  for (const k in obj) {
    const c = ITEM_COLS[k];
    if (!c) continue;
    let v = obj[k];
    if (DATE_KEYS[k] && !v) v = null;
    r[c] = v;
  }
  return r;
}

export function rowToItem(r: Record<string, unknown>): Item {
  const o: Record<string, unknown> = {};
  for (const k in ITEM_COLS) {
    let v = r[ITEM_COLS[k]];
    if (v === undefined) continue;
    if (v === null) v = k in EMPTY ? EMPTY[k] : "";
    o[k] = v;
  }
  return o as Item;
}

export type Settings = {
  pool: number;
  ttPct: number;
  maxLive: number;
  shares: Record<string, number>;
  seriesDue: Record<string, string>;
  pause: string[];
  pauseExempt: string[];
  noPostDays: string[];
  linkLive: boolean;
};

export function rowToSettings(r: Record<string, any> | null): Partial<Settings> | null {
  if (!r) return null;
  return {
    pool: r.pool, ttPct: r.tt_pct, maxLive: r.max_live, shares: r.shares, seriesDue: r.series_due,
    pause: r.pause, pauseExempt: r.pause_exempt, noPostDays: r.no_post_days, linkLive: r.link_live,
  };
}

export function settingsToRow(s: Settings): Record<string, unknown> {
  return { pool: s.pool, tt_pct: s.ttPct, max_live: s.maxLive, shares: s.shares, series_due: s.seriesDue };
}
