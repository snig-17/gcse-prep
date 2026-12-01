# Deploying the revision tool

A person follows this top to bottom. **Steps 2, 3 and 5 are done** against the owner's real account (see step 3);
steps 1, 4 and 6 onwards are still instructions, not results. Work in `app/`.

> **Whoever does step 4 onwards needs `wrangler` authenticated.** The sessions that did steps 2-3-5 reached
> Cloudflare through an API connection, not the Wrangler CLI, so `wrangler secret put` and `wrangler deploy` were
> never available to them. Run `wrangler login` (or set `CLOUDFLARE_API_TOKEN`) before step 4.

> **Read this first: two things are UNVERIFIED.**
> 1. **Access has never been tested in front of this app**, and it is the *only* authentication. No route
>    has its own login check (see step 6). Step 6 is required, not optional.
> 2. **The cost of marking a paper has never been measured.** The design's estimate of 20-30p per paper is
>    arithmetic from token prices, not a measurement, and it was a load-bearing argument for choosing the
>    Claude API over Workers AI. Section "Measuring the cost" below says how to replace it with a real figure.

## Do NOT connect this repo to Workers Builds (CI) yet

This was tried on 2026-12-01 from the dashboard and **deliberately removed**. A Worker named `gcse-prep`
(repo-named, not `gcse-revision-tool`) was created from a dash template with an auto-build trigger on `main`,
and its build failed on an invalid build token. It was deleted, template Worker and all.

Three reasons it must not come back before step 6 is done:

1. **Auto-build on `main` means every push attempts a deploy.** This app has no authentication of its own,
   so a deploy before Access exists is a deploy of an open app. The ordering in step 6 is the whole defence,
   and CI on a branch cannot honour it. Today only `workers_dev: false` stood between a push and exposure.
2. **The dashboard binds CI to a Worker named after the repo** (`gcse-prep`), but `wrangler.jsonc` deploys
   `gcse-revision-tool`. A successful build would create a *second* Worker and leave the CI-bound one a
   placeholder forever.
3. The dashboard defaults are wrong for this layout anyway: `root_directory` `/` (the config is in `app/`)
   and an empty build command (no `npm ci`).

If you want CI after Access is verified: set `root_directory` to `/app`, `build_command` to `npm ci`, leave
`auto_build_enabled` **off**, and turn it on only once the step-6 not-logged-in probe passes.

## What gets created

| Thing | Name | Where it is declared |
|---|---|---|
| Worker | `gcse-revision-tool` | `wrangler.jsonc` |
| D1 database (binding `DB`) | `gcse-revision` | `wrangler.jsonc`, **`database_id` must be replaced** |
| R2 bucket (binding `SCRIPTS`) | `gcse-scripts` | `wrangler.jsonc` |
| Static assets (binding `ASSETS`) | `app/public` | `wrangler.jsonc` |
| Cron Trigger | `17 2 * * *` (02:17 UTC nightly: seed refresh, then knowledge decay) | `wrangler.jsonc` |
| Secret `UPLOAD_SIGNING_KEY` | HMAC key for signed upload URLs | `wrangler secret put` |
| Secret `UPLOAD_TOKEN` | bearer for the Shortcut's `POST /api/upload-url` | `wrangler secret put` |
| Secret `ANTHROPIC_API_KEY` | Claude API key | `wrangler secret put` |
| Access application | covers the whole hostname | Cloudflare Zero Trust dashboard |

`wrangler.jsonc` sets `workers_dev: false` and `preview_urls: false` on purpose: the first deploy has **no public
URL**, so nothing is exposed before Access is in place. It also lists the three secrets under `secrets.required`,
so `wrangler deploy` refuses to ship if one is missing.

## Checklist

### 1. Prerequisites
- A Cloudflare account with a domain (or subdomain) on it, and Zero Trust enabled (the free plan is enough).
- An identity provider in Zero Trust (Settings > Authentication). The One-time PIN method works with just her email.
- An Anthropic API key. Create a **dedicated key** named `gcse-revision` in the Console (or a dedicated workspace):
  the cost measurement below depends on that key's usage being isolated.
- Node 20+, then `cd app && npm ci && wrangler login` (or set `CLOUDFLARE_API_TOKEN`).
- **For the full test suite only:** `poppler-utils` (for `pdftotext`), `git`, and a checkout that still has the
  `specs/*.pdf` files. Two test files (`app/test/*.node.test.ts`) re-extract the specification PDFs and shell out to
  `pdftotext` and `git rev-parse`; nothing the deployed Worker does needs either. On Debian or Ubuntu:
  `sudo apt-get install -y poppler-utils`. If you are deploying from an export or a sparse clone without `specs/`,
  skip them (next line) rather than installing anything.

