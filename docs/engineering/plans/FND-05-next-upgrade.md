# FND-05 — move to a supported Next.js (16) and React 19

- **Author:** Technical Lead (Driton) · **Date:** 2026-12-05 · **Status:** Plan, team decision under the
  founder's delegation. **Release go-ahead needed** before merge to `main` (production framework change).
- **Branch:** `fnd05-next-upgrade` from `main` @ 98be33e (Next 14.2.35, React 18.3.1).
- **Inputs:** backlog FND-05 · M1-step2-plan §3.7 D8 · ADR-0008 (CI) · official docs (sources at the end).
- **Evidence labels:** *code* = counted in this repo today · *official* = Next.js / Vercel / npm registry,
  read 2026-12-05 · *[estimate]* · *[needs Vercel check]*.
- **Scope:** framework + React + lint tooling and the code changes they force. **No database change,
  no RLS change, no new features, no `zod` 4, no `@supabase/*` bump.**

## In plain words
The app runs on a version of its web framework that no longer gets security fixes. We move it to the
current supported version (Next.js 16 with React 19). Users should notice nothing; the risk is small
forms or pages breaking, so we test the key flows on a preview copy before release, and can switch
back to the previous version in one click if anything goes wrong. No customer data is touched.

---

## 1. Decision: target **Next.js 16** (not 15.5)

| | 15.5.x | **16.x (chosen)** |
|---|---|---|
| Support status (*official*, nextjs.org/support-policy) | Maintenance LTS; security releases **only until 31 Jan 2027** (already extended once) | **Active LTS**, supported until a 17 ships, then 2 years maintenance |
| Async `cookies()/headers()/params` | Async, with temporary sync fallback (warnings) | Async only, sync access removed |
| Extra breaking changes | — | `next lint` removed; `eslint` key in config removed; `middleware` → `proxy` (deprecated, still works); Turbopack default for `build`; image defaults; `revalidateTag` signature |
| Work for us | Same async migration (the bulk), then a second upgrade within ~2 months | One migration; the extra 16 items are small for this repo (§3) |

**Rationale (5 lines):**
1. 15.x stops getting security fixes on 31 Jan 2027 — going to 15 means a second framework PR in weeks, and it would land in the middle of SEC-02.
2. The expensive part (async request APIs, ~120 `createClient()` call sites) is identical for 15 and 16; 16 adds only small, mechanical items here.
3. 16 removes the sync fallback, so `tsc` catches every missed `await` — a safer end state than 15's silent warnings.
4. We use none of the risky 16 areas: no custom webpack, no `next/image` tuning, no `revalidateTag`, no parallel routes, no PPR.
5. The Server Actions / App Router DoS advisories open on 14 are fixed on the supported lines; 16 is where future fixes land first.

### 1.1 Versions (exact pins; npm registry 2026-12-05)
| Package | From | To | Note |
|---|---|---|---|
| `next` | 14.2.35 | **latest `16.5.x` patch** at implementation (16.5.0 released 2026-12-02) | Security fixes ship on the latest minor. **Fallback: `16.4.6`** if a 16.5 regression blocks QA. Exact pin. |
| `react`, `react-dom` | ^18.3.1 | **`19.3.1`** exact, same for both | Next 16 peer: `^18.2.0 \|\| ^19.0.0`. App Router uses Next's bundled React; ours must still be 19 for types and client libs. |
| `@types/react` / `@types/react-dom` | ^18 | `^19.3` / `^19.3` | |
| `eslint-config-next` | 14.2.35 | **same exact version as `next`** | Requires `eslint >= 9` (*official*). |
| `eslint` | ^8.57.1 | **`^9`** (not 10) | **ESLint 9 + flat config is forced** by `eslint-config-next@16`. Stay on 9: least plugin churn. |
| `sonner` | ^1.5.0 | **`^1.7.4`** | 1.5.0 peers `react ^18` → `npm ci` would fail (ERESOLVE). 1.7.4 accepts 19, same API. Not 2.x. |
| `lucide-react` | ^0.441.0 | unchanged | Peer `^19.0.0-rc` already admits 19.x. |
| `@supabase/ssr` 0.5.2, `supabase-js`, `date-fns` 3, `zod` 3, `clsx`, `cva`, `tailwind-merge` | — | unchanged | No React peer; `ssr` works with an awaited cookie store. Bumping `ssr` drags `supabase-js` ≥ 2.114 — separate item. |
| `typescript` ^5.6, `@types/node` ^20, `vitest` ^4 | — | unchanged | Next 16 needs TS ≥ 5.1. |

