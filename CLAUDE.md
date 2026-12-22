# Ajuma × SBM reel tracker: context for Claude (and people)

Read this first. It replaces the chat history from the computer the project was built on.
Owner: Emmanuel Bachai (Village Creative), the super admin. Keep **Planned updates** (bottom) current.

> **Branches: the most important rule.**
> - All work happens on the **`test`** branch. Commit and push only to `test`.
> - **Never push or merge to `main` (the LIVE site) without asking Emmanuel first, every time.**
> - A fresh clone opens on `main`. Switch to `test` before changing anything: `git checkout test`.

## On a new computer
```
git clone <repo address>                # downloads every branch, including test
cd sbm-tracker
git checkout test                       # work here, never on main
npm install
cp .env.example .env.local              # points local dev at the TEST database
npm run dev                             # http://localhost:3000
```
Uploading to GitHub needs access to the TheVillageCreative account from that computer. Either:
- add a deploy key with write access (repo → Settings → Deploy keys), or
- use an HTTPS token made in that account.

## What it is
A tracker for Ajuma's reels for SBM Bank, December 2026 to February 2027. It covers when each reel's edit is due, who approves it, when it posts, its boost, and how a KES 240,000 boost pool is spent.
- 5 series: Zeal Scents (**5 reels**, not 4), SBM bank visits, Tommaso at Jua by Agar, Digital onboarding, Money Model. There are also intros and internal **assets** (credits, intros/outros that go inside reels, never posted).
- **Roles:**
  - public: calendar only
  - **SBM**: read-only calendar, coming up and money; reviews videos and comments
  - **editor**: edits, review and release links
  - **poster**: post dates, stages after approval, spend after a boost ends
  - **superadmin**: everything; the only role that adds/removes items, ticks approvals and locks spend

## Stack: never suggest Vite
- Next.js 15 App Router and TypeScript, hosted on Vercel. Supabase for Postgres, Auth (email + password only), RLS and Realtime.
- `app/page.tsx` is the shell. `lib/tracker.ts` is all logic and rendering (imperative DOM, started in `useEffect`). `lib/supabase.ts` is the client and the camelCase ↔ snake_case mapping.
- `supabase/migrations/NNN_*.sql` hold the tables, roles, rules (triggers), RLS, views and realtime. The **database enforces the rules**; the site only mirrors them.
- `data/tracker-data.json` is the real data. `scripts/import.ts` loads it (TEST by default).

## Environments: never mess up LIVE
| | LIVE | TEST (tester) |
|---|---|---|
| Git branch | `main` | `test` |
| Vercel | Production: https://sbm-tracker.vercel.app | Preview: https://sbm-tracker-git-test-the-village-creatives-projects.vercel.app (behind Vercel login) |
| Supabase project | `sbm-tracker` (ref `vteamfdwbhwgkdxzzsgn`) | `sbm-tracker-tester` (ref `wslycfxrwcxtnbdlurzv`) |
| `NEXT_PUBLIC_APP_ENV` | `live` | `test` (shows the yellow TEST bar) |

`.env.local` (not committed) points local dev at TEST. Copy `.env.example`.

## Rules for working on this
1. **Work on `test`.** Make changes locally and **push to `test` only when Emmanuel says so**. He batches many changes, then says build and push. The tester redeploys by itself after a push.
2. **Never push to `main`, merge into it, or change the LIVE Supabase (SQL, imports, settings) without asking Emmanuel first, every time.** A yes covers that one change only.
3. **Database changes go in a NEW numbered migration** (`008_…sql`, `009_…`). Never edit an old one. Emmanuel runs each new file by hand in the Supabase SQL Editor: on the tester first, then on LIVE once approved. Make migrations safe to run twice.
4. **The secret key (`sb_secret_…`) never goes in code, the repo, Vercel or chat.** Emmanuel types it only in his own terminal for imports: `SUPABASE_SECRET_KEY='…' npm run import-data` (add `-- --live` for LIVE; it asks you to type LIVE and refuses if LIVE already has data). The publishable keys are meant to be public.
5. Never put passwords in code or ask for them in chat.
6. **Don't run `next build` while `next dev` is running.** It breaks `.next` and the page freezes. Check types with `npx tsc --noEmit`.
7. Write for non-technical users: plain words, short sentences.

## Scheduling rules (built into the DB, see migrations 004 to 010)
- Posts keep **one free day between them**. `reflow_schedule()` pushes later posts forward when one is added or moved.
- **Moving a post asks first (migration 008):** "Move the posts after it by the same number of days too?" Yes calls `shift_schedule()`. That moves every non-fixed post or intro on or after the old date, plus planned boosts and, if ticked, the edit due dates of videos not yet approved. Then it runs `reflow_schedule()`. No keeps today's behaviour, where only clashes push later posts.
  - Fixed items never move: "Keep this date", posted, boost started, or `close_ok`.
  - Only a super admin can break the rule for one post ("Post anyway" sets `close_ok`).