**Verify:** `npm run typecheck` is clean, `npx wrangler whoami` shows the right account, and the Worker's own tests
pass:
```
cd app && npm test -- --project workers      # the whole app: no pdftotext, no PDFs needed
```
Then, only if you have `poppler-utils` and the `specs/` PDFs, the two spec-extraction test files as well:
```
npm test -- --project node                   # re-extracts the spec PDFs; needs pdftotext and specs/*.pdf
```
(`npm test` on its own runs both projects, so on a machine without `poppler-utils` it fails on the *first*
instruction of this checklist even though the app is fine. Run the two projects separately as above.)

### 2. Baseline offline check
`npx wrangler deploy --dry-run --outdir /tmp/dry` must print the three bindings (`DB`, `SCRIPTS`, `ASSETS`) and
exit without error.

### 3. Create the database and bucket

**The D1 database is DONE** (2026-12-01, on the owner's Cloudflare account). `gcse-revision`
exists as `8143c49b-e018-40f3-a20e-0490f963e01b`, that id is committed in `app/wrangler.jsonc`, and **step 5's
migrations are already applied** — all 11, recorded in wrangler's own `d1_migrations` table, so
`wrangler d1 migrations apply` will correctly report nothing to do. Step 5's table-list verification was run and
matches. Skip to the bucket.

**The R2 bucket is DONE too.** R2 was switched on in the dashboard by the owner on 2026-12-01 (until then the API
answered `Please enable R2 through the Cloudflare Dashboard`, error 10042, and enabling it needs a payment method
on the account even for the free tier). `gcse-scripts` was then created, 2026-12-01T14:49Z.

So **step 3 is complete** — nothing to run here.

**Verify:** `npx wrangler r2 bucket list` includes `gcse-scripts`, `npx wrangler d1 list` includes `gcse-revision`,
and `grep -n local-placeholder app/wrangler.jsonc` prints nothing. **A deploy with the placeholder fails or points at
nothing.** (`test/deploy.test.ts` now pins the committed id to a real uuid shape, so a revert to the placeholder fails
the suite.)

> Note: the Cloudflare D1 *list* API reports `num_tables: 0` for `gcse-revision` even though it has 13 tables —
> that field is a lagging cached statistic. Trust the `sqlite_master` query in step 5, not the dashboard's count.

### 4. Set the three secrets
```
openssl rand -hex 32 | npx wrangler secret put UPLOAD_SIGNING_KEY
openssl rand -hex 32 | npx wrangler secret put UPLOAD_TOKEN
npx wrangler secret put ANTHROPIC_API_KEY      # paste the dedicated key
```
Set **all three** even if you never use the iOS Shortcut: without `UPLOAD_TOKEN` the Shortcut endpoint fails closed
(503), and a random unused value is just as safe. If wrangler says the Worker does not exist yet and offers to create
it, say yes: it creates an empty Worker with no public URL.

Keep the `UPLOAD_TOKEN` value somewhere private if you will build the Shortcut (it goes in the Shortcut's
`Authorization: Bearer` header). It cannot be read back from Cloudflare.

**Verify:** `npx wrangler secret list` shows exactly `UPLOAD_SIGNING_KEY`, `UPLOAD_TOKEN`, `ANTHROPIC_API_KEY`.

### 5. Apply migrations to the remote database
```
npx wrangler d1 migrations apply gcse-revision --remote
```
**Verify:** the output lists every file in `app/migrations/` as applied (compare with `ls app/migrations | wc -l`); re-running says there is nothing to apply. A skipped or half-applied migration does not fail quietly-and-safely: with unapplied migrations **every endpoint returns 500**, so the real proof is step 5b.
`npx wrangler d1 execute gcse-revision --remote --command "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%' ORDER BY 1"`
lists exactly these, in this order, and nothing else:
`attempt_statement`, `capture`, `draft_level`, `draft_mark_point`, `error_category`, `exam_paper`, `mark_loss`, `mark_reading`, `mastery`, `paper`, `question`, `question_attempt`, `spec_statement`

(The NOT LIKE clauses drop wrangler's and SQLite's own bookkeeping tables, so the output is comparable line for line.
The two `draft_*` tables are the last migrations; a database stuck a migration or two short would otherwise match a
looser reading of this list and fail only on the first paper, which is exactly the half-applied state step 5b exists
to catch. test/deploy.test.ts pins this list against a fully migrated database, so it cannot drift either way.)

**5b. Verify the app actually works against the remote database** (do this after the hostname is attached and you can reach it logged in as her, i.e. after step 6; or run it now with `npx wrangler dev --remote` and `H=http://localhost:8787`). Fetch any endpoint and require a 200 with data:
```
curl -s -o /dev/null -w '%{http_code}\n' "$H/api/coverage"      # must print 200
curl -s "$H/api/coverage" | grep -o '"4BI1":{"statements":[0-9]*'   # must print a statement count
```
A `500` means migrations are missing or the `database_id` is wrong: go back to steps 3 and 5. (Through Access, add the Access cookie or service-token headers.)

The spine is **not** seeded here: the Worker seeds itself (642 statements, the exam papers and the error categories)
on its first request, and the nightly cron refreshes statement text. See step 9.

### 6. Put Cloudflare Access in front of EVERY route (required, and verified)

**The app has no authentication of its own.** No route checks a login, a cookie or a header. Anyone who can reach a
route can read her whole record, reject or confirm her drafts, and spend your Anthropic credit by running a
diagnosis. Access is the only gate, so it must cover **every** route, including the static page and routes added
later. The upload endpoint's optional bearer token (`UPLOAD_TOKEN`) is **not** a substitute: it guards a single route among many.

Order matters, so nothing is exposed even briefly:

1. Zero Trust > Access > Applications > Add an application > **Self-hosted**.
2. Application domain: the hostname you will use, e.g. `revision.example.com`, **with the path left blank** so the
   application covers the whole host (`/`, `/api/*`, `/app.js`, everything). Do not scope it to `/api/*` or to a
   list of paths.
3. Policy: **Allow**, include **Emails**: her email address only. No other rule, no "Everyone", no email domain.
4. Session duration: a month is reasonable for an iPad.
5. **Do not create any Bypass policy and do not exclude any path** (the older Shortcut plan to bypass
   `/api/upload-url` and `/api/upload` is withdrawn: it would leave a hole in exactly the way item 6 forbids).
   If you want the Shortcut, use a **Service Token** with a **Service Auth** policy on this same application, and send
   `CF-Access-Client-Id` / `CF-Access-Client-Secret` on both calls. The Log screen in Safari needs no token and is
   the supported fallback.
6. Only now deploy and attach the hostname:
   ```
   npx wrangler deploy
   ```
   then Workers & Pages > `gcse-revision-tool` > Settings > Domains & Routes > Add > **Custom Domain** > the same
   hostname. (Or add `"routes": [{ "pattern": "revision.example.com", "custom_domain": true }]` to
   `wrangler.jsonc` and redeploy.)

**Verify, from a machine that is NOT logged in to Access** (a phone on mobile data is fine). Set `H` to the host:
```
H=https://revision.example.com
fail=0
for r in "GET /" "GET /app.js" "GET /logic.js" "GET /style.css" \
         "GET /api/today" "GET /api/coverage" "GET /api/pending" "GET /api/pending/notices" "GET /api/papers" \
         "GET /api/captures" "GET /api/statements?ids=1" "GET /api/answers" "GET /api/calibration" "GET /api/escalations" \
         "POST /api/upload-url" "POST /api/log/upload-url" "POST /api/attempts" \
         "POST /api/pending/0/confirm" "POST /api/pending/0/reject" "POST /api/attempts/0/teacher-reading" \
         "POST /api/captures/0/process" "PUT /api/upload" "GET /api/does-not-exist"; do
  set -- $r
  out=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -X "$1" "$H$2" -H 'content-type: application/json' --data '{}')
  case "$out" in
    "302 https://"*.cloudflareaccess.com/*) echo "PASS $r" ;;
    *) echo "FAIL $r -> $out"; fail=1 ;;
  esac
done
echo "fail=$fail"
```
**Every line must say `PASS`, and the last line `fail=0`.** The script accepts exactly one outcome: a `302`
redirect to a `cloudflareaccess.com` login. A bare `403` is **not** accepted, because the app also answers `403` itself
(for example `PUT /api/upload` with a bad signature says `{"error":"bad signature"}`), so a `403` cannot prove
Access answered. If your Access setup answers curl with something else, run `curl -i` on that one route: an Access
response carries a `cf-access-*`/`CF-RAY` header set and an HTML or empty body, never the app's JSON `{"error": ...}`.
Any line that is not Access's answer means that route is not covered: **stop and fix the application before
anything else.** The last probe, a path that does not exist, proves the application is host-wide rather than a list
of paths. The probes use id `0` so they change nothing even if one fails.

Then, **logged in as her**, open the hostname: the page loads. And from the not-logged-in machine confirm the
Worker's own default URL is dead: `curl -I https://gcse-revision-tool.<account>.workers.dev` must not reach the app
(`workers_dev` is false).

The routes are listed in this document because a test (`app/test/deploy.test.ts`) fails if the app gains a route
that is missing from the table below. When you add a route, add it here and to the loop above.

| Method | Path | Purpose |
|---|---|---|
| GET | /api/today | the queue |
| GET | /api/coverage | per-subject coverage |
| GET | /api/pending | the confirmation queue |
| GET | /api/pending/notices | marks mismatch / skipped questions for drafts still waiting |
| POST | /api/pending/:id/confirm | confirm a draft |
| POST | /api/pending/:id/reject | reject a draft |
| POST | /api/attempts | log an attempt (manual) |
| GET | /api/calibration | calibration bias |
| GET | /api/escalations | teacher escalation list |
| GET | /api/answers | confirmed answers, for entering a teacher's mark |
| POST | /api/attempts/:id/teacher-reading | record a teacher's mark |
| POST | /api/upload-url | Shortcut: mint a signed upload URL (bearer) |
| PUT | /api/upload | signed upload |
| POST | /api/log/upload-url | page: mint a signed upload URL (no bearer; Access only) |
| GET | /api/papers | papers to pick from |
| GET | /api/captures | uploads not yet marked |
| POST | /api/captures/:id/process | run the diagnosis (spends API credit) |
| GET | /api/statements | statement labels for the cards |

(The static page, `/`, `/app.js`, `/logic.js`, `/style.css`, is served by the platform, not the Worker, and is
covered by the same host-wide application.)

### 7. Check the nightly cron
`wrangler.jsonc` declares `"triggers": { "crons": ["17 2 * * *"] }` and the Worker exports `scheduled`.

**Verify:** Workers & Pages > `gcse-revision-tool` > Settings > Triggers shows the cron `17 2 * * *`. After the first
02:17 UTC, Observability > Logs shows a `scheduled` invocation with no error. (Locally, `npx wrangler dev --test-scheduled`
then `curl "http://localhost:8787/__scheduled?cron=17+2+*+*+*"` exercises the handler.)

### 8. Smoke test the three screens (logged in as her, on the iPad and on a phone)
- **Today** lists items, each with an action and a reason. Items resting on search-derived dates say
  "Exam date unconfirmed". On a fresh instance you should see that label on most items: every Pearson and OCR date
  is search-derived; only Cambridge is confirmed.
- **Coverage** shows four subjects: Biology 176, Chemistry 182, Physics 195, Computer Science 89 statements
  (642 in all). Each shows "First pass", a **Plan** line and a separate **Next exam** line.
- **Log** shows a paper picker with the 8 papers of the four subjects that have a statement spine (J277, 4BI1, 4CH1,
  4PH1). Cambridge and History papers are seeded for dates but cannot be marked yet, so they are not offered.

### 9. Confirm production seeding actually happened
Seeding is done by the Worker on the first request to an empty database (and refreshed nightly). The check is the
Coverage numbers above. Or:
```
npx wrangler d1 execute gcse-revision --remote --command "SELECT subject, COUNT(*) FROM spec_statement GROUP BY subject"
npx wrangler d1 execute gcse-revision --remote --command "SELECT paper_code, date, verified FROM exam_paper ORDER BY paper_code"
```
Expect 642 statements and the exam papers, `verified = 1` only for the `0992/*` rows.

**Correcting an exam date.** Dates are inserted if absent and **never overwritten** by a deploy or the cron, so a
correction sticks. Read the date from the awarding body's own timetable, then:
```
npx wrangler d1 execute gcse-revision --remote --command \
  "UPDATE exam_paper SET date='2027-05-10', verified=1 WHERE paper_code='J277/01'"
```
Setting a subject's first date moves its plan end by weeks. The Coverage screen explains that as new information; it
is not lost progress. Maths 4MA1 is not seeded (its dates are unknown).

### 10. First real use
Log one real paper through the Log screen (picker, sitting, the PDF exported from GoodNotes, the mark scheme
pasted). Confirm the drafts by ticking mark points. Check Coverage changes only after you confirm, and that a
rejected draft leaves no trace. That run is also the cost measurement, next.

## Measuring the cost (do this on the first real paper, then record it)

**Status: UNMEASURED.** The 20-30p per paper in the design is arithmetic (assumed tokens x the prices in design
section 7.8), not an observation. Replace it with a measured figure before relying on it, and before treating the
Claude-over-Workers-AI decision as settled.

The Worker deliberately does not log token counts (it logs fixed strings only), so the measurement comes from the
Anthropic Console.

1. Use the dedicated key from step 1, and make sure nothing else has used it. Note the paper: its code, page count,
   subject (a science spine is 176-195 statements, J277's is 89, which changes the cached prefix size).
2. In the Anthropic Console > Usage (filter to the `gcse-revision` key or workspace), write down, for today:
   input tokens, output tokens, cache-write tokens, cache-read tokens, and the total spend. This is the "before".
3. Run **one** paper through the Log screen. Do not retry it (a retry inside the hour changes the cache numbers).
4. Wait a few minutes for Usage to update, then read the same four token counts and the spend again. The difference
   is the cost of that paper.
5. Cross-check by arithmetic: tokens x the current price per million tokens from the Anthropic pricing page (the
   design assumed `claude-opus-5-5` at $4 input, $20 output, $0.20 cache read per MTok; confirm these, and the
   cache-write multiplier for the 1-hour TTL). If spend and arithmetic disagree, trust the Console's spend.
6. Convert to pence with the day's exchange rate and write it in the table below. Repeat for a second paper of the
   **same subject** within the hour if you want to see the cache-read effect; the design's caching argument depends
   on it and it is also unmeasured.
7. Compare with 20-30p and say so plainly in the verdict, including "far off" if it is. If it is more than about
   twice the estimate, reopen the Claude-vs-Workers-AI choice (design 7.8) and the "first ten papers through both"
   benchmark that section already calls for. Then edit design section 7.8 so it states the measured figure and
   removes the "UNMEASURED" note that this task left there.

| Date | Paper | Pages | Input tok | Output tok | Cache write tok | Cache read tok | Spend (USD) | Cost (p) | Verdict vs 20-30p |
|---|---|---|---|---|---|---|---|---|---|
| _not yet measured_ | | | | | | | | | |

## Operating notes
- **A failed marking keeps the upload.** The Log screen lists uploads "not marked"; pick one, choose its paper and
  paste its mark scheme again (the mark scheme is never stored). A stuck `processing` capture becomes retryable after 20
  minutes.
- **Marking takes minutes** and runs inside one request: keep the page open on the iPad.
- **Errors from the marking service are never shown or logged verbatim** (they can embed her answers). If marking
  keeps failing, check `ANTHROPIC_API_KEY` and the Console for the real error.
- **Rotating secrets:** re-run `wrangler secret put <NAME>`. Rotating `UPLOAD_SIGNING_KEY` invalidates any upload
  URL in flight (they last 10 minutes).
- **Teacher marks** are entered on the Coverage screen ("Your teacher's marks"), bounded to the marks available.
  Calibration shows nothing until 3 answers have one. This is the one place a typed mark exists: it is third-party
  data. Her own marks are never typed; they come from the ticks (or, on a levels answer, from the level she picks).
  Every answer on the escalation list is shown at the top of that section, tagged "Take to your teacher", whatever
  its age: a flagged answer she cannot find is a flagged answer that never gets a teacher mark, and teacher marks
  are the only input to the calibration figure.
- **Levels-marked answers get a level picker, not a tick list.** A History 16-marker, a science 6-marker and the
  J277 8-marker are marked against level descriptors, so the model returns the published bands (kept in
  `draft_level`, deleted on confirm or reject like the mark-point wording) and she picks the one level her answer
  meets; the mark recorded is the middle of that band. The AI's own reading of such an answer is shown afterwards
  as a disagreement flag only, never a verdict, and every levels answer is eligible for teacher escalation. Marks
  available are never multiplied into tick boxes for these questions.
- **Today records its own work.** Each card on Today carries "Tested myself — got it right / got it wrong". That
  writes a one-mark attempt against the statement under the condition the card's action means (closed book for
  Learn and Retrieve, timed for a Drill, closed-book timed for a Timed check), through a per-subject self-test
  paper. Those self-test attempts are deliberately left out of "Your teacher's marks".
- **Mark-point wording is stored while a draft is pending.** The model returns each mark point's short wording
  so the tick list can show it; it is kept in `draft_mark_point` and deleted when she confirms or rejects the draft.
  This narrows "mark-scheme text is never stored" for her own database and only for the marking session; the
  mark scheme itself is still never stored, and none of this may be committed to the repository or logged.
- **Photographed paper scripts** are not supported by the Log screen's file picker (PDF only). Make the photos into one
  PDF first (Shortcuts "Make PDF"). Full timed papers are expected to be sat on paper, so this is a known gap.
- **Warnings reload with the drafts.** The marks-mismatch and skipped-question warnings are stored with the capture
  and shown whenever its drafts are on screen, so a backgrounded tab does not lose them.