### 1.2 Node
- Next 16 requires **Node ≥ 20.9** (*official*). CI already uses `.nvmrc` = 22 → keep.
- Vercel offers 22.x, 24.x, 26.x (default 26.x); Node 20 deprecated on Vercel since 1 Oct 2026 (*official*).
  **The project's production Node version is a dashboard setting we have not seen** *[needs Vercel check]*.
  Requirement: 22.x or newer. Recommendation: set **22.x** so production equals CI; moving both to 24 is a
  later, separate item (Node 22 is supported upstream until Apr 2027). Still **no `engines` in package.json**.

## 2. Inventory (code, counted 2026-12-05 on `src/`)

| Change | Where | Count | Handled by |
|---|---|---|---|
| `cookies()` now async | `lib/supabase/server.ts`, `lib/i18n/server.ts`, `app/actions.ts`, `(auth)/actions.ts`, `settings/actions.ts` | 8 calls / 5 files | codemod + manual |
| `headers()` now async | `(auth)/actions.ts` (3), `s/[slug]/layout.tsx`, `lib/audit.ts`, `lib/i18n/server.ts`, `lib/ratelimit.ts` | 7 calls / 5 files | codemod + manual |
| `draftMode()` | — | 0 | — |
| **Ripple: `createClient()` (server) becomes async** → every caller needs `await` | 69 files | **~120 call sites** (1 sync caller to check: `marketing/page.tsx`) | **manual**, `tsc` finds every miss |
| **Ripple: `getT()`/`getLocale()` become async** | 41 files | **48 calls**; **5 are in non-async components** (`cars/new/page`, `clients/new/page`, `reports/layout`, `reports/coming-soon`, `settings/extras-settings`) → make them async server components | manual |
| Ripple: `clientIp()` and `getGeo()` (auth actions) async | 4 files | 7 calls (all already in async fns) | manual |
| `params` is a Promise | 12 pages + `s/[slug]/layout.tsx` | 13 files | codemod |
| `searchParams` is a Promise (pages) | 19 pages (2 overlap with `params`) | **30 files total** with params/searchParams | codemod |
| Route handlers | `export`, `cron/reminders`, `auth/confirm` | 3; read `request.url` (not `params`) | none; GET-cache default change irrelevant (2 are `force-dynamic`, 1 reads the request) |
| `generateMetadata` / `generateStaticParams` / OG images / sitemap | — | 0 | — |
| `useFormState` → `useActionState` (import from `react`, not `react-dom`) | 18 files | 20 uses | React codemod `react/19/replace-use-form-state` + review |
| `useFormStatus` (stays in `react-dom`) | 5 files | — | unchanged; see §4 R2 |
| `<form action={fn}>` (React 19 auto-reset, §4 R2) | 35 files | 57 forms | review |
| `fetch` default no longer cached | `lib/notify.ts` (POST), `lib/pwned.ts` (GET) | 2 | none — 15+ uncached default is what we want |
| `export const dynamic = "force-dynamic"` | 27 files | — | keep (harmless) |
| `revalidatePath` / `revalidateTag` / `unstable_*` | 152 / 0 / 0 | — | unchanged API |
| Middleware → `proxy` | `src/middleware.ts` (2 lines, calls `lib/supabase/middleware.ts`) | 1 | codemod; runtime becomes Node.js (our middleware uses nothing Edge-specific) |
| `next/font/google` | `app/layout.tsx` | 1 | unchanged |
| `next/image` | — | 1 import | check it renders (new default `qualities: [75]`) |
| `next.config.mjs` | `eslint.ignoreDuringBuilds` (**removed in 16**), `typescript.ignoreBuildErrors` (keep), `experimental.serverActions.bodySizeLimit: "6mb"` (keep) | 3 keys | remove `eslint` key only |
| `next lint` | `package.json` `lint` script, `.eslintrc.json`, CI lint step parsing | 3 | codemod `next-lint-to-eslint-cli` + CI edit |
| React 19 type traps: global `JSX.`, `useRef()` without arg, `ReactDOM.*`, `propTypes/defaultProps` | — | 0 / 0 / 0 / 0 | — (4 `forwardRef` in `components/ui/` still work) |
| Custom webpack config, parallel routes `@slot`, AMP, `runtimeConfig` | — | 0 | Turbopack build has nothing to translate |

