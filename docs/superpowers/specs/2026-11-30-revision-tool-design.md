# Revision tool — design

**Date:** 2026-11-30
**Status:** awaiting approval
**For:** one student, Year 11, sitting 7 subjects in the May/June 2027 series

> This repository is public. The student is referred to throughout as "the
> student". No personal data belongs in this repo; her actual revision data
> lives in D1, never in git.

---

## 1. Intent and the why

The student sits 18 exam papers between **10 May and 18 June 2027** — roughly
23 weeks from now. The goal is grade 9s.

The research in `reports/` and `research-notes/` establishes two things that
together determine what this tool must be.

**First, the top grade is won by not losing marks, not by knowing more.**
Across her actual specifications the 8→9 step is **9–17 raw marks on a whole
qualification** (J277 9, History 12, Biology 16, Chemistry 17, Physics 17) and
the 7→9 step is **18–34**. Examiner reports say those marks go on a short,
repeating list of procedural failures: missing units, unconverted prefixes,
answers not given to the required significant figures, "describe" written where
"explain" was asked, pseudocode submitted where OCR Exam Reference Language is
mandatory, a conclusion asserted rather than judged against stated criteria,
reliability confused with accuracy. These are nameable, countable and therefore
trackable.

**Second, students cannot tell what they know.** The cognitive-psychology
evidence is unambiguous that fluency inflates confidence without improving
recall, and that debiasing people by telling them about it has a poor record.
A tool that asks "how confident are you with nephrons?" is actively harmful: it
launders a feeling into a green tick.

So the tool's job is to hold two things the student cannot hold herself: a
**complete map of everything examinable**, and an **honest record of what she
has actually got right under test conditions**. Everything else — what to do
today, what is slipping, what is still untouched — is computed from those.

### Why now

23 weeks. Time-to-first-use matters more than feature completeness. A tool she
starts using in December and trusts by January is worth more than a better one
delivered in March.

---

## 2. Goals

1. **Complete coverage, enumerated.** Every examinable statement in every
   subject exists as a row. The student can always answer "what have I never
   been tested on?"
2. **Correctness, not exposure.** A statement is only "known" when there is a
   recorded correct answer under closed-book conditions behind it, and only
   "retained" when that is repeated after a gap.
3. **Errors become priorities.** Each lost mark is tagged to a fixed error
   taxonomy drawn from examiner reports, so patterns across subjects surface
   ("you have lost 11 marks to significant figures this month").
4. **The tool decides the next action.** She opens it and it tells her what to
   work on, computed from coverage gaps, time since last correct recall, the
   real date of the relevant paper, and her live error clusters.
5. **Logging is cheap.** Manual logging in well under a minute per paper; photo
   capture faster still.

## 3. Non-goals

- **Not a teaching tool.** It does not explain content. She has textbooks,
  teachers and video resources for that.
- **Not a question generator.** The decision in conversation was *capture, not
  generate*. There are ~60 real past papers per science subject once the
  regional "R" variants are counted; synthetic questions would be worse and
  off-spec.
- **Not a host for exam board content.** Pearson and OCR question text and mark
  schemes stay out of the database. We store *references* (paper, question
  number) and *her own* error records.
- **Not multi-user.** One student. No accounts system, no sharing, no teacher
  dashboard.
- **No gamification.** No streaks, points or badges. They reward logging rather
  than learning, and under time pressure that distinction matters.

## 4. Anti-goals — what would make this a failure even if it works

- **It becomes a data-entry chore and she abandons it in February.** This is
  the single most likely failure and every design decision should be weighed
  against it.
- **It tells her she is ready when she is not.** Any path by which unverified
  data reaches a "green" state is a defect, not a nice-to-have.
- **She games it** by logging easy wins to make the dashboard look good. The
  schema should make this visible rather than impossible — gaming is a signal
  of stress, not dishonesty.
- **It replaces thinking with tracking.** If she spends more time maintaining
  the tool than answering questions, it has failed.

## 5. Constraints

| Constraint | Consequence |
|---|---|
| 23 weeks to the first paper | Ship something usable in days. Phase 2 can wait. |
| Public repository | No personal data in git. Student data in D1 only. |
| Exam board copyright | Store question *references* and her own notes, never question or mark-scheme text. |
| Single user on a phone and a laptop | Mobile-first UI. No account system; Cloudflare Access is sufficient. |
| Maths and English boards unknown | Architecture must be spec-agnostic so those load later as data. |
| Handwriting OCR is unreliable | The model may draft; only the student commits. Non-negotiable. |

