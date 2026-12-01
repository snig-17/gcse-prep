# Revision Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tool that holds the complete examinable content for the student's subjects, records what she has demonstrably got right under test conditions, diagnoses her errors from uploaded scripts, and tells her what to do next.

**Architecture:** A Cloudflare Worker (Hono) serving a static Pages UI, backed by D1 for all state and R2 for uploaded scripts. Mastery and scheduling are pure functions over D1 rows, tested in isolation. Claude Opus 5.5 reads uploaded scripts and produces *pending* attempt rows which only the student can confirm; nothing AI-produced reaches mastery, coverage or the queue until confirmed.

**Tech Stack:** TypeScript, Cloudflare Workers, Hono, D1, R2, Cron Triggers, Cloudflare Access, `@anthropic-ai/sdk`, Vitest with `@cloudflare/vitest-pool-workers`, Wrangler.

**Spec:** `docs/superpowers/specs/2026-11-30-revision-tool-design.md`

## Global Constraints

- Model is exactly `claude-opus-5-5`. Never a date-suffixed variant.
- Every Claude request: `thinking: {type: "adaptive"}`, `output_config: {effort: "high"}`, structured outputs via `output_config.format`, and `fallbacks: "default"` with beta `server-side-fallback-2026-07-01`.
- Diagnosis batches **all questions of one paper into a single request**. Cache TTL 1 hour. Never one request per question.
- **Exam question text and mark-scheme text are never persisted** — not to D1, not to R2, not to git. They exist only in the request body.
- Specification statement text **may** be committed to this public repo. Student revision data **never** is.
- Only `conditions = 'closed_timed'` can promote a statement to `retained`. `closed_untimed` can reach `correct` and no further.
- Rows with `origin = 'ai_pending'` are excluded from every mastery, coverage and scheduler read.
- Coverage is reported per subject. Never pool statement counts across subjects — granularity differs.
- Exam dates live in the `exam_paper` table, never as constants in source.

## Review Focus

1. **A pending AI row reaching mastery.** If any read path forgets the `origin <> 'ai_pending'` filter, the tool silently reports progress the student never confirmed — the spec's one non-negotiable rule. Task 7 pins it.
2. **`closed_untimed` promoting to `retained`.** The whole point of the two-tier condition rule; an off-by-one in the state machine makes untimed self-testing look like exam-proven knowledge. Task 5 pins it.
3. **Claude returning a statement code that is not in the spine.** A hallucinated or mistyped code must be rejected and surfaced, never inserted — otherwise coverage counts drift against a denominator that no longer matches. Task 8 pins it.
4. **The prompt cache silently not hitting.** `cache_read_input_tokens == 0` across repeated calls costs real money and raises no error. Task 8 pins it as an assertion and Task 9 logs it per call.
5. **A question mapping to zero statements.** A legitimate case (an unmapped question) that must produce a visible "unmapped" state rather than a dropped row, or marks vanish from the ledger. Task 8 pins it.

---

### Task 1: Project scaffold, D1 schema, migration

**Files:**
- Create: `app/package.json`, `app/tsconfig.json`, `app/wrangler.jsonc`, `app/vitest.config.ts`
- Create: `app/migrations/0001_init.sql`
- Create: `app/src/index.ts`
- Test: `app/test/schema.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: the D1 schema every later task queries; a Hono app exported as default from `src/index.ts`; bindings named `DB` (D1) and `SCRIPTS` (R2).

Tables, exactly as the spec's §7.4 defines them: `spec_statement`, `exam_paper`, `paper`, `question`, `question_attempt`, `mark_loss`, `mark_reading`, `error_category`, `mastery`, `capture`.

- [ ] **Step 1: Write the failing test**

```ts
// app/test/schema.test.ts
import { env } from "cloudflare:test";
it("creates every table the design requires", async () => {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
  ).all();
  const names = results.map(r => r.name);
  expect(names).toEqual(expect.arrayContaining([
    "capture", "error_category", "exam_paper", "mark_loss", "mark_reading",
    "mastery", "paper", "question", "question_attempt", "spec_statement",
  ]));
});

