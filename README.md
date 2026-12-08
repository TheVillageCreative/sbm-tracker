# Ajuma × SBM reel tracker

Next.js (TypeScript) on Vercel, data and logins on Supabase.

| Path | What it is |
|---|---|
| `app/page.tsx` | Page shell |
| `lib/tracker.ts` | All tracker logic and rendering (ported from the original `Demo/index.html`) |
| `lib/supabase.ts` | Supabase client and camelCase ↔ snake_case mapping |
| `supabase/migrations/*.sql` | Tables, roles, security rules, triggers, realtime. Run in order on TEST and LIVE |
| `scripts/import.ts` | Loads `data/tracker-data.json` (TEST by default, `-- --live` asks first) |
| `scripts/check-rules.ts` | Tries forbidden actions with the public key and confirms they're refused |

## Local

```
npm install
npm run dev          # http://localhost:3000, uses TEST via .env.local
```

## Environment variables (Vercel)

| Variable | Preview (TEST) | Production (LIVE) |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | TEST URL | LIVE URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | TEST key | LIVE key |
| `NEXT_PUBLIC_APP_ENV` | `test` | `live` |

Anything other than `live` shows the yellow "TEST, not live data" bar.

## Import data

```
SUPABASE_SECRET_KEY=<paste-secret-key-here> npm run import-data
```

The secret key is typed only in your own terminal. Never commit it or paste it in chat.