---

## 6. Approaches considered

Three, differing in **how evidence gets into the system**.

**A. Spec-spine with manual tagging.** Database holds every spec statement; she
logs losses against them by hand. Simplest, most reliable, no path for bad data.
Trades off friction — and friction is what kills adoption.

**B. Spec-spine with AI-assisted capture and marking.** She exports the marked
script from GoodNotes; Claude drafts log entries and diagnoses the working.
Much lower friction, and it addresses self-marking accuracy directly rather
than hoping for rigour. Risks bad data — contained by the hard rule in §7.1.

**C. Spec-spine with a pre-mapped question bank.** Additionally map real
past-paper questions to spec statements so she taps hit/miss per question. Best
experience; the mapping is an enormous data project likely to stall before she
has anything usable.

**Chosen: A and B together** (the student's brother's decision), with C
explicitly deferred and the schema shaped so C is additive.

A supplies the trustworthy floor; B removes the friction that would otherwise
end the project. The risk B introduces is contained by one hard rule, below.

**Why not C now:** it front-loads months of data work before first use, against
a 23-week runway. If A+B prove sticky by February, C can be added for the
highest-value subject only.

---

## 7. The design

### 7.1 The hard rule

**The model never commits. It drafts; the student confirms.**

Every AI-produced entry lands in a pending state and appears in a confirmation
queue. Nothing affects coverage, mastery or scheduling until she accepts it.
Low-confidence output is visually flagged. If it fails she falls back to manual
entry. There is no setting that turns this off.

### 7.1a Marking — the weakest link, and how it is handled

Everything downstream is computed from the marking. If the marking is
generous, the tool confidently points her at the wrong work. There is **no
published evidence** on whether students self-mark accurately, and a Royal
Society of Chemistry warning that they mostly transcribe mark schemes rather
than judge against them. So marking is not left to discipline. Three layers:

1. **She never enters a score.** Where the mark scheme gives 4 marks for 4
   points, she ticks which points she actually wrote; the score is computed.
   "Would I give myself 3?" is fudgeable at 10pm. "Did I write that the rate
   increases because collisions are more frequent — yes or no" is not.
2. **Claude diagnoses the working.** For calculation and written-method
   questions it identifies *where* the error is and what it costs — including
   **error-carried-forward**, which students systematically under-credit
   themselves on. Examiner reports confirm ECF is routinely applied. A correct
   "you earned 3 of 4 here" is more honest than her own marking in both
   directions.
3. **Bias is measured, not assumed.** Periodically a paper is marked twice —
   by her and by Claude or her teacher — and the gap is recorded. A standing
   8% generosity becomes a number on screen.

**Stratify by question type.** Short factual questions self-mark reliably —
she either wrote "mitochondria" or she didn't. Self-marking collapses on
**levels-marked extended responses** (History 16-markers, science 6-markers,
the J277 8-marker), which is exactly where the 8→9 marks live. There, Claude
gives an independent read presented as a **disagreement flag**, never a
verdict: *"You gave yourself 12; this read suggests 8–9, because no judgement
criteria were stated."* LLM marking against levels descriptors is not reliable
enough to be authoritative, and must not be built as though it is.

**Teacher escalation.** The tool flags the two or three answers each fortnight
where the stakes are highest and the self-mark least trustworthy, and tells her
to take those to her teacher. Teacher attention is her scarcest resource;
this spends it where it is worth most. *(Pending confirmation that this is
realistic for her school.)*

### 7.1b Capture — GoodNotes on iPad

She writes on past papers in **GoodNotes** on iPad with Apple Pencil. This is
better input than photographing paper: no shadows, no skew, high contrast,
and GoodNotes has its own handwriting text export, which is more dependable
than any recognition we would build.

**Capture the marking, not the answers, wherever possible.** The tool does not
need her essay on Elizabethan Catholicism; it needs which marks went and why.
"Q4c — 2/4" is a small structured recognition problem. A page of handwritten
prose is a hard one we mostly do not need to solve. Claude reads the full
working only for the questions where diagnosis is wanted.

