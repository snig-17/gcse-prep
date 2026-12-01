# Decisions taken on the owner's behalf

Every ruling made while executing `docs/superpowers/plans/2026-11-30-revision-tool.md`,
in the order made, with what each costs if wrong. Extracted from the execution ledger
so it survives: the ledger itself is gitignored scratch.

**All four open findings are now closed — see R34 at the end.**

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
- Ruling (R28, CLOSED by R34): OPEN CRITICAL — `paper` Today cards write `closed_timed` from a button press.
- Ruling (R29, CLOSED by R34): OPEN IMPORTANT — a sub-top-band levels answer DEMOTES retained statements and
- Ruling (R30, CLOSED by R34): OPEN IMPORTANT — /api/attempts accepts a future-dated self-test with no bound, in
- Ruling (R31, CLOSED by R34): OPEN IMPORTANT — `questionType` is an unverified model label that now solely gates
- Ruling (R32): judgement calls 2 (floored band midpoint), 4 (ESCALATION_MIN_GAP no longer a
- Ruling (R33): minor 1's content is fixed but its test is weaker than the wave reported — the
- Ruling (R34): the four open findings are FIXED, one wave, in that order. R28: `closed_timed` out of `SELF_TEST_CONDITIONS` (the boundary, not the view), and the `paper` card gets a link to the Log screen instead of a record button, with no default condition for an unknown action. — Cost if wrong: she cannot record a timed check from Today at all, which is the point: it is an upload.
- Ruling (R34a): `ESTIMATED_MINUTES.paper` stays 8 — it is one statement's share of a sitting she uploads, not the cost of a button. Raising it to a whole paper's length would drop every `paper` item out of a 60-minute day and silently hide the `correct` and `decayed` work that needs a timed check. — Cost if wrong: a day of several `paper` items reads as several sittings rather than one; the card says to sit and upload the paper either way.
- Ruling (R34b): R29 abstains on a sub-top band (`statements: []`) rather than crediting partially — a levels mark scheme attributes nothing per statement, so there is nothing honest to credit; the marks and the escalation entry carry the answer instead. — Cost if wrong: a strong levels answer advances no coverage; the teacher check it is queued for is what 7.2a says settles it.
- Ruling (R34c): R30's future bound goes in `validate()`, not `recordSelfTest`, so it covers every attempt shape, and `FULL_ISO`/`FUTURE_SLACK_MS` are exported from `db/attempts` for `routes/captures.ts` to import. Five test files pin the wall clock into her spring-2027 timeline (`test/helpers/clock.ts`) rather than their fixtures being dragged into the past. — Cost if wrong: a genuinely mis-set device clock more than 12 hours fast loses the attempt, with an error that says why.
- Ruling (R34d): R31 raises a notice and does NOT relabel the question. The bands are no more trustworthy than the label; picking one over the other would be the same mistake with the sign reversed, so she is told to open the mark scheme and escalate. The 6-mark threshold is a heuristic (`LEVELS_LIKELY_MARKS`), which is why it warns and never refuses. — Cost if wrong: an occasional notice on a long question that really does have per-mark points.
- ~~Ruling (R34e)~~ **CORRECTED by R35e — its justification was false.** It read: "a manual FULL-attempt POST (`paperId` + `questionNumber`) can still claim `closed_timed`. That is §7.3's logged paper and the state machine's intended input; it is not reachable from any screen, and the self-test shape — the one the UI uses — cannot claim it. Flagged, not changed." The reachability claim was wrong: the case it protected does not exist.
- Ruling (R35e): the self-test-paper half of R34e is CLOSED, in `resolveQuestion` (`db/attempts.ts`), the one place every attempt shape resolves its paper. R34e justified leaving it as "a manual log of a paper sat before the tool existed", and there is no such case to protect: nothing creates a `paper` row except a capture (`routes/capture.ts` `findOrCreatePaper`) or the synthetic self-test paper (`db/attempts.ts` `findOrCreateSelfTestPaper`), and an unknown `paperId` is a 400. So the only upload-free form the hole had was writing `closed_timed` against the `SELF/<subject>` paper — a self-test laundered into timed evidence, twice 9 days apart for `retained`, with no upload, no mark scheme and no clock. Manual `closed_timed` against a real capture's paper REMAINS ACCEPTED BY DESIGN: it is §7.3's logged paper, and it is how the calibration suite represents a genuine timed sitting (the broader guard — `closed_timed` requires `origin === "ai_pending"` or a `captureId` — fails 31 of those tests, so that shape is intended input, not the hole). — Cost if wrong: a caller who wants to log a real timed sitting against the self-test paper's id cannot, and must use the paper she actually sat.
- Ruling (R36): the Finding-A fix DEVIATED from what I specified, and the deviation is better. I prescribed returning `{statements: [], losses: []}` from `attribution()`. The implementer refused, on the grounds that emptying `statements` also destroys the record of which statements the answer touched — so a TOP-band pick, which the reveal card promises "credits every topic", would credit nothing. The re-reviewer tested the refusal rather than taking it on trust: it applied my line (restricted to levels-with-marks-lost) and "a top-band pick on the same draft still credits the statements it covers" FAILED; the unconditional version additionally broke 5 non-levels e2e tests. The rule now lives in `confirmAttempt` — for `extended_levels`, statements and losses come from the confirming act or not at all — which is at the boundary as required and preserves the draft's record. `confirmAttempt` has exactly one caller, so there is no other path. — Cost if wrong: none identified; my own instruction was the worse option, twice over.
- Ruling (R37): R35e OVERSTATES. It calls the self-test paper "the only upload-free form". Manual `closed_timed` against an existing real capture's paper id is also upload-free per attempt and is still accepted — R35e does say that remains by design, so it is stated openly, but the "only" is wrong. Recording the correction rather than quietly editing it. — Cost if wrong: a reader of this file over-trusts how narrow the remaining path is.
- Ruling (R38): the `questionType`-edit bypass and the unpinned losses half are being CLOSED rather than deferred, though the re-reviewer rated them optional and said not to block. The losses hole is the EIGHTH instance in this build of live code with no test that can fail, which is the one pattern that has produced real defects at every layer; and the bypass reopens Finding A, which took three attempts to close. Both are cheap. — Cost if wrong: two small changes late in the branch, each mutation-verified.
- Ruling (R39): I did NOT dispatch a further full re-review for R38's two changes — a test fixture and a two-line guard. Every earlier fix got one. I am naming the exception rather than letting it pass silently. — Cost if wrong: two small changes carry implementer-reported evidence only. **Partly discharged by R40.**
- Ruling (R40): rather than leave R39's exception resting on the implementer's own report, I re-ran both mutations myself in a throwaway copy. Dropping the losses abstention from `confirmAttempt` fails BOTH levels tests (`expected 'attempted' to be 'retained'`), so the fixture now pins both halves independently; reverting `levels` to `(edits.questionType ?? cur.questionType)` fails exactly the new relabelling test and nothing else. Baseline 494/494 in the `workers` project (514 across both projects). — Cost if wrong: nothing further; this is evidence, not a decision, and it is the only fix round in the branch whose verification is mine rather than a reviewer's.