Tests: the 6 `src/lib/*.test.ts` files import nothing from Next → unaffected.

## 3. Step order (one PR, small commits, each green locally)

0. **Baseline record:** `npm test` (130 pass), `npm run typecheck` (16 errors: 15 dict dup keys + 1 in `s/[slug]/layout.tsx`), `npm run build` → note results in the PR.
1. **Official upgrade codemod:** `npx @next/codemod@latest upgrade 16.5` (pin the version printed in §1.1); it bumps
   `next`/`react`/`react-dom`/types, migrates `next lint` → ESLint CLI + flat config, `middleware` → `proxy`.
   Then set exact pins (§1.1), bump `sonner`, `npm install`, commit lockfile. Commit.
2. **Async request APIs codemod:** `npx @next/codemod@latest next-async-request-api .` Commit as-is.
3. **React codemods:** `npx codemod react/19/replace-use-form-state` (and `types-react-codemod preset-19` only if
   `tsc` shows type fallout). Commit.
4. **Manual fixes** (frontend owner, backend reviews `lib/`):
   - `lib/supabase/server.ts`: `export async function createClient()` with `const cookieStore = await cookies()`; then
     `await createClient()` at every caller. Same for `getLocale/getT`, `clientIp`, `getGeo`.
   - Make the 5 sync server components that call `getT()` async.
   - **Remove every codemod marker:** `grep -rn "UnsafeUnwrapped\|@next-codemod-error" src` must return 0.
   - Type params explicitly (`{ params: Promise<{ id: string }> }`). **Do not** use the global `PageProps`/`LayoutProps`
     helpers — they need `next typegen`, and CI typechecks before building.
   - `next.config.mjs`: remove the `eslint` key; keep `ignoreBuildErrors` and `bodySizeLimit`.
   - Form-reset handling per §4 R2.
5. **CI (`.github/workflows/ci.yml`):** lint step now runs `eslint .`; update the error/warning count regex to ESLint's
   stylish format (`^\s+[0-9]+:[0-9]+\s+error\s`, `...\s+warning\s`). Still report-only. Nothing else changes; `db.yml` untouched.
6. **Gates before asking QA:**
   - `npm test`: all 130 pass.
   - `npm run typecheck`: **≤ 16 errors, and no new error kinds** (diff the list against step 0). `ignoreBuildErrors` stays ON.
   - `npm run build` (Turbopack) succeeds locally and in CI with placeholder env.
   - `npm audit --omit=dev`: **no `next` advisories**. Never `npm audit fix --force`.
   - codemod markers = 0; no `useFormState` left; no `next lint` anywhere.
   - `db.yml` baseline check green and untouched (no `supabase/` changes in the diff).
7. QA on the Vercel preview (§6), then release go-ahead, merge, watch production for 24 h.

## 4. Risks and failure modes (most severe first)