**Paper for timed papers.** Her real exams are handwritten on paper, some of
them 1h50. Handwriting stamina and speed are real factors. There is no
evidence either way on how screen practice transfers, so the asymmetry
governs: **full timed papers on paper, everything else on iPad.** Paper
scripts are photographed; the iPad path is used for day-to-day work.

### 7.2 Data model (D1)

**`spec_statement`** — the content spine, the atomic unit of everything.
- `subject`, `code` (e.g. `4PH1 1.30P`, `J277 1.2.3`), `text`
- `paper` — `1`, `2`, or `either`. Drives scheduling urgency.
- `topic_path` — for grouping and navigation
- `active` — Issue 6 History removals are loaded but marked inactive, so the
  tool can tell her *"this is in your textbook and is no longer examinable"*,
  which is more useful than silently omitting it.

Seed counts, mechanically extracted: Biology **176**, Chemistry **182**,
Physics **195**, plus J277's topic tree and History at Issue 6. Maths and
English load once boards are known.

**`attempt`** — the evidence event. Nothing else writes mastery.
- `statement_id`, `date`, `source_ref` (e.g. "4BI1 1B Jun 2023 Q4c")
- `conditions` — `closed_timed` | `timed` | `open`. Only `closed_timed`
  advances mastery; this is enforced in the query, not the UI.
- `outcome` — `correct` | `partial` | `incorrect`
- `marks_available`, `marks_lost`
- `error_category_id` (nullable)
- `origin` — `manual` | `ai_confirmed`; `ai_pending` rows are excluded from all
  reads until confirmed.

**`error_category`** — fixed taxonomy, seeded from examiner reports, per
subject family. Examples: `missing_unit`, `sig_figs`, `prefix_conversion`,
`no_working_shown`, `described_not_explained`, `command_word_ignored`,
`data_not_quoted`, `erl_violation`, `algorithm_not_specified`,
`assertion_not_judgement`, `criteria_not_stated`, `accuracy_vs_reliability`,
`spag`. Fixed, not free text — that is what makes cross-subject patterns
visible.

**`mastery`** — derived, never written directly by the student.
`unseen → attempted → correct → retained → decayed`
Promotion to `retained` requires a second `correct` at `closed_timed` after a
gap of ≥N days. Decay is time-based, with the interval shrinking as the exam
approaches.

**`capture`** — R2 object key, subject, upload date, extraction status, link to
drafted attempts.

### 7.3 The scheduler

A daily queue, computed, not stored. Priority per statement combines:

- **Coverage gap** — `unseen` outranks everything. "All content, and she gets
  it right" is the brief; nothing untouched should survive to May.