it("constrains conditions and origin to the design's values", async () => {
  await expect(env.DB.prepare(
    "INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin) VALUES (1,'2027-01-01','open_book_untimed',4,2,'short','manual')"
  ).run()).rejects.toThrow();
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd app && npx vitest run test/schema.test.ts`
Expected: FAIL — no such table.

- [ ] **Step 3: Write `app/migrations/0001_init.sql`**

`spec_statement(id, subject, code UNIQUE, text, topic_path, assessed_on_paper_1 INTEGER, active INTEGER DEFAULT 1)`.
`exam_paper(id, subject, paper_code, date, duration_minutes, max_marks)`.
`paper(id, subject, series, variant, paper_code)` and `question(id, paper_id, number, max_marks)`.
`question_attempt(id, question_id, date, conditions, marks_available, marks_awarded, question_type, origin)` with `CHECK (conditions IN ('closed_timed','closed_untimed','timed','open'))`, `CHECK (question_type IN ('short','calculation','extended_levels'))`, `CHECK (origin IN ('manual','ai_pending','ai_confirmed'))`.
`mark_loss(id, question_attempt_id, statement_id, error_category_id)`.
`mark_reading(id, question_attempt_id, source, marks)` with `CHECK (source IN ('self','ai','teacher'))`.
`error_category(id, key UNIQUE, label, subject_family)`.
`mastery(statement_id PRIMARY KEY, state, last_correct_at, last_timed_correct_at, updated_at)` with `CHECK (state IN ('unseen','attempted','correct','retained','decayed'))`.
`capture(id, r2_key, subject, uploaded_at, status)`.

- [ ] **Step 4: Run to verify it passes**

Run: `cd app && npx vitest run test/schema.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/
git commit -m "feat: scaffold Worker, D1 schema and initial migration"
```

---

### Task 2: Transport spike — GoodNotes export to R2

**Throwaway spike. No tests beyond proving it works. Its deliverable is a decision recorded in the design doc.**

The spec names this the highest-friction step and the first thing to build. The unknown is whether an iOS Shortcut can authenticate through Cloudflare Access.

**Files:**
- Create: `app/src/routes/upload.ts` (presigned-URL issuing endpoint)
- Modify: `docs/superpowers/specs/2026-11-30-revision-tool-design.md` — record the outcome in §7.6

- [ ] **Step 1: Implement `POST /api/upload-url` returning a presigned R2 PUT URL**

Signature: `issueUploadUrl(env: Env, subject: string): Promise<{ url: string; key: string }>`.

- [ ] **Step 2: Prove an iOS Shortcut can PUT to it**

Build the Shortcut: take a GoodNotes PDF export, call the endpoint, PUT the file. Try it **with Access enabled**.

- [ ] **Step 3: Record the outcome**

Write into §7.6 which of these is true: the Shortcut authenticates through Access with a service token; or the upload endpoint must be excluded from Access and protected by a bearer token instead; or the Shortcut path fails and a Safari upload page is used. **If it fails, say so — do not design around an untested assumption.**

- [ ] **Step 4: Commit**

```bash
git add app/src/routes/upload.ts docs/superpowers/specs/2026-11-30-revision-tool-design.md
git commit -m "spike: prove GoodNotes to R2 transport, record outcome"
```

---

### Task 3: Science spec extraction and seed

**Files:**
- Create: `app/seed/extract-sciences.ts`, `app/seed/data/4BI1.json`, `4CH1.json`, `4PH1.json`
- Test: `app/test/seed-sciences.test.ts`

**Interfaces:**
- Consumes: Task 1's `spec_statement` table.
- Produces: `extractScienceStatements(pdfPath: string, subject: string): SpecStatement[]` where `SpecStatement = { subject, code, text, topicPath, assessedOnPaper1 }`.

The review verified: `pdftotext -layout` plus `/^\s*[0-9]+\.[0-9]+[A-Z]?\s/` yields exactly 176 / 182 / 195, and the `B`/`C`/`P` suffix marks Paper-2-only content (42 / 52 / 48).

- [ ] **Step 1: Write the failing test**

```ts
it("extracts the verified statement counts", () => {
  expect(extractScienceStatements("specs/edexcel-igcse-biology-4BI1-spec.pdf", "4BI1")).toHaveLength(176);
  expect(extractScienceStatements("specs/edexcel-igcse-chemistry-4CH1-spec.pdf", "4CH1")).toHaveLength(182);
  expect(extractScienceStatements("specs/edexcel-igcse-physics-4PH1-spec.pdf", "4PH1")).toHaveLength(195);
});

it("flags suffixed statements as Paper-2-only", () => {
  const phys = extractScienceStatements("specs/edexcel-igcse-physics-4PH1-spec.pdf", "4PH1");
  expect(phys.filter(s => !s.assessedOnPaper1)).toHaveLength(48);
  expect(phys.find(s => s.code === "1.30P")!.assessedOnPaper1).toBe(false);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd app && npx vitest run test/seed-sciences.test.ts`
Expected: FAIL — not defined.

- [ ] **Step 3: Implement `extractScienceStatements`**

Shell out to `pdftotext -layout`, match the statement regex, set `assessedOnPaper1 = false` when the code carries the subject's suffix letter.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Write `seedStatements(db: D1Database, statements: SpecStatement[]): Promise<number>` and seed `exam_paper` from the confirmed dates**

Confirmed primary: Cambridge 0992/12 **12 May 2027 AM**, 0992/22–42 **19 May 2027 AM**. All Pearson and OCR dates are **search-derived and unverified** — insert them with a `verified` column set to 0 and a comment naming the risk.

- [ ] **Step 6: Run the full suite, then commit**

```bash
git add app/seed app/test/seed-sciences.test.ts
git commit -m "feat: extract and seed the three science spec spines"
```

---

### Task 4: J277 extraction and seed

Separate from Task 3 because the method differs and may fail independently: the review found J277 is a two-column table that `pdftotext -layout` interleaves badly, and the right granularity is undecided.

**Files:**
- Create: `app/seed/extract-j277.ts`, `app/seed/data/J277.json`
- Test: `app/test/seed-j277.test.ts`

**Interfaces:**
- Produces: `extractJ277Statements(pdfPath: string): SpecStatement[]`, same shape as Task 3.

- [ ] **Step 1: Try `pdftotext -layout`, `-raw` and `pdftotext -bbox` on the J277 PDF; pick whichever separates the columns. Record the choice in a comment.**

- [ ] **Step 2: Write the failing test**

```ts
it("extracts J277 content bullets under their sub-topic", () => {
  const s = extractJ277Statements("specs/ocr-gcse-computer-science-J277-spec.pdf");
  expect(s.length).toBeGreaterThan(100);
  expect(s.every(x => /^1\.|^2\./.test(x.topicPath))).toBe(true);
  expect(s.find(x => x.topicPath.startsWith("1.2.3"))).toBeDefined();
});

it("assigns J277 statements to the right paper", () => {
  const s = extractJ277Statements("specs/ocr-gcse-computer-science-J277-spec.pdf");
  expect(s.find(x => x.topicPath.startsWith("1."))!.assessedOnPaper1).toBe(true);
  expect(s.find(x => x.topicPath.startsWith("2."))!.assessedOnPaper1).toBe(false);
});
```

- [ ] **Step 3: Run to verify it fails. Step 4: implement. Step 5: run to verify it passes.**

- [ ] **Step 6: Commit**

```bash
git add app/seed/extract-j277.ts app/seed/data/J277.json app/test/seed-j277.test.ts
git commit -m "feat: extract and seed the J277 content spine"
```

---

### Task 5: Mastery state machine

Pure functions, no I/O. The correctness core — test it hardest.

**Files:**
- Create: `app/src/domain/mastery.ts`
- Test: `app/test/mastery.test.ts`

**Interfaces:**
- Produces:
  - `nextState(current: MasteryRow, attempt: Attempt, retainGapDays: number): MasteryRow`
  - `applyDecay(row: MasteryRow, now: Date, intervalDays: number): MasteryRow`
  - `type MasteryState = 'unseen'|'attempted'|'correct'|'retained'|'decayed'`

- [ ] **Step 1: Write the failing tests**

```ts
it("promotes to correct on a closed_untimed correct attempt", () => {
  expect(nextState(row("unseen"), att({ conditions: "closed_untimed", correct: true }), 7).state)
    .toBe("correct");
});

it("NEVER promotes to retained from closed_untimed, however many times", () => {
  let r = row("correct", { lastCorrectAt: daysAgo(30) });
  for (let i = 0; i < 5; i++) r = nextState(r, att({ conditions: "closed_untimed", correct: true }), 7);
  expect(r.state).toBe("correct");
});

it("promotes to retained on a second closed_timed correct after the gap", () => {
  const r = row("correct", { lastTimedCorrectAt: daysAgo(10) });
  expect(nextState(r, att({ conditions: "closed_timed", correct: true }), 7).state).toBe("retained");
});

it("does not promote to retained inside the gap", () => {
  const r = row("correct", { lastTimedCorrectAt: daysAgo(2) });
  expect(nextState(r, att({ conditions: "closed_timed", correct: true }), 7).state).toBe("correct");
});

it("demotes retained to attempted on a failed closed-book attempt", () => {
  expect(nextState(row("retained"), att({ conditions: "closed_timed", correct: false }), 7).state)
    .toBe("attempted");
});

it("open-book attempts never change state", () => {
  const r = row("attempted");
  expect(nextState(r, att({ conditions: "open", correct: true }), 7)).toEqual(r);
});

it("decay leaves unseen alone and moves correct to decayed", () => {
  expect(applyDecay(row("unseen"), now, 14).state).toBe("unseen");
  expect(applyDecay(row("correct", { lastCorrectAt: daysAgo(30) }), now, 14).state).toBe("decayed");
});
```

- [ ] **Step 2: Run to verify they fail. Step 3: implement `mastery.ts`. Step 4: run to verify they pass.**

- [ ] **Step 5: Commit**

```bash
git add app/src/domain/mastery.ts app/test/mastery.test.ts
git commit -m "feat: mastery state machine with condition-tiered promotion"
```

---

### Task 6: Spacing and scheduler

Pure functions over rows. Weighted scoring, not lexicographic ordering.

**Files:**
- Create: `app/src/domain/spacing.ts`, `app/src/domain/scheduler.ts`
- Test: `app/test/scheduler.test.ts`

**Interfaces:**
- Produces:
  - `intervalDays(daysToExam: number): number` — contracting; ~21–35 at 180 days out, ~14–21 at 100, ~7 at 40.
  - `scoreStatement(s: ScoredInput, now: Date): number`
  - `buildQueue(inputs: ScoredInput[], capacityMinutes: number, now: Date): QueueItem[]`
  - `type QueueItem = { statementId: number; action: 'learn'|'retrieve'|'drill'|'paper'; reason: string; estimatedMinutes: number }`

Weights are exported named constants, not literals — the spec calls them tunable.

- [ ] **Step 1: Write the failing tests**

```ts
it("contracts the spacing interval as the exam approaches", () => {
  expect(intervalDays(180)).toBeGreaterThan(intervalDays(100));
  expect(intervalDays(100)).toBeGreaterThan(intervalDays(40));
  expect(intervalDays(40)).toBeLessThanOrEqual(10);
});

it("weights unseen heavily but does not let it starve decayed work", () => {
  const q = buildQueue([...manyUnseen(400), oneBadlyDecayed()], 120, now);
  expect(q.map(i => i.statementId)).toContain(oneBadlyDecayed().statementId);
});

it("respects the daily capacity in minutes", () => {
  const q = buildQueue(manyUnseen(400), 120, now);
  expect(q.reduce((t, i) => t + i.estimatedMinutes, 0)).toBeLessThanOrEqual(120);
});

it("keeps core content warm after its Paper 1 because Paper 2 assesses everything", () => {
  const afterPaper1 = new Date("2027-05-12");
  const q = buildQueue([coreStatement({ assessedOnPaper1: true, subject: "4BI1" })], 120, afterPaper1);
  expect(q).toHaveLength(1);
});

it("boosts a statement whose recent failures share an error category", () => {
  const plain = scoreStatement(decayedStatement({ recentErrors: [] }), now);
  const clustered = scoreStatement(decayedStatement({ recentErrors: ["sig_figs","sig_figs","sig_figs"] }), now);
  expect(clustered).toBeGreaterThan(plain);
});

it("frames a clustered item as a drill on the error, not the topic", () => {
  const q = buildQueue([decayedStatement({ recentErrors: ["sig_figs","sig_figs","sig_figs"] })], 120, now);
  expect(q[0].action).toBe("drill");
  expect(q[0].reason).toMatch(/sig/i);
});

it("gives every queue item an action and a reason", () => {
  for (const item of buildQueue(mixedInputs(), 120, now)) {
    expect(item.action).toBeTruthy();
    expect(item.reason).toBeTruthy();
  }
});
```

- [ ] **Step 2: Run to verify they fail. Step 3: implement. Step 4: run to verify they pass.**

- [ ] **Step 5: Commit**

```bash
git add app/src/domain/ app/test/scheduler.test.ts
git commit -m "feat: contracting spacing and weighted scheduler with capacity"
```

---

### Task 7: Attempt recording and the confirmation queue

Where the hard rule is enforced in code.

**Files:**
- Create: `app/src/db/attempts.ts`, `app/src/routes/log.ts`
- Test: `app/test/attempts.test.ts`

**Interfaces:**
- Consumes: Task 1 schema, Task 5 `nextState`.
- Produces:
  - `recordAttempt(db, input: AttemptInput): Promise<number>`
  - `listPending(db): Promise<PendingAttempt[]>`
  - `confirmAttempt(db, id: number, edits?: Partial<AttemptInput>): Promise<void>` — flips `ai_pending` to `ai_confirmed` and only then recomputes mastery.
  - `recomputeMastery(db, statementIds: number[]): Promise<void>`

- [ ] **Step 1: Write the failing tests**

```ts
it("does not let a pending AI attempt touch mastery", async () => {
  await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
  expect(await masteryOf(db, 1)).toBe("unseen");
});

it("applies mastery only once the student confirms", async () => {
  const id = await recordAttempt(db, aiDraft({ statementId: 1, correct: true, conditions: "closed_timed" }));
  await confirmAttempt(db, id);
  expect(await masteryOf(db, 1)).toBe("correct");
});

it("excludes pending rows from every mastery read", async () => {
  await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
  const { results } = await db.prepare(
    "SELECT COUNT(*) AS n FROM mastery WHERE state <> 'unseen'").all();
  expect(results[0].n).toBe(0);
});

it("records one mark_loss row per lost mark", async () => {
  const id = await recordAttempt(db, manual({ marksAvailable: 4, marksAwarded: 1, losses: [
    { statementId: 1, errorCategory: "sig_figs" },
    { statementId: 1, errorCategory: "missing_unit" },
    { statementId: 2, errorCategory: "command_word_ignored" },
  ]}));
  expect(await countLosses(db, id)).toBe(3);
});
```

- [ ] **Step 2: Run to verify they fail. Step 3: implement. Step 4: run to verify they pass.**

- [ ] **Step 5: Commit**

```bash
git add app/src/db/attempts.ts app/src/routes/log.ts app/test/attempts.test.ts
git commit -m "feat: attempt recording with enforced confirmation gate"
```

---

### Task 8: Claude marking client

**Files:**
- Create: `app/src/marking/claude.ts`, `app/src/marking/prompt.ts`, `app/src/marking/schema.ts`
- Test: `app/test/marking.test.ts`

**Interfaces:**
- Produces: `diagnosePaper(env, input: PaperDiagnosisInput): Promise<DiagnosisResult>` where `PaperDiagnosisInput = { subject, paperRef, scriptImages: string[], markSchemeText: string, statements: SpecStatement[] }` and `DiagnosisResult = { questions: QuestionDiagnosis[]; cacheReadTokens: number }`.
- `QuestionDiagnosis = { number, marksAvailable, marksAwarded, questionType, statementCodes: string[], losses: {statementCode, errorCategory, explanation}[], unmapped: boolean }`

Tests mock `fetch`; no real API call runs in CI.

- [ ] **Step 1: Write the failing tests**

```ts
it("sends one request for the whole paper, not one per question", async () => {
  const f = mockFetch(validResponse());
  await diagnosePaper(env, paperWith(12));
  expect(f).toHaveBeenCalledTimes(1);
});

it("sends the model, effort, thinking and fallback the spec fixes", async () => {
  const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
  expect(body.model).toBe("claude-opus-5-5");
  expect(body.output_config.effort).toBe("high");
  expect(body.thinking).toEqual({ type: "adaptive" });
  expect(body.fallbacks).toBe("default");
});

it("puts the stable prefix before the volatile script so caching can hit", async () => {
  const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
  const marked = body.system.filter((b: any) => b.cache_control);
  expect(marked.length).toBeGreaterThan(0);
  expect(JSON.stringify(body.system)).toContain("spec statement");
});

it("rejects a statement code that is not in the spine", async () => {
  mockFetch(responseWithStatementCode("9.99Z"));
  await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/unknown statement code/i);
});

it("marks a question unmapped rather than dropping it", async () => {
  mockFetch(responseWithNoStatementsFor("Q7"));
  const r = await diagnosePaper(env, aPaper());
  expect(r.questions.find(q => q.number === "Q7")!.unmapped).toBe(true);
});

it("reports cache read tokens so a silent cache miss is visible", async () => {
  mockFetch(validResponse({ cache_read_input_tokens: 4096 }));
  expect((await diagnosePaper(env, aPaper())).cacheReadTokens).toBe(4096);
});
```

- [ ] **Step 2: Run to verify they fail.**

- [ ] **Step 3: Implement the three modules**

`schema.ts` holds the structured-output JSON schema for `DiagnosisResult`. `prompt.ts` builds system blocks in stable-first order — taxonomy, then the subject's statement list, then the mark scheme, with `cache_control: {type: "ephemeral"}` on **the taxonomy block and the statement-list block** — not on the mark scheme, which is stable only within one paper and, since we make one request per paper, would be written at the cache-write premium and never read — and puts the script images in `messages`. `claude.ts` calls `client.beta.messages.stream(...).finalMessage()` via `@anthropic-ai/sdk` (streaming, not `messages.create`: one paper's diagnosis plus adaptive thinking runs well past the non-streaming timeout), validates every returned statement code against the spine, and throws on an unknown one. It also enforces design 7.2a: a levels-marked question returns level descriptors and its per-mark points are dropped, and the reverse for every other type.

- [ ] **Step 4: Run to verify they pass.**

- [ ] **Step 5: Commit**

```bash
git add app/src/marking app/test/marking.test.ts
git commit -m "feat: Claude paper diagnosis with cached prefix and code validation"
```

---

### Task 9: Capture pipeline

**Files:**
- Create: `app/src/routes/capture.ts`
- Test: `app/test/capture.test.ts`

**Interfaces:**
- Consumes: Task 2's upload endpoint, Task 8 `diagnosePaper`, Task 7 `recordAttempt`.
- Produces: `processCapture(env, captureId: number): Promise<{ pendingIds: number[] }>`

- [ ] **Step 1: Write the failing tests**

```ts
it("writes every diagnosed question as ai_pending", async () => {
  const { pendingIds } = await processCapture(env, captureId);
  for (const id of pendingIds) expect(await originOf(db, id)).toBe("ai_pending");
});

it("stores no mark-scheme or question text in D1", async () => {
  await processCapture(env, captureId);
  const dump = await dumpAllText(db);
  expect(dump).not.toContain(MARK_SCHEME_SENTINEL);
});

it("records the capture as failed and keeps the upload when diagnosis throws", async () => {
  mockDiagnosisToThrow();
  await expect(processCapture(env, captureId)).rejects.toThrow();
  expect(await statusOf(db, captureId)).toBe("failed");
  expect(await r2Has(env, keyOf(captureId))).toBe(true);
});
```

- [ ] **Step 2: Run to verify they fail. Step 3: implement. Step 4: run to verify they pass.**

- [ ] **Step 5: Commit**

```bash
git add app/src/routes/capture.ts app/test/capture.test.ts
git commit -m "feat: capture to diagnosis to pending-attempt pipeline"
```

---

### Task 10: Read APIs and the nightly decay job

**Files:**
- Create: `app/src/routes/today.ts`, `app/src/routes/coverage.ts`, `app/src/cron.ts`
- Modify: `app/wrangler.jsonc` — add the Cron Trigger
- Test: `app/test/read-apis.test.ts`

**Interfaces:**
- Produces: `GET /api/today`, `GET /api/coverage`, and a `scheduled` handler running `applyDecay` across all statements.

- [ ] **Step 1: Write the failing tests**

```ts
it("reports coverage per subject and never pools subjects", async () => {
  const c = await getJson("/api/coverage");
  expect(Object.keys(c)).toEqual(expect.arrayContaining(["4BI1", "4CH1", "4PH1", "J277"]));
  expect(c.total).toBeUndefined();
});

it("reports coverage against a planned trajectory, not against zero", async () => {
  const c = await getJson("/api/coverage");
  expect(c["4BI1"]).toHaveProperty("onTrack");
  expect(c["4BI1"]).toHaveProperty("targetByNow");
});

it("the nightly job decays stale statements", async () => {
  await seedCorrectLongAgo(db, 1);
  await runScheduled(env);
  expect(await masteryOf(db, 1)).toBe("decayed");
});
```

- [ ] **Step 2: Run to verify they fail. Step 3: implement. Step 4: run to verify they pass.**

- [ ] **Step 5: Commit**

```bash
git add app/src/routes app/src/cron.ts app/wrangler.jsonc app/test/read-apis.test.ts
git commit -m "feat: today and coverage APIs, nightly decay job"
```

---

### Task 11: Calibration, disagreement flags and teacher escalation

The spec's §7.2 layers 3 and 4. Task 1 created `mark_reading` and nothing used
it; without this task the design's whole answer to self-marking accuracy is
absent from the build.

**Files:**
- Create: `app/src/domain/calibration.ts`, `app/src/routes/calibration.ts`
- Test: `app/test/calibration.test.ts`

**Interfaces:**
- Consumes: Task 1 `mark_reading`, Task 7 attempts.
- Produces:
  - `recordReading(db, attemptId: number, source: 'self'|'ai'|'teacher', marks: number): Promise<void>`
  - `calibrationBias(db, since: Date): Promise<{ meanGapPercent: number; sampleSize: number } | null>`
  - `disagreements(db, thresholdMarks: number): Promise<Disagreement[]>`
  - `escalationList(db, now: Date, limit: number): Promise<Escalation[]>`

- [ ] **Step 1: Write the failing tests**

```ts
it("reports mean generosity across paired self and teacher readings", async () => {
  await pairReadings(db, [[12, 10], [8, 7], [16, 14]]); // self, teacher
  const b = await calibrationBias(db, longAgo);
  expect(b!.meanGapPercent).toBeCloseTo(13.5, 0);
  expect(b!.sampleSize).toBe(3);
});

it("returns null rather than a fake number when there are no paired readings", async () => {
  expect(await calibrationBias(db, longAgo)).toBeNull();
});

it("flags a disagreement only above the threshold", async () => {
  await pairReadings(db, [[12, 8]], "ai");
  expect(await disagreements(db, 3)).toHaveLength(1);
  expect(await disagreements(db, 5)).toHaveLength(0);
});

it("escalates only levels-marked answers, highest stakes first", async () => {
  await seedAttempts(db, [
    { type: "short", gap: 9 },
    { type: "extended_levels", gap: 4 },
    { type: "extended_levels", gap: 7 },
  ]);
  const e = await escalationList(db, now, 3);
  expect(e.every(x => x.questionType === "extended_levels")).toBe(true);
  expect(e[0].gap).toBe(7);
});

it("caps the fortnightly escalation list so it stays actionable", async () => {
  await seedManyLevelsDisagreements(db, 40);
  expect(await escalationList(db, now, 3)).toHaveLength(3);
});

it("mastery follows the self reading, not the AI or teacher one", async () => {
  const id = await recordAttempt(db, manual({ statementId: 1, correct: true, conditions: "closed_timed" }));
  await recordReading(db, id, "ai", 0);
  await recomputeMastery(db, [1]);
  expect(await masteryOf(db, 1)).toBe("correct");
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx vitest run test/calibration.test.ts`
Expected: FAIL — not defined.

- [ ] **Step 3: Implement `calibration.ts` and its routes**

`GET /api/calibration` returns the bias figure or null; `GET /api/escalations` returns the capped list.

- [ ] **Step 4: Run to verify they pass**

- [ ] **Step 5: Commit**

```bash
git add app/src/domain/calibration.ts app/src/routes/calibration.ts app/test/calibration.test.ts
git commit -m "feat: marking calibration, disagreement flags and teacher escalation"
```

---

### Task 12: UI and deploy

**Files:**
- Create: `app/public/index.html`, `app/public/app.js`, `app/public/style.css`
- Test: `app/test/e2e.test.ts`

Three screens, mobile-first: **Today** (queue, each item showing its action
and reason), **Log** (upload, the confirmation queue, and the per-question
**mark-point tick list** — she ticks the points she wrote and the score is
computed; there is no field for her to type a score into), **Coverage** (per
subject against trajectory, with the calibration bias figure and the current
teacher-escalation list).

- [ ] **Step 1: Write a failing end-to-end test**

```ts
it("walks upload to confirmation to coverage change", async () => {
  const before = await getJson("/api/coverage");
  await uploadFixtureScript();
  const pending = await getJson("/api/pending");
  await confirmAll(pending);
  expect((await getJson("/api/coverage"))["4BI1"].unseen).toBeLessThan(before["4BI1"].unseen);
});
```

- [ ] **Step 2: Run to verify it fails. Step 3: build the three screens. Step 4: run to verify it passes.**

- [ ] **Step 5: Deploy and put Cloudflare Access in front of it**

Run: `cd app && npx wrangler deploy`. Configure Access for the single user's email.

- [ ] **Step 6: Run one real past paper through it end to end and record the measured cost**

Compare the measured per-paper cost against the design's 20–30p estimate and write the real figure into §7.8. If it is far off, say so.

- [ ] **Step 7: Commit**

```bash
git add app/public app/test/e2e.test.ts docs/superpowers/specs/2026-11-30-revision-tool-design.md
git commit -m "feat: three-screen UI, deploy behind Access, record measured cost"
```

---

## Deferred items that are PRECONDITIONS on any further subject spine

Two items were deferred in the first build (ledger: `.superpowers/sdd/2026-11-30-revision-tool/progress.md`,
Task 3 minors) and stay deferred — but neither may stay deferred past the task that seeds a **History (1HI0)** or
**English Literature (0992)** statement spine. They are preconditions on that task, not loose ends:

1. **Real History and Cambridge paper codes.** `1HI0/1`, `/2`, `/3` are placeholders; the real codes are
   option-dependent (`/10`–`/13`, `/2A`–`/2W`, `/30`–`/33`), and Cambridge `0992` is seeded as three papers
   (22/32/42) although a candidate sits either 22 or 32+42. Decay intensity, the plan end and paper proximity are
   all derived from a statement's *assessing papers*, so a History spine on placeholder papers would decay against
   dates that are not hers, and a wrong Cambridge combination would warm content for a paper she never sits.
   Seeding a spine is what turns those rows from unused date-holders into live scheduler inputs.
2. **`active = 0` on statements a later extraction drops.** The seed upsert never deactivates a statement that has
   disappeared from the spec. Cambridge 0992 withdrew Issue 6 content; without this, that content stays `active = 1`
   for ever, so it keeps a place in the queue, in the coverage denominator and in the prompt's statement list.

Order either of them before the spine, or seed nothing for that subject.