| # | Risk | Failure scenario | Mitigation |
|---|---|---|---|
| R1 | A missed `await` on `createClient()`/`cookies()` | Page/action crashes or treats the user as logged out | 16 has no sync fallback; Promise has no `.from()` → `tsc` flags every miss; gate "≤ 16 errors" makes it visible though build ignores types |
| R2 | **React 19 resets uncontrolled forms after a form action completes** | Owner fills the rental/car/client form, gets a validation error, **all typed fields are cleared** — data-entry regression on phones | For every form with typed inputs that can return an error (car, client, rental, payment, expense, fine, settings…): keep values — either submit via `onSubmit` + `startTransition(formAction)` (pending from `useActionState`'s `isPending`), or return submitted values and bind `defaultValue`. Frontend picks **one** shared pattern. One-button forms (delete/restore/toggle) need nothing. QA case in §6 |
| R3 | Auth session refresh in `proxy` (Node runtime instead of Edge) | Session/2FA/trusted-device redirects behave differently; cookie refresh lost | Logic unchanged (`updateSession`); QA flows 1–3; if blocked, keep `middleware.ts` (deprecated but supported) and note it |
| R4 | `next/headers` call in a sync helper missed by the codemod | Locale falls back silently (it is wrapped in `try {}`) → app shows default language | Inventory above is complete for `cookies/headers`; QA checks language switch + public site language |
| R5 | Client router cache: dynamic pages no longer reused for 30 s (`staleTimes.dynamic` 0 since 15) | More requests on back/forward; numbers are fresher (good for trust) | Accept; watch Vercel function usage after release |
| R6 | Turbopack production build differs from webpack (Tailwind/PostCSS) | Styling missing on preview | Visual QA; fallback `next build --webpack` for this PR, fix later |
| R7 | Dependency peer conflict on install | `npm ci` fails in CI/Vercel | `sonner` bump; run `npm ci` clean locally before push |
| R8 | Vercel project on Node 20 *[needs Vercel check]* | Deprecated runtime; future build failures | Set 22.x before release |

**Security note:** no authorization logic changes in this PR; `authorize()` (SEC-02) starts after merge on the async
APIs. Server Action IDs become non-guessable and unused actions are no longer exposed (since 15) — a small gain.

## 5. Rollout and rollback
- **One PR**, merged only after QA PASS on the preview and the founder's release go-ahead. No migration, no env var
  change (apart from the Node setting check), no data touched.
- **Rollback:** Vercel **Instant Rollback** to the previous production deployment (one click, seconds), then
  `git revert` the merge commit. Safe because there is no database or data-shape change.
- SEC-02 branches start **from the merged result**, not from today's `main`.

## 6. QA verification list (Vercel preview, real test accounts, phone + desktop)
1. **Login** with email code; **2FA** (TOTP) challenge; **trusted device**: tick "trust", log out/in → no 2FA prompt; revoke device in settings → prompt returns.
2. Logged-out access to `/dashboard` redirects to login; staff user hitting a disabled section is redirected as today.
3. Session survives 1 h idle + reload (cookie refresh in `proxy`).
4. **Public site `/s/<slug>`**: loads, language auto-pick, date picker, car list, submit booking request (rate-limit still works: repeated submits blocked), review page `/s/<slug>/review`.
5. **Rentals:** create (with extras, promo), **submit with an error and confirm typed fields are kept** (R2), edit, handover/return page, contract `/contract/[id]`, invoice `/invoice/[id]`, authorization `/authorization/[id]`.
6. **Overlap** booking still refused with the friendly message (SQLSTATE 23P01 path).
7. **Clients:** create (error case keeps fields), edit, **delete/restore**.
8. **Payments:** record a payment, balance updates on the rental and dashboard without manual reload.
9. **Calendar:** month view, drag on the matrix, filters via URL (`searchParams`).
10. **Reports** pages with filters; **export** download (CSV) works.
11. **Settings/team:** invite member, change role/permissions, business settings save; language switch persists.
12. Cars: create/edit with photos (6 MB upload limit still accepted), `next/image` renders.
13. Cron: call `/api/cron/reminders` with the secret on preview → 200 (no emails sent to real customers: use a test business).
14. Console: no React hydration errors, no "sync dynamic APIs" warnings.

## 7. Size and ownership
- **Size: M** (as in backlog). *[estimate]* 1.5–2.5 engineer-days (codemods ~1 h; ~120 `await` sites + 5 components +
  form-reset pattern most of the time) + 0.5–1 day QA.
- **Owner:** Frontend engineer (implementation) · Backend engineer reviews `src/lib/` changes · Technical Lead reviews
  the PR (auth/proxy/async diff) · QA verdict on the preview.

## 8. Founder decisions needed
1. **Release go-ahead** after QA PASS (production framework change; no data change; one-click rollback).
2. **Vercel Node.js version:** someone with dashboard access confirms the setting (Settings → Build and Deployment →
   Node.js Version) and sets **22.x** if it is 20.x. No cost impact *[assumption]*.

**Sources (read 2026-12-05):** [Next.js support policy](https://nextjs.org/support-policy) ·
[Upgrading to version 16](https://nextjs.org/docs/app/guides/upgrading/version-16) ·
[Vercel supported Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) ·
[Vercel: Node.js 20 deprecation](https://vercel.com/changelog/node-js-20-is-being-deprecated) · npm registry (`npm view`).
