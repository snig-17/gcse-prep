# Decisions taken on the owner's behalf

Every ruling made while executing `docs/superpowers/plans/2026-11-30-revision-tool.md`,
in the order made, with what each costs if wrong. Extracted from the execution ledger
so it survives: the ledger itself is gitignored scratch.

**Four findings are still open — see the end.**

- ### Rulings
- **F1** Ruling: T1's constraint test must insert a valid `question_id` first, so
- **F2** Ruling: extraction functions take absolute paths; tests resolve them
- **F3** Ruling: Task 7 owns `GET /api/pending`, since it owns `listPending`
- **F4** Ruling: domain types use camelCase, D1 columns stay snake_case, and
- **F5** Ruling: the `origin <> 'ai_pending'` filter is added to Task 10's
- Concerns triaged as observations, not correctness/scope. Rulings:
- Ruling: keep `@cloudflare/vitest-pool-workers` despite its rename banner — it works and every later task's test harness depends on it; a mid-plan codemod risks the foundation for a cosmetic gain. — Cost if wrong: a rename codemod later.
- Ruling: `--legacy-peer-deps` must be recorded in the repo so `npm ci` is reproducible — flagged to the reviewer rather than fixed by the controller. — Cost if wrong: a fresh clone fails to install.
- Ruling: compat date 2026-08-01 stands (installed workerd rejects later dates). — Cost if wrong: a newer runtime feature is unavailable; bump at deploy.
- Ruling: `database_id` placeholder is expected until Task 12 deploy. — Cost if wrong: none now.
- Ruling: upgraded the "parametrise the CHECK tests" Minor into fix round 1 — the five
- Ruling: the spike cannot be completed as written from this session — proving an iOS
- Ruling: the upload endpoint is NOT throwaway — Task 9 consumes it — so it gets a full
- Ruling: **48 is correct; the plan was wrong.** Verified directly — `pdftotext -layout` +
- Ruling: approved a second node-environment vitest project for the extraction tests —
- Ruling (load-bearing, made before Task 8 because it touches the schema): ADD a nullable
- Ruling: uneven per-bullet granularity ACCEPTED as-is. A structured sub-item model would
- Ruling: a correct attempt dated at or before current.updatedAt establishes NO timed evidence.
- Ruling: MINOR 5 ruled IN (export a decay-interval constant) because Task 6 is next and would
- paper-level diagnosis. Ruling: implement lastFailureAt, gate evidence strictly after it.
- Ruling: incremental fold-in of unapplied evidence (not full replay) ACCEPTED — a replay would
- Ruling: I promoted the interval-scoping note from out-of-scope to a live bug. With 4 subjects
- request per paper that entry is written at 1.25-2x and never read. Ruling: breakpoints on the
- generic buckets cannot. Ruling: use the 13 verbatim, export {key,label,subject_family}, seed
- Ruling: stream with .finalMessage(), budget 64000.
- Important 4 — no completeness check. Ruling: optional expectedTotalMarks from exam_paper.max_marks,
- Ruling: subject_family mapping (science/computing/humanities/all) ACCEPTED — the spec does not
- Ruling: PDF gap resolved with Claude's native document block (no rasteriser). Reviewer added the
- IN HER WORK. Ruling: anchor per subject to that subject's EARLIEST paper minus the buffer,
- Ruling (R28): OPEN CRITICAL — `paper` Today cards write `closed_timed` from a button press.
- Ruling (R29): OPEN IMPORTANT — a sub-top-band levels answer DEMOTES retained statements and
- Ruling (R30): OPEN IMPORTANT — /api/attempts accepts a future-dated self-test with no bound, in
- Ruling (R31): OPEN IMPORTANT — `questionType` is an unverified model label that now solely gates
- Ruling (R32): judgement calls 2 (floored band midpoint), 4 (ESCALATION_MIN_GAP no longer a
- Ruling (R33): minor 1's content is fixed but its test is weaker than the wave reported — the
