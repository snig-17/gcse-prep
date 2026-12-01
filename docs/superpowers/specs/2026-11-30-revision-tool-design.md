# Revision tool — design

**Date:** 2026-11-30
**Status:** approved 2026-11-30
**For:** one student, Year 11, sitting 7 subjects in the May/June 2027 series

> This repository is **public** by the owner's explicit decision, taken after
> the risk was raised. Specification statement text is seeded into it; these
> specs are freely published by the boards. Exam **question** and **mark
> scheme** text is still excluded. The student's own revision data lives in
> D1, never in git, and she is referred to throughout as "the student".

---

## 1. Intent and the why

The student sits 18 exam papers between **10 May and 18 June 2027** — about 23
weeks out. The goal is grade 9s.

Two research findings determine what this tool must be.

**The top grade is won by not losing marks.** Across her actual
specifications the 8→9 step is **9–17 raw marks on a whole qualification**
(J277 9, History 12, Biology 16, Chemistry 17, Physics 17); the 7→9 step is
**18–34**. Examiner reports say those marks go on a short, repeating list of
procedural failures: missing units, unconverted prefixes, wrong significant
figures, "describe" written where "explain" was asked, pseudocode where OCR
Exam Reference Language is mandatory, a conclusion asserted rather than judged
against criteria, reliability confused with accuracy. Nameable, countable,
trackable.

**Students cannot tell what they know.** Fluency inflates confidence without
improving recall, and telling people about the effect doesn't fix it. A tool
that asks "how confident are you with nephrons?" launders a feeling into a
green tick.

So the tool holds two things she cannot hold herself: a **complete map of what
is examinable**, and an **honest record of what she has got right under test
conditions**. Everything else is computed from those.

**Why now:** 23 weeks. A tool she trusts by January beats a better one
delivered in March.

## 2. Goals

1. **Complete coverage, enumerated.** She can always answer "what have I never
   been tested on?"
2. **Correctness, not exposure.** Nothing is "known" without recorded evidence.
3. **Errors become priorities.** Lost marks tag to a fixed taxonomy, so
   cross-subject patterns surface.
4. **The tool decides the next action**, from coverage, decay, paper dates and
   error clusters.
5. **Logging is cheap** — under a minute per paper.

## 3. Non-goals

- **Not a teaching tool.** It does not explain content.
- **Not a question generator.** Capture, not generate. ~60 real past papers
  exist per science subject once regional "R" variants are counted.
- **Not a host for exam question or mark-scheme text.** Those are used
  transiently at diagnosis and never persisted.
- **Not multi-user.** One student. No accounts system.
- **No gamification.** Streaks reward logging, not learning.

## 4. Anti-goals — failure even if it works

- **She abandons it in February.** The most likely failure; weigh every
  decision against it.
- **It tells her she is ready when she is not.** Any route by which unverified
  data reaches "green" is a defect.
- **She games it** by logging easy wins. Make that visible, not impossible —
  it signals stress, not dishonesty.
- **Tracking replaces thinking.**

## 5. Constraints

| Constraint | Consequence |
|---|---|
| 23 weeks to the first paper | Usable in days. |
| Public repository | Spec statement text in; question/mark-scheme text out; student data in D1 only. |
| Single user, phone + iPad | Mobile-first. Cloudflare Access, no account system. |
| Maths/English boards unknown | Spine is data, loaded later. |
| Handwriting recognition is imperfect | The model drafts; only the student commits. |

---

## 6. Approaches considered

**A. Spec-spine, manual tagging.** Reliable, high friction.
**B. Spec-spine, AI capture and marking.** Low friction, addresses marking
accuracy directly, risks bad data.
**C. Spec-spine plus a pre-mapped question bank.** Best UX, but mapping ~60
papers per subject stalls before first use.

**Chosen: A and B together.** C is deferred — and §7.3 explains why it is no
longer needed, because Claude performs the question→statement mapping at
diagnosis time from the cached statement list. That was the hidden reason C
looked necessary.