- **No-post days:** 25, 26 and 31 Dec 2026; 1 and 2 Jan 2027.
- **Money Model 1 stays on 23 Dec.**
- **An intro posts the day before its series' first reel** (migration 010). Reel 1 follows the next day, then the usual free day. The intro keeps a free day after the post before it. Intros are never moved into the past: if Reel 1 is today or later and the day before has gone, Reel 1 moves on (intro today, Reel 1 tomorrow). A series whose Reel 1 is already past is left alone.
- Assets with "Needed before" (first or last reel) stay due at least 2 days before that reel.
- Boost lifecycle: none → planned → running → awaiting spend → submitted (poster pressed Done) → locked (super admin). Card edits are held until **Done**.

## Reviews and alerts (migration 007)
- **Reviews:**
  - The editor adds a Google Drive **review link**. SBM gets a "video ready for review" alert and an in-page player.
  - Everyone can comment; comments show the author's name.
  - The editor or super admin marks comments addressed.
- **Release-ready link:** the editor adds it, and the poster is alerted.
- **Alerts are in-site only. No emails, no phone calendar sync** (Emmanuel's decision).

## Status (2026-12-08)
- LIVE: migrations 001 to 009 run (008 and 009 on 2026-12-16), 8 logins created, real data imported (34 items), site up.
- TEST: migrations 001 to 009 run.
- Supabase Auth → URL Configuration:
  - LIVE: Site URL `https://sbm-tracker.vercel.app`, Redirect URL `https://sbm-tracker.vercel.app/**`
  - TEST: tester URL `/**` and `http://localhost:3000/**`
- GitHub: `TheVillageCreative/sbm-tracker` (see "On a new computer" above).

## Planned updates
Add new ideas here. Mark each one ✅ once it's on the tester, and note when it reaches LIVE.

### 1. VAT on ad spend (discussed, not built)
The 240,000 pool is **without VAT**, but receipts include VAT (e.g. Zeal 1 Instagram: 1,400 incl. VAT = 1,206.90 + 193.10 VAT at 16%).

Proposal:
- The poster enters the receipt amount as shown (incl. VAT).
- The tracker divides by (1 + rate) and counts only the amount without VAT against the pool and the series shares.
- Show VAT per reel and a "VAT paid so far" total.
- The super admin sets the rate in Settings (16%).
- Plans and daily budgets stay without VAT.
- Needs a migration (a rate in `settings`; maybe an "includes VAT" flag on `spend`).

Open questions for Emmanuel:
- Is it 16% on both Instagram and TikTok? TikTok coin prices may already include VAT.
- Is the spend already entered (Zeal, ~KES 1,867) VAT-inclusive?
- Should SBM see the VAT figures?

### 2. Can the editor tick approvals? (open question)
Today only the super admin ticks approvals. Emmanuel said "the editor or super admin click approved", which was unclear. Confirm before changing.

### 3. ✅ LIVE 2026-12-16: "Move the posts after it too?" pop-up (migration 008 + card prompt)
First use: Tommaso 1 from 5 Jan to Mon 11 Jan 2027, everything after it +6 days.

### 4. ✅ LIVE 2026-12-16: Undo, due dates that follow posts, "Pressing Done will…" (migration 009)
- The Undo bar shows for 20 seconds (`UNDO_SHOW_MS` in `lib/tracker.ts`).
- **Undo:** every Done is saved before/after in `undo_log`. An Undo bar shows your last change; a super admin sees the last change by anyone. One step only. It skips anything changed again since, and the dates of a boost that has started.
- **Edit due dates when a post moves:**
  - Later: the due date moves later by the same days. A tick box can keep it.
  - Earlier: the due date stays, unless it's less than 2 days before posting; then it moves to 2 days before, never before today.
  - Approved videos are never touched. Function `move_post()` (replaces the 008 call; the site falls back to 008 if 009 isn't run).
- **"Pressing Done will…"** above the Done button lists everything a change affects. That covers moved and pushed posts, due dates, assets, boosts and alerts. Warnings cover: number swap, date passed, not approved yet, under 2 days between edit and post, Posted before the post date.

### 5. Intro the day before Reel 1 (migration 010) — built locally, not pushed
Running 010 also re-runs the schedule once. On LIVE (18 Dec): Bank visit intro stays 18 Dec (today), Bank visit 1 → 19 Dec, Bank visit 2 → 21 Dec; Tommaso intro → Mon 11 Jan.

### 6. Say why a move doesn't land, and offer a way through (site only, no migration) — built locally, not pushed
Asked 2026-12-22: moving a Bank visit from 27 Dec to 22 Dec said Done but it stayed on 27 Dec. The reason: Money Model 1 on 23 Dec has "Keep this date", so 22–24 Dec are blocked, and 25–26 Dec are no-post days.
- "Pressing Done will…" now says the real reason (which post is in the way and why it's fixed, the post before it, no-post days skipped). The toast after saving says the same.
- If the post in the way only has "Keep this date" (not posted, no boost started), a **"Let <post> move to make room"** button unticks it as part of the same Done (`unlockAlso` in `lib/tracker.ts`), so the schedule pushes it on. Poster or super admin only. "Keep <post> fixed" takes that back.
- A super admin also gets **"Post on <day> anyway"** right there (sets `close_ok`).

### 7. (next idea)