- **Decay** — time since last `correct`, against a spacing interval that
  contracts as the exam nears (roughly 3–5 weeks in December, 2–3 in February,
  ~1 in April; derived from the spacing literature's "gap ≈ 10–20% of retention
  interval", with the caveat that the long-delay ratio is genuinely contested).
- **Paper proximity** — Paper 1 statements outrank Paper 2 statements in April,
  because Biology Paper 1 is 11 May and Biology Paper 2 is 10 June. Whole
  sub-topics are Paper-2-only (Physics: momentum, moments, all electrostatics,
  all sound, thermal/SHC, transformers, most astrophysics; Chemistry: the
  alcohols→carboxylic acids→esters→polyesters chain, bond energies,
  equilibrium, moles/gas volumes, titration). That is four weeks of extra
  runway on named content.
  **Caveat carried from the research:** defer *final consolidation* of this
  material, not first learning — it is also the hardest content and where
  grade 8/9 is decided.
- **Error cluster weight** — a statement whose recent failures share an error
  category is boosted, and the drill is framed around the error, not the topic.

### 7.4 What she sees

Three screens. Mobile-first.

**Today** — the queue. Each item says what to do and why it surfaced ("Nephron
structure — never tested", "Moments — last correct 24 days ago", "Sig figs —
7 marks lost across 3 subjects this fortnight").

**Log** — after a paper. Pick paper reference, set conditions, then per lost
mark: statement + error category. Or photograph the script and work the
confirmation queue.

**Coverage** — the honest picture. Per subject, per paper, counts by mastery
state. The number that matters is `unseen`, and it should visibly fall.

### 7.5 Stack

| Layer | Choice | Why |
|---|---|---|
| UI | Cloudflare Pages | Static, mobile-first, trivial deploys |
| API | Workers | Natural fit; no server to run |
| Data | D1 | Relational, a few thousand rows, free tier is ample |
| Scripts | R2 | GoodNotes exports; no egress cost |
| Marking & diagnosis | **Claude API** (`claude-opus-5-5`) | The student has credits. Far stronger than a small model at locating an error inside written working. |
| Auth | Cloudflare Access | One user. No password handling, no account system. |

**Claude API specifics** (via `@anthropic-ai/sdk` in the Worker, key held as a
Worker secret):

- **Model `claude-opus-5-5`** — $4/MTok in, $20/MTok out, **cache reads
  $0.20/MTok**.
- **Prompt caching is the cost lever.** The stable prefix per paper — mark
  scheme, relevant spec statements, error taxonomy, her error history — is
  cached; only the image of her working and the question vary. Cache
  `tools → system → messages` in that order, volatile content last. Verify
  with `usage.cache_read_input_tokens`; if it is zero across repeat calls,
  something is silently invalidating the prefix.
- **Adaptive thinking** (`thinking: {type: "adaptive"}`) with
  `output_config: {effort: "high"}` — Opus 5.5 defaults to `medium`, which is
  too shallow for locating an error inside a multi-step calculation.
- **Structured outputs** (`output_config.format`) so a diagnosis returns typed
  JSON mapped to `error_category`, not prose to parse.
- **Server-side refusal fallback** (`fallbacks: "default"` with beta
  `server-side-fallback-2026-07-01`) so a classifier false-positive doesn't
  surface to the student as a broken screen.
- **Cost estimate, to be replaced by measurement:** order of a few pence per
  diagnosed question, ~20–30p per paper, perhaps £15–25 across the whole
  runway. Thinking tokens bill as output, so measure on the first ten real
  papers before trusting this.
- **Privacy note:** images of her handwritten work are sent to the Anthropic
  API. Acceptable for personal use, but a decision to take knowingly.

**Why Claude API over Workers AI.** Not a capability dismissal — Workers AI
hosts serious multimodal models (Inkling 2 Small: 594B MoE, 18B active, 1M
context, vision, reasoning on by default; Qwen 3.8 27B vision) at $0.011 per
1,000 neurons with 10,000 neurons/day free. The reasons are:

1. **Prompt caching fits the workload structurally.** Every marking call
   resends the same mark scheme, spec statements, taxonomy and history. Cache
   reads at $0.20/MTok make that nearly free; this is the biggest cost lever
   in the design.
2. **The credits already exist**, so "cheaper" is not a real argument for the
   alternative.
3. **This is the accuracy-critical path.** A wrong diagnosis actively misleads
   her. Where one option is probably more accurate and both are effectively
   free, take the accurate one.

**Workers AI stays as a documented fallback.** If credits run out before June,
swapping the diagnosis call to Inkling 2 Small must be a config change, not a
rewrite. Keep the model call behind one interface.

**Unbenchmarked — resolve with data, not judgement.** Neither model has been
tested on this student's actual handwriting. Run the first ten real papers
through both and compare against her teacher's marks before committing.

**Deliberately unused:** KV (D1 covers it), Durable Objects (no coordination
problem exists for a single user), Queues (revisit if diagnosis latency becomes
annoying — an external call plus thinking is likely 10–30s, which may warrant
async handling).

---

## 8. Open questions — need answers, do not block the build

These are data, not architecture. The system is spec-agnostic by construction.

1. **Maths and English boards.** Without them, "all content" covers five of
   seven subjects.
2. **Which History Paper 3 option** — Russia (30) or Germany (31). The entry
   code makes it certain only one is sat.
3. Whether her school has already run mocks with question-level analysis that
   could seed the first coverage picture rather than starting from zero.

## 9. Left to the builder

- Exact spacing-interval function. The research gives a defensible range, not a
  formula; make it a tunable constant, not a magic number.
- Extraction prompt and confidence thresholds for Workers AI.
- Whether the first seed is all seven subjects or the three sciences first.
  Recommend sciences first: their statement lists are already extracted and
  verified.
- Mechanical extraction of spec statements from the PDFs in `specs/`
  (`pdftotext -layout` worked for the researcher).