---

## 7. The design

### 7.1 The hard rule

**The model never commits. It drafts; the student confirms.** Every
AI-produced entry lands pending and appears in a confirmation queue. Nothing
affects coverage, mastery or scheduling until accepted. No setting disables
this.

### 7.2 Marking — the weakest link

Everything downstream is computed from the marking. There is **no published
evidence** that students self-mark accurately, and an RSC warning that they
transcribe mark schemes rather than judge against them. Four layers:

1. **She never enters a score.** Per question, Claude extracts that question's
   mark points from the mark scheme she supplies; she ticks which she actually
   wrote; the score is computed. "Would I give myself 3?" is fudgeable. "Did I
   write that collisions are more frequent — yes or no" is not.
2. **Claude diagnoses the working**, locating the error and what it costs —
   including **error-carried-forward**, which students systematically
   under-credit themselves on. A correct "you earned 3 of 4" is more honest
   than her own marking in both directions.
3. **Bias is measured.** Periodically a paper is marked twice; the gap is
   recorded and displayed. A standing 8% generosity becomes a number.
4. **Teacher escalation (confirmed in scope).** Each fortnight the tool flags
   the two or three answers where stakes are highest and the self-mark least
   trustworthy, and tells her to take those to her teacher.

### 7.2a Layer 1 does NOT apply to levels-marked answers — resolving a contradiction in this spec

> **Amendment (final whole-branch review).** §7.2 layer 1 and the stratification
> paragraph below contradicted each other for levels-marked questions, and the
> build resolved it the dangerous way: it rendered one tick box per available
> mark for a History 16-marker and a J277 8-marker, asked the model to supply
> per-mark wording that **does not exist** for such questions, and computed a
> score from the ticks. That is precisely what the paragraph below forbids.

**The mark-point tick list is for short and calculation questions only.** Those
have a real, enumerable mark scheme: four marks, four specific points.

**For `extended_levels` questions there is no such list** — there are level
descriptors (L1 1–4, L2 5–8, …). So:

- Ask the model for the **level descriptors**, never per-mark points.
- Render a **single-choice level picker**. A level is a judgement against
  published criteria, not a typed score, so the no-typed-score rule survives.
- The model's reading is a **disagreement flag only**, never a verdict.
- Every levels answer is eligible for teacher escalation, which is where its
  real check lives.

Never multiply `marksAvailable` into checkboxes for a levels answer.

**Stratify by question type.** Short factual questions self-mark reliably.
Self-marking collapses on **levels-marked extended responses** (History
16-markers, science 6-markers, the J277 8-marker) — exactly where the 8→9
marks live. There Claude gives a **disagreement flag**, never a verdict:
*"You gave yourself 12; this read suggests 8–9, because no judgement criteria
were stated."* LLM marking against levels descriptors is not reliable enough
to be authoritative and must not be built as if it were.

### 7.3 How a statement gets evidence — the core loop

*(This resolves the review's main finding: the loop was open at both ends.)*

**Claude maps questions to statements at diagnosis time.** The cached prefix
already contains the subject's full statement list. For each question on an
uploaded script, Claude returns which statements it tested and whether her
answer was correct on each. That mapping is generated per paper, not
pre-built — which is why approach C is unnecessary, not merely deferred.

So a logged paper produces **both** correct and incorrect attempts, and
coverage advances from ordinary practice without her tagging anything by hand.

**The Today queue always names an action with a verb:**

| Queue item | Action | What it writes |
|---|---|---|
| `unseen` statement | Learn it, then self-test closed-book | `closed_untimed` attempt |
| `decayed` statement | Retrieve from memory, no notes | `closed_untimed` attempt |
| Error cluster | Drill N past questions of that type | `timed` attempts + diagnosis |
| Scheduled paper | Full paper on paper, under time | `closed_timed` attempts |

### 7.3a The Today queue must be able to record its own actions

> **Amendment (final whole-branch review).** §7.3's table says each queue item
> *writes* an attempt, but nothing in this spec said the Today screen needs a
> control to do it, and the build shipped a read-only screen. The consequence:
> three of the four actions could not be recorded at all, so nothing she did
> changed any scheduler input, and the queue served **the same four statements
> every day indefinitely**. The only way to advance a statement was to upload a
> past paper with its mark scheme — 642 times.

Each Today card carries a record control posting to `POST /api/attempts`:
"Tested myself — got it right" / "got it wrong", writing a `closed_untimed`
attempt (a `timed` one for a drill). Self-tests are not tied to a real paper,
so `recordAttempt` needs either a nullable `paper_id` or one synthetic
self-test paper per subject.

**Break score ties with a rotation** (topic order, or a per-day seeded
shuffle). A queue that is byte-identical two days running reads as broken even
when the scoring is correct.

### 7.4 Data model (D1)

**`spec_statement`** — the content spine.
`subject`, `code` (`4PH1 1.30P`, `J277 1.2.3`), `text`, `topic_path`,
`assessed_on_paper_1` (boolean), `active`.

> **Correction from review:** the earlier `paper = 1|2|either` enum was wrong.
> In the Edexcel sciences **Paper 2 assesses all content, including core**;
> only the suffixed statements are Paper-2-only. Hence a boolean, plus a
> scheduler rule (§7.5) keeping core content warm to 18 June.

Seed counts, verified by `pdftotext -layout`: Biology **176**, Chemistry
**182**, Physics **195**; Paper-2-only suffixed statements 42 / 52 / 48.
`active = false` carries the History Issue 6 removals, so the tool can say
*"this is in your textbook and is no longer examinable"*.

**`exam_paper`** *(new)* — `subject`, `paper_code`, `date`, `duration`,
`max_marks`. Dates are data, not constants in source: Chemistry Paper 1 has
already moved once (19→18 May) and the UK GCSE timetable is still provisional.

**`paper` / `question`** *(new)* — replaces free-text `source_ref`, so the
tool can answer "which papers have I used?" and support the
oldest-papers-first rule.

**`question_attempt`** — one row per question attempted.
`question_id`, `date`, `conditions`, `marks_available`, `marks_awarded`,
`question_type` (`short` | `calculation` | `extended_levels`), `origin`.

**`mark_loss`** — one row per lost mark. `question_attempt_id`,
`statement_id`, `error_category_id`.

> **Correction from review:** a single `attempt` row could not represent a
> 6-marker spanning several statements, or one answer losing marks to two
> different errors. Splitting question from loss makes goal 3 computable.

**`mark_reading`** *(new)* — `question_attempt_id`, `source`
(`self` | `ai` | `teacher`), `marks`. Three readings per answer is what makes
layer 3 and the disagreement flag implementable. **`self` feeds mastery**;
`ai` and `teacher` feed calibration and flags.

**`error_category`** — fixed taxonomy from examiner reports:
`missing_unit`, `sig_figs`, `prefix_conversion`, `no_working_shown`,
`described_not_explained`, `command_word_ignored`, `data_not_quoted`,
`erl_violation`, `algorithm_not_specified`, `assertion_not_judgement`,
`criteria_not_stated`, `accuracy_vs_reliability`, `spag`.

**`conditions`** — `closed_timed` | `closed_untimed` | `timed` | `open`.

> **Correction from review:** `closed_untimed` was missing, and it is where
> most of her work happens. Promotion rule: `closed_timed` or
> `closed_untimed` can reach `correct`; **only `closed_timed` can reach
> `retained`.** Without this she'd have to mislabel conditions to make
> progress — anti-goal 3.

**`mastery`** — materialised table, never written by the student.
`unseen → attempted → correct → retained → decayed`. `retained` needs a second
`closed_timed` correct after ≥N days. **Demotion:** a failed closed-book
attempt on a `retained` statement drops it to `attempted`. **Decay:**
recomputed by a nightly Cron Trigger, not on read.

**`capture`** — R2 key, subject, upload date, extraction status, drafted
attempts.

### 7.5 The scheduler

A **weighted score**, not a strict ordering, over a **fixed daily capacity in
minutes** derived from her available hours.

> **Correction from review:** "`unseen` outranks everything" would have
> produced a queue of ~550 untouched statements until May with nothing ever
> revisited. Weighted, with `unseen` heavily weighted but not absolute.

Factors: coverage gap; decay against a contracting spacing interval (~3–5
weeks in December, 2–3 in February, ~1 in April); paper proximity; error
cluster weight. Plus a **core-content floor** — because Paper 2 assesses
everything, core statements must stay warm to 18 June even after Paper 1.

**Defer final consolidation of Paper-2-only content, not first learning.** It
is also the hardest material and where grade 8/9 is decided.

### 7.6 Capture — GoodNotes on iPad

She writes on past papers in GoodNotes with Apple Pencil. Cleaner input than
photographing paper, and GoodNotes has its own handwriting text export.

**She annotates nothing and writes no score.** *(Resolving a contradiction the
review caught.)* She exports the script; Claude reads her answers against the
mark scheme and produces the per-question mark-point tick list she confirms.

**Paper for timed papers.** Her real exams are handwritten on paper, up to
1h50. No evidence exists either way on screen-to-paper transfer, so the
asymmetry governs: **full timed papers on paper, photographed; everything else
on iPad.**

**Transport is the first thing to build and test** — likely an iOS Shortcut
posting to a presigned R2 URL. The Cloudflare Access cookie behaviour from a
Shortcut is a genuine unknown. Spike this before anything else; it is the
highest-friction step and friction is anti-goal 1.

#### 7.6.1 Transport spike outcome (recorded 2026-11-30)

**Proven (server side, local Workers runtime):**
- R2 *bindings* cannot presign URLs. S3-style presigning needs R2 S3-API
  credentials as secrets, targets `r2.cloudflarestorage.com`, and cannot be run
  locally. The spike instead uses a **Worker-signed URL**: `POST /api/upload-url`
  `{subject}` returns `{url, key}`; the URL is HMAC-signed and expires in 10 min;
  `PUT` to it streams the body into the `SCRIPTS` bucket and inserts a `capture`
  row (`status='pending'`). Test `app/test/upload.test.ts` issues a URL, PUTs
  200 KB of real bytes, reads them back from R2, asserts byte equality, and
  asserts tampered/expired URLs are refused and write nothing.
- Because the PUT URL carries its own credential, it works whether or not that
  route sits behind Access.

**UNTESTED, pending a real device:** whether an iOS Shortcut can reach either
endpoint through Cloudflare Access. No iPad and no deployed Worker were
available. Nothing from this paragraph onwards — this one and the "Open
decision" list that follows it — is a finding; it is the plan for finding out.
Only the "Proven" list above was observed.

**Open decision (choose after the device test):**
1. *Everything behind Access; Shortcut sends a Service Token.* Needs a Service
   Token (Client ID + Secret) created in Zero Trust, a Service Auth policy on
   the app, and the Shortcut sending `CF-Access-Client-Id` and
   `CF-Access-Client-Secret` headers on both calls. The secret lives in the
   Shortcut on her iPad and is long-lived until rotated. Unknown: whether the
   second call (PUT) needs the headers too (it does if the route is protected).
2. *Exclude `/api/upload-url` and `/api/upload` from Access (Bypass policy),
   protect with `UPLOAD_TOKEN` bearer (already implemented, optional) plus the
   signed PUT URL.* Fewer moving parts in the Shortcut; the bearer is the sole
   gate on issuing URLs, so it must be a long random secret.
3. *Shortcut path fails:* fall back to a Safari upload page behind normal Access
   login (cookie-based, works in a browser by construction, more taps).
Do not design the rest of capture around any of these until one is observed
working on the device. Recipe: `docs/shortcut-upload-recipe.md`.

### 7.7 What she sees

**Today** — the queue, each item with an action and a reason.
**Log** — upload or confirm; the confirmation queue lives here.
**Coverage** — per subject and paper, counts by mastery state, shown as
**progress against a planned trajectory**, not against zero.

> **Correction from review:** 553 science statements plus J277, each needing
> two timed correct attempts, is likely unreachable in 23 weeks. A number that
> visibly fails to fall would destroy her trust in the tool.

### 7.8 Stack

| Layer | Choice |
|---|---|
| UI | Cloudflare Pages |
| API | Workers |
| Data | D1 |
| Scripts | R2 |
| Marking & diagnosis | Claude API (`claude-opus-5-5`) |
| Decay recompute | Cron Trigger |
| Auth | Cloudflare Access |

> **Cost per paper: UNMEASURED (recorded at Task 12).** Any pence-per-paper figure quoted while choosing the
> Claude API over Workers AI (20-30p) is arithmetic from token prices, not an observation, and nothing has been
> deployed or run against the real API. `docs/deploy.md` ("Measuring the cost") is the procedure and holds the
> table for the real figure. When it is filled in, replace this note with the measured number, say how far it is
> from the estimate, and revisit this section's argument if it is far off.

**Claude API** via `@anthropic-ai/sdk`, key in a Worker secret.
`claude-opus-5-5` ($4/$20 per MTok, **cache reads $0.20**); adaptive thinking
with `effort: "high"` (the default `medium` is too shallow for locating an
error in multi-step working); structured outputs via `output_config.format`;
server-side refusal fallback (`fallbacks: "default"`, beta
`server-side-fallback-2026-07-01`).

**Batch the whole paper into one diagnosis pass, 1-hour cache TTL.**

**Breakpoints go on what is reused *across* requests.** Order the system blocks
by breadth of reuse: error taxonomy (identical for every subject), then the
subject's statement list (identical for every paper of that subject), then the
mark scheme (this paper only), then the script images in `messages`. Put
`cache_control` on the **taxonomy** and the **statement list**; leave the mark
scheme after the last breakpoint, uncached.

> **Correction from review:** an earlier draft said to put the breakpoint on
> "the last stable block" and counted the mark scheme as stable. With one
> request per paper, that block is written at the 1.25–2x premium and can never
> be read except by a retry inside the hour — the cache cost with none of the
> benefit.

> **Correction from review:** cache writes cost 1.25–2×, so break-even is 2–3
> reads and the 5-minute TTL starts at request time. Question-at-a-time
> diagnosis would make caching cost *more* than not caching — destroying the
> main argument for this stack.

**Why Claude over Workers AI** — not capability dismissal; Workers AI hosts
Inkling 2 Small (594B MoE, vision) and Qwen 3.8 27B at $0.011/1,000 neurons
with 10,000/day free. The reasons: prompt caching fits the workload
structurally; the credits already exist; this is the accuracy-critical path.
**Keep the model call behind one interface** so a swap is config, not rewrite
— noting that caches are model-scoped, so a swap forfeits the lever.

**Unbenchmarked.** Neither model has been tested on her handwriting. Run the
first ten papers through both against her teacher's marks before committing.

**Privacy:** her handwritten work is sent to the Anthropic API.

**Mark-point wording (narrow exception, Task 12 review).** "Mark-scheme text is never persisted" exists to keep
exam-board copyright out of the public repository. The tick list needs each mark point's wording, so the model
returns it and it is held in `draft_mark_point` WITH THE PENDING DRAFT, in her own D1 instance, and deleted on
confirm or reject. Nothing survives confirm or reject, the mark scheme as a whole is still never stored, and none
of it may reach git or a log.

**The tick lock is against inadvertent anchoring, by design not oversight.** The AI's reading stays in the
`/api/pending` payload and the lock resets on reload, so devtools or a refresh can see it early. A separate lock
endpoint would close that, and was ruled not worth building: the lock exists so an honest student does not drift
toward the model's number while deciding. It cannot stop a determined student, and nothing client-side can: she
can simply tick dishonestly. Protecting the honest case is the achievable goal.

**Trajectory grace is applied in the UI only.** `GET /api/coverage` still returns `onTrack: false` on day one
(target 1, started 0); the bundled UI softens that to "Just starting" inside a 5% margin. A future consumer of
`onTrack` must apply its own grace or it will show a false "behind".

**Deliberately unused:** KV, Durable Objects, Queues (revisit if 10–30s
diagnosis latency needs async handling).

### 7.9 Subjects beyond the sciences

**First build: three sciences + OCR Computer Science** (confirmed). J277
Paper 1 is 10 May — the first exam of the series — so excluding it would be
perverse.

**Granularity differs per subject, so `unseen` counts are not comparable
across subjects.** Coverage is reported per subject, never pooled.

- **Sciences** — numbered statements. Clean.
- **J277** — a two-column table that `pdftotext -layout` interleaves badly.
  Spine = content bullets. **Extraction method needs a spike**; count unknown.
- **History** — spine from the Issue 6 spec, which **is not yet in this
  repo** and must be sourced, along with pre-Issue-6 wording for the `active`
  flag. Change-PDF URLs are in `research-notes/edexcel_history_1hi0.md`.
- **English** — **has no enumerable content spine** (confirmed decision: give
  it a different model). Entities are set texts, themes, memorised quotations
  and question types. Same error ledger and scheduler, different content
  shape.
- **Maths** — **Edexcel International GCSE 4MA1, Higher tier** (confirmed;
  Foundation caps at grade 5, so tier was decision-critical). Spine is topic
  and technique based rather than statement based. Note that the Ofqual
  formulae-sheet extension covers *UK* GCSE Maths and 4MA1 is an
  International GCSE outside Ofqual's remit — what Pearson actually supplies
  with 4MA1 papers must be checked, not assumed.
- **English Language** — **Edexcel International GCSE 4EA1**. Anthology texts
  and open/closed-book status drive the quotation-memorisation entity.
- **English Literature** — **Cambridge (CIE) IGCSE**, syllabus code to
  confirm. A third awarding body, with its **own exam timetable** outside
  JCQ/Pearson, and **set texts that rotate by series** — so the 2027 list must
  be confirmed before any spine is built.

---

## 8. Open questions

1. ~~Maths and English boards~~ — **resolved.** Maths: Edexcel
   International GCSE **4MA1 Higher tier**. English Language: Edexcel
   International GCSE **4EA1**. English Literature: **Cambridge IGCSE**
   (code to confirm). Research in progress; Cambridge timetable clash with
   the Pearson/OCR dates is an open risk.
2. ~~History Paper 3~~ — **resolved: Option 31, Weimar and Nazi Germany
   1918–39.** Entry combination is therefore **11/2R/31**, whose June 2025
   boundaries out of 168 were 9 = 145, 8 = 133, 7 = 122 (8→9 = 12 marks).
   Option 31 is the **most amended** of her five options under Issue 6, and
   carries a separate erratum dated 15 Aug 2024 — both must be reflected in
   the `active` flag.
3. **Who operates it** — whose Cloudflare account and domain, and which email
   for the Access one-time PIN. Hard-blocks deployment, nothing before it.
4. Whether school mocks with question-level analysis could seed the first
   coverage picture.

## 9. Left to the builder

- The spacing-interval function and the scheduler's weights — tunable
  constants, not magic numbers.
- Diagnosis prompt, structured-output schema, confidence thresholds.
- Async vs sync diagnosis UX at 10–30s latency.
- J277 extraction method.
- The Workers AI fallback interface.
