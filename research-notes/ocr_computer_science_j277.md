# OCR GCSE (9-1) Computer Science J277 — Assessment architecture and grade 8/9 preparation strategy (May/June 2027 series)

**Primary source used throughout:** the official specification PDF on disk — *Cambridge OCR Level 1/Level 2 GCSE (9-1) in Computer Science, J277, Version 3.1 (May 2026)*, read directly at `/root/.claude/uploads/4523eb77-4219-5fb9-9e86-7f760f5c41e6/79c8dd00-558027-specification-gcse-computer-science-j277.pdf`. Public copy: [OCR J277 specification PDF](https://www.ocr.org.uk/images/558027-specification-gcse-computer-science-j277.pdf). Page references below are **printed page numbers** of that document.

**Important research limitation (affects every web-sourced item below):** this session's network blocked direct fetching of `ocr.org.uk`, `savemyexams.com`, `physicsandmathstutor.com`, `papafy.com` and other hosts (DNS/proxy refusal, HTTP 403 on the CONNECT tunnel). All non-spec findings therefore come from **web-search result summaries and snippets of those documents**, not from reading the documents end-to-end. Where that matters I have flagged it. The examiners' report content below is genuine quoted snippet material from the OCR PDFs, but it is **partial** — nobody read the full reports. Anyone finalising the briefing should open the OCR PDFs directly (URLs given).

---

## 1. Precise assessment structure: components, duration, marks, weighting, question styles, tiering

### Takeaway
J277 is **untiered**, assessed by **two 80-mark written papers of 1h30 each, 50% weighting each (160 marks total)**, both non-calculator, both all-questions-mandatory. There is no coursework/NEA contributing marks. Paper 2 alone is split into Section A (50 marks) and Section B (30 marks).

### Cited Findings
- "Students take J277/01 and J277/02 to be awarded the OCR GCSE (9-1) in Computer Science." — J277 spec p.5 (section 2a)
- **J277/01 "Computer systems":** Written paper, **1 hour 30 minutes, 80 marks, 50% of total GCSE**. "This is a non-calculator paper. All questions are mandatory. This paper consists of multiple choice questions, short response questions and extended response questions." — J277 spec p.5
- **J277/02 "Computational thinking, algorithms and programming":** Written paper, **1 hour 30 minutes, 80 marks, 50% of total GCSE**. Non-calculator. "This paper has two sections: Section A and Section B. Students must answer both sections. All questions are mandatory." — J277 spec p.5
- Section 3a detail: J277/01 "is an externally assessed written examination testing AO1 and AO2… The question paper will consist of short and medium answer questions. There will also be **one 8-mark extended response question**. This question will enable students to demonstrate the ability to construct and develop a sustained line of reasoning." — J277 spec p.23
- Section 3a detail: J277/02 "is an externally assessed written examination testing AO1, AO2 and AO3… **Section A is worth 50 marks**, and assesses students' knowledge and understanding of concepts of Computer Science. Students then apply these to problems in computational terms, where they may use an algorithmic approach. **Section B is worth 30 marks**, and assesses students' Practical Programming skills and their ability to design, write, test and refine programs… The question paper will consist of short and medium answer questions." — J277 spec p.23
- **No tiering.** The spec contains no foundation/higher tier: there is a single entry option, entry code **J277**, with components 01 and 02, both "External assessment". — J277 spec p.36 (section 4a, Final entries table)
- "GCSE (9-1) qualifications are graded on the scale: 9-1, where 9 is the highest. Students who fail to reach the minimum standard of 1 will be Unclassified (U)." — J277 spec p.38
- "A student's overall qualification grade… will be calculated by adding together their marks from the two written examinations — Component 1 and Component 2. This mark will then be compared to the **qualification-level grade boundaries**…" — J277 spec p.35 (section 3n)
- "There will be one examination series available each year in May/June to all students. All examined components must be taken in the same examination series at the end of the course." — J277 spec p.35 (section 3i)
- "Students are not permitted to use a calculator in either of the externally assessed components." — J277 spec p.37 (section 4c)
- Total qualification time 140 hours; guided learning 120–140 hours. — J277 spec p.34 (section 3f)
- **2027 exam dates (secondary, aggregator sources, not verified against JCQ/OCR timetable):** J277/01 Monday 10 May 2027 (morning); J277/02 Wednesday 19 May 2027 (afternoon) — [uni-sine OCR GCSE timetable 2027](https://uni-sine.com/articles/uk/ocr-gcse-timetable-2027); [ExamTime OCR timetable 2027](https://examtime.com/uk/gcse/ocr-timetable-2027/). One of these notes J277/01 has moved from a Wednesday-afternoon slot to Monday morning.

### Inferences
- Because the grade is awarded on the **total out of 160**, a weak paper can be rescued by a strong one; there is no per-paper hurdle. Strategically this means the candidate should push hardest on whichever paper they are stronger in, while not neglecting Paper 2 Section B (30 marks = 18.75% of the whole GCSE concentrated in one skill).
- Paper 2 Section B is the single largest block of marks in the qualification that is gated behind one technical requirement (answering in ERL or a real high-level language) — see §4.
- Non-calculator across both papers means binary/hex/file-size arithmetic must be mental or long-hand; this is a mechanical skill, not a conceptual one, and is pure practice yield.

### Gaps
- The exact 2027 timetable dates should be confirmed from the JCQ/OCR published timetable; only aggregator sites were reachable.

---

## 2. Paper 1 vs Paper 2 content: topic areas and relative weight

### Takeaway
Paper 1 covers topics **1.1–1.6** (hardware, memory/storage and all data representation, networks, network security, systems software, impacts). Paper 2 covers **2.1–2.5** (algorithms, programming fundamentals, robust programs, Boolean logic, languages & IDEs). The spec does **not** publish per-topic mark weightings — only the component-level 50/50 split and the AO split.

### Cited Findings
**J277/01 — Computer systems (spec pp.6–14):**
- **1.1 Systems architecture** — 1.1.1 Architecture of the CPU (purpose of CPU, fetch–execute cycle; ALU, CU, Cache, Registers; Von Neumann: MAR, MDR, Program Counter, Accumulator). *Not required:* "Knowledge of passing of data between registers in each stage." 1.1.2 CPU performance (clock speed, cache size, number of cores, individually and in combination). 1.1.3 Embedded systems.
- **1.2 Memory and storage** — 1.2.1 Primary storage (RAM/ROM, virtual memory, cache); 1.2.2 Secondary storage (optical/magnetic/solid state; compare on capacity, speed, portability, durability, reliability, cost); 1.2.3 Units (bit, nibble=4 bits, byte=8 bits, KB=1,000 bytes, MB, GB, TB, PB) and data-capacity calculation; 1.2.4 Data storage (binary↔denary↔hex, binary addition, overflow, binary shifts, character sets, images, sound); 1.2.5 Compression (lossy/lossless). *Not required:* component parts of storage types; memorisation of character set codes; ability to carry out specific compression algorithms.
- **1.3 Computer networks, connections and protocols** — 1.3.1 Networks and topologies (LAN/WAN, performance factors, client-server vs peer-to-peer, WAP/routers/switches/NIC/transmission media, DNS, hosting, the Cloud, web servers and clients, **Star and Mesh topologies only**); 1.3.2 Wired and wireless, protocols and layers (Ethernet, Wi-Fi, Bluetooth, encryption, IP (IPv4 and IPv6) and MAC addressing, standards, **TCP/IP, HTTP, HTTPS, FTP, POP, IMAP, SMTP**, the concept of layers). *Not required:* how Ethernet/Wi-Fi/Bluetooth work internally; static vs dynamic or public vs private IP; knowledge of individual standards; **names and function of each TCP/IP layer**.
- **1.4 Network security** — 1.4.1 Forms of attack (malware, social engineering/phishing, brute-force, denial of service, data interception and theft, concept of SQL injection); 1.4.2 Prevention (penetration testing, anti-malware, firewalls, user access levels, passwords, encryption, physical security).
- **1.5 Systems software** — 1.5.1 Operating systems (user interface, memory management and multitasking, peripheral management and drivers, user management, file management); 1.5.2 Utility software (encryption software, defragmentation, data compression). *Not required:* paging or segmentation.
- **1.6 Ethical, legal, cultural and environmental impacts** — ethical/legal/cultural/environmental/privacy issues; **Data Protection Act 2018, Computer Misuse Act 1990, Copyright Designs and Patents Act 1988**, software licences (open source vs proprietary).

**J277/02 — Computational thinking, algorithms and programming (spec pp.15–21):**
- **2.1 Algorithms** — 2.1.1 Computational thinking (abstraction, decomposition, algorithmic thinking); 2.1.2 Designing, creating and refining algorithms (inputs/processes/outputs, **structure diagrams**, pseudocode, flowcharts, reference language/HLL, identify common errors, **trace tables**, "use of nesting for selection and iteration"); 2.1.3 Searching and sorting (**binary search, linear search; bubble sort, merge sort, insertion sort**). Explicit *Not required*: "To remember the code, pseudocode or Exam Reference Language for these algorithms."
- Flowchart symbols defined in spec: Line, Process, Sub program, Input/Output, Decision, Terminal (p.15).
- **2.2 Programming fundamentals** — 2.2.1 variables, constants, operators, inputs, outputs, assignments; sequence, selection, iteration (count- and condition-controlled); arithmetic operators `+ - * / MOD DIV ^`; comparison operators `== != < <= > >=`; Boolean AND/OR/NOT. 2.2.2 Data types (integer, real, Boolean, character and string, casting). 2.2.3 Additional techniques (string manipulation incl. concatenation and slicing; file handling open/read/write/close; **records**; **SQL to search for data — SELECT, FROM, WHERE only**; 1D and 2D arrays, "2D arrays to emulate database tables"; sub programs — functions and procedures, local/global variables, passing and returning arrays; **random number generation**).
- **2.3 Producing robust programs** — 2.3.1 Defensive design (anticipating misuse, authentication, **input validation**, maintainability: sub programs, naming conventions, indentation, commenting); 2.3.2 Testing (purpose; iterative vs final/terminal; syntax vs logic errors; **normal, boundary, invalid/erroneous** test data; create/complete a test plan; refining algorithms).
- **2.4 Boolean logic** — AND/OR/NOT logic diagrams and symbols, truth tables, combining operators, more than one gate in a diagram. Spec notes "Use of other valid notation will be accepted within the examination, e.g. Using T/F for 1/0, or V for OR."
- **2.5 Programming languages and IDEs** — 2.5.1 high-level vs low-level, translators, compiler vs interpreter (*not required:* assemblers); 2.5.2 IDE tools: editors, error diagnostics, run-time environment, translators.

### Inferences
- **Relative weight within a paper is not published.** The only hard weighting facts are: each paper 50%; Paper 2 Section A 50 marks / Section B 30 marks; and the AO split (§5). Any claim about e.g. "networks is worth 15% of Paper 1" would be an estimate. Teachers' rules of thumb circulate but are not OCR-published.
- The **"Not required"** column is a high-yield, under-used revision tool: it bounds the syllabus precisely (e.g. no TCP/IP layer names, no compression algorithms, no register-to-register data passing, no assemblers, no memorised sort/search code). A grade 8/9 candidate should read the Guidance column of the spec as the actual mark-scheme vocabulary — the "Required ✓" bullets read almost as mark points.
- **Data representation sits in Paper 1, not Paper 2** — this is the single biggest structural difference from the legacy J276 (see §10), and the reason older J276 Paper 2 practice misdirects revision.

### Gaps
- No OCR-published per-topic mark allocation exists in the specification; none was found on the web either.

---

## 3. How programming is assessed: the Practical Programming Statement arrangement for 2027

### Takeaway
There is **no NEA and no coursework mark** in J277. Programming is examined **on paper**, principally in **Paper 2 Section B (30 marks)**. Schools must still give every student practical programming experience and must **sign and submit a Practical Programming Statement to OCR by 15 May of the exam year** — a compliance declaration carrying zero marks. Nothing found indicates this changes for 2027.

### Cited Findings
- "This specification is an updated version of the J276… to meet Ofqual requirements introduced for first assessment 2022. **All exam boards offering GCSE Computer Science have to assess Practical Programming skills in the external examination from 2022 onwards.**" — J277 spec p.42
- "Practical Programming skills are assessed by examination in Component 2, Section B." — J277 spec p.45 (J276→J277 key changes)
- Section 2d (p.22): "All students must be given the opportunity to undertake a programming task or tasks during their course of study. The programming task(s) must allow them to develop skills within the following areas when programming: **Design, Write, Test, Refine**. Each task(s) must use one or more high-level text-based programming language, either to a specification or to solve a problem… such as: Python, C family of languages (C#, C++ etc.), Java, JavaScript, Visual Basic/.Net, PHP, Delphi, BASIC." — J277 spec p.22
- "Some high-level languages do not allow demonstration of all the Practical Programming skills. Where this is the case, schools are encouraged to consider using a second language for practical experience." — J277 spec p.22
- Section 4d (p.38): "It is a requirement for **all centres to complete and submit a Practical Programming Statement for each year** in which students are entered for a GCSE (9-1) in Computer Science. By signing the statement, your centre is confirming that it has given all students the opportunity to undertake a programming task or tasks during their course of study, as outlined in Section 2d… **Any failure to submit to OCR a Practical Programming Statement in a timely manner may result in a malpractice/maladministration investigation.**" — J277 spec p.38
- **Deadline: 15 May of the exam year.** OCR's programming-skills administration page states centres must complete the statement for every series in which candidates are entered and submit it by 15 May; it may be signed by the Head of Centre or Head of Department. A February 2026 OCR blog post repeats the same 15 May deadline and the requirement for a staff signature. — [OCR: GCSE (9-1) Computer Science programming skills](https://www.ocr.org.uk/administration/general-qualifications/assessment/computer-science-programming-skills/); [OCR subject update: programming skills statement J277](https://www.ocr.org.uk/administration/support-and-tools/subject-updates/programming-skills-statement-j277-633736/); [OCR blog: supporting private candidates through the practical programming requirements](https://www.ocr.org.uk/blog/supporting-private-candidates-through-gcse-computer-science-practical-programming-requirements/) *(content via search snippets; direct fetch blocked)*
- A Pearson page gives a 31 May deadline — that is for Edexcel 1CP2/02, **not** OCR J277; do not apply it.

### Inferences
- For a student, the Programming Statement is **not an assessment they can prepare for or score on**. The only thing that matters to the student is that the *skill* it certifies is what Paper 2 Section B tests under exam conditions, by hand, on paper.
- Private candidates are a special case: the centre hosting them must still be able to make the declaration — relevant if the family is considering any non-school route.
- Practical implication for a grade 8/9 push: time spent coding in an IDE is **only** revision insofar as it transfers to writing syntactically-recognisable code **by hand, without autocomplete, without an interpreter, under time pressure**. Handwriting code is a separate trainable skill and is routinely under-practised.

### Gaps
- The text of the Practical Programming Statement form itself was not retrievable (ocr.org.uk blocked).

---

## 4. OCR Exam Reference Language (ERL) — where defined, what is required, and the pseudocode trap

### Takeaway
ERL is defined in **Section 3c of the specification (pp.25–31)**. **All code printed in exam papers is in ERL**, so the candidate must be able to *read* it fluently. For "Write" and "Refine" questions in Paper 2 Section B, the candidate may answer in **either ERL or a real high-level programming language** — but **answers in pseudocode, natural English, bullet points or flowcharts score zero**. This is the highest-value single piece of exam technique in J277.

### Cited Findings
- "**All programming code given in examination papers will be presented using the OCR Exam Reference Language.**" — J277 spec p.24 (section 3b)
- "Examination questions will be written in OCR Exam Reference Language for clarity and consistency, apart from 'Design' and 'Write' questions in Component 2 Section B." — J277 spec p.25 (section 3c)
- **Section A response rules** (spec p.24): questions are asked in Natural English, OCR Exam Reference Language or Flowcharts; students may respond using **Pseudocode, Flowcharts, Bullet points, OCR Exam Reference Language or a high-level programming language, or Natural English**. "Section A assesses a student's ability to structure answers logically **without a focus on syntactic precision**. Students have flexibility and choice in how they present their answer."
- **Section B response rules** (spec p.24), by question focus:
  - **Design** — asked in Natural English; respond using Pseudocode, Flowcharts, Tick-box responses, Natural English.
  - **Write** — asked in Pseudocode / Natural English / Flowcharts; respond using **OCR Exam Reference Language or a high-level programming language** *(only these two)*.
  - **Test** — asked in OCR Exam Reference Language; respond using Trace tables, Creating test plans, Identifying suitable test data.
  - **Refine** — asked in OCR Exam Reference Language; respond using **OCR Exam Reference Language, a high-level programming language, or Natural English**.
- The decisive sentence: "Where a response requires an answer in OCR Exam Reference Language or a high-level programming language, a student's level of precision will be assessed. These questions are designed to test both a student's programming logic and understanding of core programming structures. **Answers written in pseudocode, natural English or bullet points will not be awarded marks.**" — J277 spec p.24
- Counterbalancing concession: "Responses in OCR Exam Reference Language or a high-level programming language test a student's ability to form an answer using precise programming commands but **we will avoid penalising them for minor errors in syntax**. This reflects real-life scenarios, where often minor errors would have been flagged within their development environment." — J277 spec p.24
- Examiners' reports restate this: responses given as **flowcharts or structured English received no marks** where an algorithm was required; candidates must respond in ERL or a high-level language. Reported common mark-losses include using unsuitable mathematical symbols (e.g. `x` for multiplication, `>` used for comparison incorrectly) and omitting suitable inputs to the algorithm. — snippets of [J277/02 Examiners' report Summer 2022 (688264)](https://www.ocr.org.uk/Images/688264-examiners-report-computational-thinking-algorithms-and-programming.pdf) and [J277/02 Examiners' report Summer 2024 (727491)](https://www.ocr.org.uk/Images/727491-examiners-report-computational-thinking-algorithms-and-programming.pdf) *(via search snippets)*
- Mark schemes accept equivalent notation from other languages, e.g. `&&` for AND, `%` for MOD, `**` for exponentiation; marks are awarded for the correct core constructs appearing in a recognisable format. — snippets of OCR J277/02 specimen and live mark schemes *(via search)*

**ERL constructs the candidate must be able to read and write (spec pp.25–31):**
- **Operators:** comparison `== != < <= > >=`; arithmetic `+ - * / ^ MOD DIV`; Boolean `AND OR NOT`.
- **Comments:** `//`
- **Variables:** assignment `=`; `const` for constants; `global` for globals. e.g. `const vat = 0.2`, `global userID = "Cust001"`.
- **I/O:** `input(...)`, `print(...)`.
- **Casting:** `str()`, `int()`, `float()`, `real()`, `bool()`.
- **Iteration:** `for i=0 to 9 … next i` (**inclusive** of both bounds); `for i=2 to 10 step 2 … next i`; `step -1` for decrementing; `while … endwhile` (condition checked *before* entering); `do … until …` (loop body runs *once before* the check).
- **Selection:** `if … then / elseif … then / else / endif`; `switch … : case … : … default: … endswitch`.
- **String handling:** `.length`; `.substring(x, i)` where x = start index, i = number of characters, **0-indexed**; `.left(i)`; `.right(i)`; concatenation with `+`; `.upper`; `.lower`; `ASC(...)` and `CHR(...)` (e.g. `ASC('A')` returns 65, `CHR(97)` returns `'a'`).
- **File handling:** `open("sample.txt")` (must be assigned to a variable); `.close()`; `.readLine()`; `.writeLine(...)` (writes to the **end** of the file); `.endOfFile()`; `newFile("myText.txt")` (creates but does not open).
- **Arrays:** `array colours[5]` (**0-indexed**, elements 0–4); `array colours = ["Blue", "Pink", …]`; 2D `array gameboard[8,8]`; assignment `names[3] = "Noni"`, `gameboard[1,0] = "Pawn"`. "Arrays only store a **single data type**."
- **Sub programs:** `procedure name(...) … endprocedure`, called as `agePass()`; `function name(...) … return … endfunction`, called as `print(squared(4))` or `newValue = squared(4)`. "Function returns should be stored in a variable if needed for later use."
- **Random numbers:** `random(1,6)` returns a random integer **1 to 6 inclusive**; `random(-1.0,10.0)` returns a random real.
- **ERL change history worth knowing:** v2.3 (Feb 2024) renamed "Modulus" to "Modulo" and **replaced the DO WHILE loop with the DO UNTIL loop**; v3.1 (May 2026) reformatted the ERL pages only. — J277 spec pp.43–44. *Any revision material predating 2024 that teaches `do … while` for OCR is out of date.*

### Inferences
- **The decision rule a candidate should internalise:** in Paper 2 Section B, look at the command word. If it says *Write* or *Refine* an algorithm/program → the answer **must** be in ERL or in your taught high-level language (Python is fine), and prose/bullets/flowcharts score nothing. If it says *Design* → pseudocode and flowcharts are explicitly allowed. If it's in Section A → almost anything legible is allowed. Misreading this costs whole questions, not individual marks.
- **Recommended practical choice:** answer Write/Refine questions in the language the student actually programs in (usually Python) *if* their recall of its syntax under pressure is better than their recall of ERL — OCR explicitly permits it and explicitly forgives minor syntax error. But the student must still **read** ERL fluently because every printed code block and every Test/Refine stem is in ERL. Reading ERL is non-negotiable; writing it is optional.
- A specific trap: ERL `for i = 0 to 9` is **inclusive** (10 iterations), unlike Python's `range(0,9)`. Candidates who mentally translate ERL into Python when tracing will systematically off-by-one. Similarly `random(1,6)` is inclusive of 6, unlike Python's `random.randrange`.
- `.substring(x, i)` taking (start, **count**) rather than (start, end) is another high-frequency trace-table error source.

### Gaps
- OCR publishes a standalone "Exam Reference Language guide" / ERL teaching resource alongside the spec; it could not be downloaded here. Section 3c of the spec is, however, the authoritative definition and appears complete.
- A third-party guide ([cambridgecomputersciencetutor.com](https://cambridgecomputersciencetutor.com/ocr-exam-reference-language)) claims some ERL items are under-documented in OCR's own separate guide. Unverified; treat as low authority. The spec itself documents all the items it lists.

---

## 5. Assessment objectives and their weightings

### Takeaway
AO1 (knowledge) 30%, AO2 (apply) 40%, AO3 (analyse/design/program/evaluate/refine) 30% of the whole GCSE. **Paper 1 contains no AO3 at all.** Within Paper 2, roughly **82% of the marks are AO2+AO3** and 60% is AO3 alone — Paper 2 is overwhelmingly an *application* paper, not a recall paper.

### Cited Findings
- **AO1:** "Demonstrate knowledge and understanding of the key concepts and principles of Computer Science." **AO2:** "Apply knowledge and understanding of key concepts and principles of Computer Science." **AO3:** "Analyse problems in computational terms: to make reasoned judgements; to design, program, evaluate and refine solutions." — J277 spec p.34
- Weightings table (% of overall GCSE) — J277 spec p.34:

| Component | AO1 | AO2 | AO3 |
|---|---|---|---|
| Computer systems (J277/01) | 21 | 29 | **0** |
| Computational thinking, algorithms and programming (J277/02) | 9 | 11 | **30** |
| **Total (%)** | **30** | **40** | **30** |

- "In the context of Assessment Objective 2, 'apply' means using knowledge and understanding in a particular context or contexts. It includes both practical and theoretical contexts, and the use of computing-related mathematics within those contexts." — J277 spec p.35 (3l) and repeated p.41 (5d)
- "Synoptic assessment tests students' understanding of the connections between different elements of the subject… Examination questions in Component 1 and Component 2 will **expect students to combine understanding from across the specification** in order to provide a full response." — J277 spec p.35 (3m)

### Inferences (arithmetic derived from the spec table — labelled as derived, not OCR-published)
- Each paper is 50% of the GCSE, so converting the overall percentages into **within-paper** shares: **Paper 1 is 42% AO1 / 58% AO2** (≈34 marks AO1, ≈46 marks AO2 out of 80). **Paper 2 is 18% AO1 / 22% AO2 / 60% AO3** (≈14 marks AO1, ≈18 marks AO2, **48 marks AO3** out of 80). These are derived figures from the 21/29/0 and 9/11/30 percentages; OCR does not publish the mark-level split.
- AO3 (48 marks) exceeds Paper 2 Section B (30 marks), so **AO3 is also assessed inside Section A** — algorithm analysis, tracing, choosing test data and reasoned judgement questions appear in Section A too, not just in Section B.
- Practically: **recall revision alone caps a candidate at roughly grade 5–6.** 70% of the qualification is AO2/AO3. Flashcards and Seneca-style recall work is necessary but not sufficient; the marginal mark at grade 8/9 comes from timed, scenario-based application questions and hand-written code.
- The synoptic statement (3m) means Paper 2 can legitimately require Paper 1 knowledge (e.g. a validation question framed around data types and storage), and Paper 1 can require computational reasoning.

### Gaps
- OCR does not publish a per-question AO tagging in public mark schemes at a level that would let you count AO3 marks by question.

---

## 6. Topics known to be poorly answered: examiners' report evidence

### Takeaway
Across J277/01 and J277/02 examiners' reports 2022–2024, the recurring criticisms cluster into five areas: **(a) number-base conversion arithmetic**, **(b) answering algorithm questions in the wrong format**, **(c) rewriting the question instead of answering it**, **(d) generic/definitional answers where an applied answer was asked for**, and **(e) not reading the qualifier in the question (e.g. "physical" security)**. I could only retrieve snippets, not full reports.

### Cited Findings — J277/01 Computer systems
- **Summer 2023:** "The final conversion to hexadecimal was often given inaccurately, for example E4 or F2 being given." The same report records a recurring wrong denary value of 114 in responses. It also records that "Many responses accurately converted the 8-bit binary to denary" — i.e. denary conversion was the *stronger* half. — [J277/01 Examiners' report Summer 2023 (704717)](https://www.ocr.org.uk/Images/704717-examiners-report-computer-systems.pdf) *(via search snippets)*
- **Summer 2022:** "Some candidates did not accurately convert F to binary, for example giving 1101 instead of 1111 which then left the final conversion incorrect." And: "A common error was giving the final hexadecimal number as B, with the 0 missing" (i.e. dropping a leading/trailing zero from a 2-digit hex answer). — [J277/01 Examiners' report Summer 2022 (688265)](https://www.ocr.org.uk/Images/688265-examiners-report-computer-systems.pdf) *(via search snippets)*
- **Summer 2022 (network security):** "Some candidates gave software-based security methods in response to this question instead of physical." — same report.
- **Summer 2024:** conversion "from binary to denary was most commonly accurate", with "more candidates inaccurately converting from denary to binary" — i.e. the *reverse* direction is weaker. — [J277/01 Examiners' report Summer 2024 (727492)](https://www.ocr.org.uk/Images/727492-examiners-report-computer-systems.pdf) *(via search snippets)*
- **Summer 2023 extended response:** the 8-mark question "required candidates to consider the positive and negative sides of AI"; stronger candidates "extended their answers by explaining or justifying" a wider range of devices. — same 2023 report *(snippet)*

### Cited Findings — J277/02 Computational thinking, algorithms and programming
- **Summer 2022:** "unsuccessful responses tended to simply rewrite the question or miss out key information." — [J277/02 Examiners' report Summer 2022 (688264)](https://www.ocr.org.uk/Images/688264-examiners-report-computational-thinking-algorithms-and-programming.pdf) *(snippet)*
- **Summer 2022 and 2024:** responses given as **flowcharts or structured English received no marks** where ERL/HLL was required; candidates also lost marks for "unsuitable mathematical symbols" and "omitting suitable inputs to the algorithm". Examiners were instructed to apply **follow-through (FT)** marks where a later section was logically constructed despite an earlier error. — 2022 and 2024 J277/02 reports *(snippets)*
- **Summer 2024 (abstraction):** "no marks were given by examiners for generic definitions of abstraction" — the question required application to the scenario, not a textbook definition. — [J277/02 Examiners' report Summer 2024 (727491)](https://www.ocr.org.uk/Images/727491-examiners-report-computational-thinking-algorithms-and-programming.pdf) *(snippet)*
- **Summer 2024 (trace tables):** "Most candidates correctly traced through the given algorithm, which was more accessible than usual due…" — i.e. 2024 tracing went well **because the algorithm was unusually easy**, implying tracing is normally a discriminator. — same report *(snippet)*
- **Summer 2023 (algorithm writing):** "examiners were instructed to be generous with the first mark, crediting any use of selection or condition-controlled iteration" — i.e. even partially correct control structures earn the opening mark. — [J277/02 Examiners' report Summer 2023 (704716)](https://www.ocr.org.uk/Images/704716-examiners-report-computational-thinking-algorithms-and-programming.pdf) *(snippet)*
- **Trace-table technique (OCR exemplar/candidate-style guidance):** "Candidates must be precise about the line being investigated alongside the data being used when completing trace tables." — OCR Summer 2022 exemplar material *(snippet)*

### Inferences
- The number-base evidence is directionally consistent and actionable: **binary→denary is the easy direction; denary→binary and anything→hexadecimal are the weak directions**, and **dropping a leading zero in a 2-digit hex answer** is a named, repeated, entirely avoidable error (always write two hex digits, e.g. `0B` not `B`).
- "Rewrite the question" and "generic definition" failures are the same underlying error: answering the topic rather than the scenario. For grade 8/9 this is the main difference between 2 marks and 4 on medium-tariff applied questions — every point should name something from the stem.
- The existence of FT marking means **a candidate should never abandon a multi-part algorithm question after an early mistake** — later logically-consistent work still scores.
- Because 2024's trace table was flagged as "more accessible than usual", a 2027 candidate should assume tracing will be harder than the 2024 paper suggests and practise on 2022/2023/2025 items.

### Gaps
- **I could not retrieve the full text of any examiners' report**, nor any 2025 report content at all (only confirmation that the 2025 J277/01 report exists on OCR's assessment page). Everything above is snippet-level.
- **No examiner commentary was found** specifically on: SQL (SELECT/FROM/WHERE), Boolean logic/truth tables, searching and sorting algorithms, defensive design, input validation, file size / data capacity calculations, or network topologies/protocols. Searches targeting those themes returned the report index pages but no matching text. **Do not assert examiner criticism of those topics** — the evidence was not found, which is not the same as evidence of absence.
- The June 2025 and June 2026 examiners' reports were not read at all.
- **Next step for whoever finalises this:** download and read the six PDFs directly — J277/01: [2022 (688265)](https://www.ocr.org.uk/Images/688265-examiners-report-computer-systems.pdf), [2023 (704717)](https://www.ocr.org.uk/Images/704717-examiners-report-computer-systems.pdf), [2024 (727492)](https://www.ocr.org.uk/Images/727492-examiners-report-computer-systems.pdf); J277/02: [2022 (688264)](https://www.ocr.org.uk/Images/688264-examiners-report-computational-thinking-algorithms-and-programming.pdf), [2023 (704716)](https://www.ocr.org.uk/Images/704716-examiners-report-computational-thinking-algorithms-and-programming.pdf), [2024 (727491)](https://www.ocr.org.uk/Images/727491-examiners-report-computational-thinking-algorithms-and-programming.pdf); plus the 2025 pair from the [OCR J277 assessment page](https://www.ocr.org.uk/qualifications/gcse/computer-science-j277-from-2020/assessment/).

---

## 7. The 8-mark extended-response question: how it is marked

### Takeaway
There is **exactly one 8-mark extended-response question, and it is on Paper 1 only**. It is marked by **levels of response (three mark bands)**, best-fit, marked from the top band downwards, with the top band (6–8 marks) requiring thorough knowledge across a **wide range of considerations**, accurate and detailed material, and a **sustained, coherent line of reasoning**.

### Cited Findings
- "There will also be **one 8-mark extended response question**. This question will enable students to demonstrate the ability to construct and develop a sustained line of reasoning." (J277/01 only; the J277/02 description says only "short and medium answer questions") — J277 spec p.23
- "The assessment materials for this qualification provide students with the opportunity to demonstrate their ability to construct and develop a sustained and coherent line of reasoning. **Marks for extended responses are integrated into the marking criteria for Component 1.**" — J277 spec p.35 (section 3k)
- The extended-response question is flagged on the paper with an **asterisk (\*)**. — OCR J277/01 mark scheme front matter *(via search snippets)*
- Mark-scheme mechanics *(via search snippets of OCR J277/01 mark schemes, incl. June 2022 and June 2025)*: marking is "levels of response"; the top band is labelled "**Mark Band 3 – High Level**"; in the June 2022 scheme that band covers **6–8 marks** and describes "thorough knowledge" across "a wide range of considerations", with material that is "generally accurate and detailed". Examiners "start at the highest band and work down until the answer matches". Having chosen the best-fit band, the examiner awards the **top mark in the band** where there is clear evidence of all the band's qualities, and the **bottom mark in the band** for borderline answers that show all the qualities of the band below plus limited evidence of this band. Indicative content is "guidance, not a checklist" and valid unexpected approaches should be credited. — [June 2025 J277/01 mark scheme (third-party mirror)](https://www.exampaperspractice.co.uk/wp-content/uploads/Mark-scheme_-June-2025-J277_01.pdf); [J277/01 specimen mark scheme (PMT mirror)](https://pmt.physicsandmathstutor.com/download/Computer-Science/GCSE/Past-Papers/OCR/Paper-1/Specimen%20MS%20-%20Paper%201%20OCR%20Computer%20Science%20GCSE.pdf)
- Relevant command words defined in the spec (p.32), which set what a top-band answer must do:
  - **Discuss** — "Offer a considered and balanced review that includes a range of arguments, factors or hypotheses. Opinions or conclusions should be presented clearly and supported by appropriate evidence."
  - **Evaluate** — "Assess the implications and limitations. Make judgements about the ideas, works, solutions or methods in relation to selected criteria."
  - **Analyse** — "Break down in order to bring out the essential elements or structure. Identify parts and relationships, and interpret information to reach conclusions."
  - **Justify** — "Give valid reasons or evidence to support an answer or conclusion."
  - **Compare** — "Give an account of the similarities and differences between two (or more) items or situations, **referring to both (all) of them throughout**."
- Grade 8 descriptor (what the top band is proxying for): "demonstrate relevant and **comprehensive** knowledge… effectively apply fundamental concepts, principles and mathematical skills, using **sustained analytical, logical and evaluative** computational thinking, to a **wide range of complex problems**." — J277 spec p.40 (5a)

### Inferences
- The band-3 wording ("wide range of considerations", "sustained line of reasoning", "balanced review… supported by appropriate evidence") converts into a concrete answer shape: **breadth first, then depth, then an explicit judgement.** An answer with three well-developed, *different* considerations (e.g. ethical + legal + environmental, or performance + cost + reliability), each linked back to the scenario, plus a concluding judgement, hits band 3. An answer with one consideration explored deeply does not — it fails "wide range".
- Because marking is best-fit and top-down rather than point-based, **length without breadth does not pay**. Conversely a short answer that touches many considerations but develops none sits at band 2.
- Because it is Paper 1 only, the extended-response technique drill belongs to 1.6 (ethical/legal/cultural/environmental/privacy) and to comparative hardware/network scenarios — the spec's 1.6 guidance explicitly requires "an ability to **discuss** the impact of technology based around the issues listed" (p.14).
- The June 2023 example (positive and negative sides of AI) shows OCR will set 1.6-style balanced-argument topics; expect something comparable in 2027.

### Gaps
- I could not read the full band descriptors for bands 1 and 2, nor confirm the exact 2025/2026 wording of band 3 (sources suggest the band text is stable but the June 2022 wording is the version I could see).
- Sources differ in labelling the grid "Level 1–3" vs "Mark Band 1–3"; this is terminology, not substance.

---

## 8. Grade boundaries 2022–2026, and why CS boundaries behave as they do

### Takeaway
J277 grade boundaries have **risen sharply** since 2022 as national grading returned to pre-pandemic standards: **grade 9 moved from 132/160 (82.5%) in 2022 to 141/160 (88.1%) in 2025**, and grade 7 from 106 (66%) to 123 (77%). Computer Science boundaries are **unusually high** for a GCSE — a grade 9 needs ~88% of raw marks. A 2027 candidate should plan on needing **roughly 88–90% for a 9 and ~83% for an 8**.

### Cited Findings — overall (out of 160)

| Series | Grade 9 | Grade 8 | Grade 7 | Grade 4 | Source confidence |
|---|---|---|---|---|---|
| June 2022 | **132** (82.5%) | *not retrieved* | **106** (66.3%) | **60** (37.5%) | secondary aggregator |
| June 2023 | **133** (83.1%) | *not retrieved* | **106** (66.3%) | **63** (39.4%) | secondary aggregator |
| June 2024 | **136** (85.0%) | *not retrieved* | **117** (73.1%) | **72** (45.0%) | secondary aggregator; component figures from OCR's own PDF |
| June 2025 | **141** (88.1%) | **132** (82.5%) | **123** (76.9%) | **93** (58.1%) | multiple agreeing aggregators |
| June 2026 | **141** (88.1%) | **132** (82.5%) | **124** (77.5%) | **77** (48.1%) | **low confidence — see caveats** |

- 2022/2023/2024 overall figures and 2025 full ladder: [SaveMyExams OCR GCSE Computer Science grade boundaries 2022–2026](https://www.savemyexams.com/learning-hub/grade-boundaries/gcse/ocr/computer-science/); 2025 full ladder also at [SaveMyExams 2025 boundaries](https://www.savemyexams.com/learning-hub/grade-boundaries/gcse/years/2025/) and [MathsGenie](https://mathsgenie.co.uk/blog/gcse-computer-science-grade-boundaries-2026). The June 2025 ladder reported is 9=141, 8=132, 7=123, 6=108, 5=93, 4=78… (note: one source gives grade 4 as 93 and another as 78 — see conflicts).
- 2026 figures: [uni-sine](https://uni-sine.com/articles/uk/ocr-gcse-computer-science-grade-boundaries-2026), [classeva](https://classeva.com/blog/ocr-gcse-computer-science-grade-boundaries-2026), [GCSEwiz](https://gcsewiz.com/advice/ocr-gcse-computer-science-grade-boundaries), [tutorperch](https://tutorperch.com/tools/grade-boundaries/gcse/computer-science). Reported 2026 ladder: 9=141 (88%), 8=132 (83%), 7=124 (78%), 6=108 (68%), 5=92 (57%), 4=77 (48%), 3=56 (35%), 2=35 (22%), 1=14 (9%).

### Cited Findings — component boundaries (each paper out of 80)
- **June 2024, from OCR's own published document:** J277/01 — grade 9 = **65**, grade 7 = **58**, grade 4 = **38**. J277/02 — grade 9 = **71**, grade 7 = **59**, grade 4 = **34**. — [OCR, GCSE grade boundaries June 2024 (714692)](https://www.ocr.org.uk/Images/714692-gcse-grade-boundaries-june-2024.pdf). (These sum exactly to the overall 136 / 117 / 72, which cross-validates both sets.)
- **June 2022 and 2023 (secondary only):** J277/01 grade 9 = 67 (2022) and 69 (2023); J277/02 grade 9 = 65 (2022) and 64 (2023) — [smashyourexams](https://www.smashyourexams.com/post/gcse-computer-science-grades). These also sum to the reported overall grade 9s (132 and 133).
- **June 2026 (secondary, "for information only"):** Paper 1 = 72 for grade 9, Paper 2 = 69 for grade 9; grade 5 at 48 and 44 respectively. *(Note: 72+69 = 141, consistent with the reported 2026 overall grade 9.)*
- Component boundaries are informational: OCR awards the grade on the **total** of the two papers (J277 spec p.35, section 3n), and "raw mark grade boundaries for each component" are published alongside results (spec p.38).

### Conflicts and caveats (explicit)
- **The 2026 data is not verified against OCR.** One source says boundaries are not known until results day August 2026; another cites a version dated 25 September 2026. One aggregator wrongly shows a 180-mark maximum for J277 and should be disregarded. Treat the 2026 row as **indicative only** until checked against OCR's own June 2026 grade-boundary PDF.
- **Grade 4 in 2025 is reported inconsistently** (93 vs 78 across sources). The 93 figure appears in the SaveMyExams full ladder; 78 appears as grade 4 in another reading of the same ladder. Needs checking against OCR's June 2025 document.
- **Grade 1 in 2022** is given as 14 by one source and 16 by most others — [mrbainbridge](https://mrbainbridge.co.uk/2024/11/05/gcse-computer-science-grade-boundaries/) vs others.
- **Grade 8 boundaries for 2022, 2023 and 2024 were not retrieved.** Arithmetic midpoints between the published 9 and 7 boundaries would give approximately 119 (2022), 119–120 (2023) and 126–127 (2024) — **these are my estimates, not published figures**, and real boundaries are rarely exact midpoints. Do not present them as OCR data.
- A Schools Week article quoted "49 out of an overall 80 marks" for a grade 7 in "computer science 2" but did not clearly state the year or board — [schoolsweek](https://schoolsweek.co.uk/?p=188311). Unusable without verification.

### Why CS boundaries are high
- Ofqual published **"A review of standards in GCSE computer science"** on 18 July 2024, examining grading standards in the subject over time — [gov.uk review](https://www.gov.uk/government/publications/a-review-of-standards-in-gcse-computer-science/a-review-of-standards-in-gcse-computer-science) and [regulatory summary](https://gov.uk/government/publications/a-review-of-standards-in-gcse-computer-science/gcse-computer-science-regulatory-summary). *(I could not read the review itself — host blocked — so I am not reporting its conclusions.)*

### Inferences
- The clear trend 2022→2025 (+9 raw marks at grade 9, +17 at grade 7) is consistent with the sector-wide return to pre-pandemic grading after the 2021–2023 transition. By 2025 the boundaries appear to have **stabilised** (2025 and 2026 both reporting 141 for grade 9), so **planning on ~141/160 for a 9 and ~132/160 for an 8 in 2027 is the sensible working assumption** — this is an inference from two stable recent series, not an OCR statement.
- **Practical target-setting:** a grade 9 at 141/160 means losing on average only ~9.5 marks per paper. A grade 8 at 132/160 allows ~14 marks lost per paper. At that level, the arithmetic slips (dropped hex zero, denary→binary error, off-by-one trace) and whole-question format failures (prose instead of code in Section B) are not minor — **a single misread Section B "write an algorithm" question at 4–6 marks can be the whole gap between 8 and 9.**
- Comparing the 2024 component figures: Paper 2's grade-9 boundary (71/80 = 89%) was **higher** than Paper 1's (65/80 = 81%), while Paper 2's grade-4 boundary (34/80) was **lower** than Paper 1's (38/80). Paper 2 therefore discriminates more sharply at the top — it is simultaneously the harder paper for weak candidates and the one where strong candidates are expected to be near-perfect. **For a grade 8/9 push, Paper 2 is where the marks are won and lost.**

### Gaps
- Official OCR grade-boundary PDFs for June 2022, 2023, 2025 and 2026 could not be opened (ocr.org.uk blocked); only the June 2024 document's figures were retrieved and those via search snippet.
- Grade 8 boundaries for 2022–2024 remain unknown.
- Whether CS boundaries are high *relative to other subjects* was not directly evidenced; the comparison is plausible from the ~88% grade-9 threshold but I found no cross-subject table to cite.

---

## 9. Mathematical skills required, and whether the spec lists them

### Takeaway
The spec does **not** contain a separate numbered "mathematical skills" appendix of the kind science GCSEs have. It gives only a one-paragraph statement (sections 3l and 5d) that AO2 "apply" includes "computing-related mathematics". The actual required maths is embedded in the content tables, chiefly in **1.2.3 Units, 1.2.4 Data storage, 1.2.5 Compression and 2.2.1 operators** — and it is all **non-calculator**.

### Cited Findings
- Section 3l / 5d, in full: "In the context of Assessment Objective 2, 'apply' means using knowledge and understanding in a particular context or contexts. It includes both practical and theoretical contexts, and the use of computing-related mathematics within those contexts." — J277 spec pp.35 and 41. *This is the entirety of the spec's "Mathematical skills requirement" section.*
- **Units (1.2.3, p.8):** bit; nibble (4 bits); byte (8 bits); **kilobyte (1,000 bytes or 1 KB); megabyte (1,000 KB); gigabyte (1,000 MB); terabyte (1,000 GB); petabyte (1,000 TB)**. Required: "Calculate required storage capacity for a given set of files"; "Calculate file sizes of sound, images and text files":
  - **sound file size = sample rate × duration (s) × bit depth**
  - **image file size = colour depth × image height (px) × image width (px)**
  - **text file size = bits per character × number of characters**
  - **Alternatives explicitly allowed:** "Use of 1,024 for conversions and calculations would be acceptable"; "Allowance for metadata in calculations may be used".
- **Numbers (1.2.4, p.8):** convert denary↔binary up to and including 8 bits; **add two 8-bit binary integers and explain overflow errors**; convert denary↔2-digit hexadecimal; convert binary↔hexadecimal; **binary shifts** (left and right, and the effect on the number). Required ranges: denary 0–255; hexadecimal 00–FF; binary 00000000–11111111. Must understand "most significant bit" and "least significant bit", and handle binary numbers of 1–8 bits (e.g. "11010 is the same as 00011010").
- **Characters (1.2.4, p.9):** relationship between bits per character and number of representable characters; character sets logically ordered ("the character code for 'B' will be one more than the character code for 'A'"); "Binary representation of ASCII in the exam will use 8 bits". *Not required:* memorising character-set codes.
- **Images/sound (1.2.4, p.9):** effect of colour depth and resolution on quality and file size; effect of sample rate, duration and bit depth on playback quality and sound file size (sample rate in Hz; bit depth e.g. 16-bit).
- **Compression (1.2.5, p.9):** need for compression; lossy vs lossless; advantages/disadvantages and effects on the file. *Not required:* "Ability to carry out specific compression algorithms."
- **Operators (2.2.1, p.17 and 3c, p.25):** `MOD` (modulo) and `DIV` (quotient) are examinable arithmetic operators, as is `^` (exponentiation).
- **Boolean/logic arithmetic (2.4, p.20):** truth tables for AND, OR, NOT; combining operators; more than one gate in a diagram.
- Command words that signal maths: **Calculate** — "Obtain a numerical answer showing the relevant stages in the working"; **Convert** — "Change the form, character, or function of something"; **Show** — "Give steps in a derivation or calculation." — J277 spec pp.32–33.

### Inferences
- The maths load is narrow but must be **fast and error-free without a calculator**. The entire examinable numeric domain is: 8-bit binary ↔ denary (0–255) ↔ 2-digit hex (00–FF), 8-bit binary addition with overflow, left/right binary shifts, three file-size formulae, and unit conversion by factors of 1,000 (or 1,024).
- **"Calculate" requires working to be shown** — on a non-calculator paper, method marks are available, so a candidate who shows `sample rate × duration × bit depth` and then slips arithmetically can still score. Candidates who write a bare wrong number score zero. This is a cheap, teachable habit.
- **Compression ratio** is not an explicit spec bullet — the spec requires understanding of "effects on the file" but not a named ratio calculation. A question could still ask for a before/after size comparison as an applied AO2 task, but revision time on formal "compression ratio" formulae is low-yield relative to the three file-size formulae, which are explicitly listed.
- The "1,024 acceptable" alternative means a candidate will not be penalised for using 2^10 conventions — but should state which they used.

### Gaps
- No separate OCR mathematical-skills appendix exists for J277 (unlike, e.g., GCSE sciences). If the briefing promises one, it must say so.

---

## 10. Resources: what is genuinely J277-specific and high quality

### Takeaway
The strongest J277-specific stack is **OCR's own materials (spec, past papers, mark schemes, examiners' reports, "Understanding the assessment" guide)** plus **Craig'n'Dave video coverage** and **Smart Revise** for spaced retrieval. **Isaac Computer Science is a genuine mismatch risk** — it is A-level/post-16 oriented. Several popular general-purpose sites are not J277-mapped.

### Cited Findings
- **OCR's own:** the [J277 assessment page](https://www.ocr.org.uk/qualifications/gcse/computer-science-j277-from-2020/assessment/) hosts, per series, the question papers, mark schemes and examiners' reports as PDFs. OCR also publishes a teaching/assessment guide, ["Understanding the assessment: Exploring our question papers" (562109)](https://www.ocr.org.uk/Images/562109-understanding-the-assessment-exploring-our-question-papers.pdf), and the free **ExamBuilder** service — "our online past papers service that enables you to build your own test papers from past OCR exam questions" (J277 spec p.2). OCR also runs **Active Results**, a free results-analysis service for centres (spec p.2).
- **Craig'n'Dave:** maintains a dedicated [OCR GCSE J277 resources page](https://craigndave.org/ocr-gcse-j277-resources/) with sections split by J277/01 Computer Systems and programming; their page states the revision videos (88 of them, per the search snippet) cover "every learning objective in the specification."
- **Smart Revise (Craig'n'Dave's platform):** supports OCR GCSE Computer Science (J277) with spaced repetition. A [Smart Revise May 2025 update](https://smartrevise.craigndave.org/may-2025-update) explicitly states there are **no changes to OCR GCSE J277** (its changes applied to AQA 8525) — useful corroboration that J277 content is stable.
- **PG Online / ClearRevise:** PG Online publishes a [ClearRevise OCR GCSE Computer Science J277 sample](https://www.pgonline.co.uk/library/seeinside/ClearRevise_J277_Sample.pdf) and [J277 sample exam papers](https://www.pgonline.co.uk/resources/computer-science/gcse-ocr/sample-exam-papers-j277/) — i.e. the ClearRevise title and the practice papers are explicitly J277-badged.
- **Physics & Maths Tutor (PMT):** hosts J277 past papers and mark schemes by paper, e.g. [OCR GCSE CS Paper 2 past papers](https://www.physicsandmathstutor.com/past-papers/gcse-computer-science/ocr-paper-2/), including June 2024 and June 2025 mark schemes for both papers. Useful mirror when OCR's own site is awkward.
- **Free J277-mapped notes sites** (lower authority, but spec-mapped): [learncomputing.org GCSE revision notes (OCR J277)](https://learncomputing.org/revision/gcse) — notes for every topic in Paper 1 and Paper 2; [iBaguette J277 cheat sheet](https://ibaguette.com/cheatsheets/gcse/computerscience) — claims full coverage of J277/01 and /02; [Smash Your Exams](https://revision.smashyourexams.com/) — exam-style questions, flashcards per topic; [CompSci Tutoring free J277 revision](https://compscitutoring.com/revision/ocr-gcse-computer-science).
- **Mismatch warning — Isaac Computer Science:** no J277-mapped GCSE content surfaced in searches. Isaac Computer Science is funded as a post-16/A-level programme; its GCSE offer does not map to J277 topic codes. *(This is my assessment based on the absence of any J277 mapping in results plus its known A-level positioning — flagged as inference, not a cited OCR statement.)*
- **Mismatch warning — "predicted papers":** several sites sell "OCR 2025/2026 Predicted Paper" products (e.g. gcsecomputersciencetutor.com, Primrose Kitten "J277 2026 exam predictions"). These are **not OCR materials** and carry no authority; treat as extra practice at best.

### Inferences
- **Highest yield per hour, in order:** (1) OCR past papers 2022–2026 done to time, then self-marked against the official mark scheme; (2) the matching examiners' report read immediately after marking (this is the single most under-used free resource and is exactly where the grade-8-to-9 marginal advice lives); (3) ExamBuilder topic-targeted mini-papers on weak areas; (4) Craig'n'Dave videos for any topic not understood; (5) Smart Revise / flashcards for AO1 retention only.
- **Mismatch risk generally:** AQA 8525 and Edexcel 1CP2 materials are superficially similar and widely circulated (especially on YouTube and TES). They differ materially on pseudocode conventions (AQA has its own pseudocode; Edexcel another), on sorting algorithms required, and on data-representation placement. A J277 candidate practising AQA pseudocode will write answers that score zero under the J277 Section B rule. **Resource discipline — only use materials explicitly badged J277 — is itself a grade-protecting strategy.**
- **Seneca / Quizizz / Ayrton-style recall platforms** were not surfaced with J277-specific mappings in these searches; they are useful for AO1 (30% of the qualification) but cannot address the 70% that is AO2/AO3. No citation found for J277-specific Seneca content.

### Gaps
- No J277-specific evidence found for Seneca, Quizizz or "Ayrton"; I would not recommend asserting anything about them.
- Textbook recommendations (e.g. Hodder/Cambridge University Press J277 endorsed titles) were not retrieved; OCR's spec (p.2) only says "textbooks available from a number of leading publishers" and points to [OCR's publishing partners page](https://www.ocr.org.uk/qualifications/resource-finder/publishing-partners).

---

## 11. Past-paper supply, and whether legacy J276 papers still help

### Takeaway
By the time of the May/June 2027 exams there will be **five genuine J277 series** available: **June 2022, 2023, 2024, 2025 and 2026** (plus the specimen/sample assessment materials). J276 papers are **partially** usable: the Paper 1 theory topics map well, but **data representation moved from J276 Component 2 to J277 Component 1**, J276 had no on-paper programming-skills section, and J276 used the old "OCR Pseudocode guide" rather than ERL.

### Cited Findings
- "This specification will be certificated from the **June 2022** examination series onwards." — J277 spec p.35 (3i). With one series per year, that gives 2022, 2023, 2024, 2025, 2026 as completed series before summer 2027.
- Mark schemes and papers for **June 2026** already exist in circulation — e.g. [a June 2026 J277/01 mark scheme mirror](https://www.exampaperspractice.co.uk/wp-content/uploads/Mark-scheme_-June-2026-J277_01.pdf.pdf) and [a J277 past-papers listing including 2026](https://www.exampaperspractice.co.uk/gcse/science-subjects/computer-science/ocr-gcse-computer-science-j277-past-papers/) — confirming the 2026 series ran and its materials are published. *(Third-party mirrors; OCR's own copies are on the assessment page.)*
- Legacy **J276** papers remain listed and downloadable alongside J277 on aggregator sites, including November 2021 (J276), November 2020 (J276), June 2019 (J276) and June 2018 Paper 1 Computer Systems J276/01 — [PMT](https://www.physicsandmathstutor.com/past-papers/gcse-computer-science/ocr-paper-2/), [Revision World](https://revisionworld.com/gcse-revision/ict/past-papers/ocr-gcse-computer-science-past-papers), [MME](https://mmerevise.co.uk/gcse-computer-science/gcse-computer-science-past-papers/ocr-gcse-computer-science-past-papers/).
- **What changed J276 → J277** (from the spec's own key-changes table, p.45, which is the authoritative mapping):
  - "**Data representation moved from Component 2 to Component 1.** We have moved data representation content to Component 1 where it is better suited to the theme of the Component. It also allows us to insert the new assessment of programming skills in Component 2 where it fits best."
  - "**Practical Programming skills are assessed by examination in Component 2, Section B.**"
  - "**OCR Pseudocode guide is now the OCR Exam Reference Language.** The format of the OCR Exam Reference Language is different to the previous pseudocode guide to make it easier to read, with more examples of its use included."
  - "We have added some content to enable us to assess practical programming skills in the examination, see 2.1, 2.2, 2.3, and 2.5. We have also, for example, refreshed our networks section."
  - "We have updated some content e.g. the **Data Protection Act from 1998 to 2018**."
  - "**We have removed some content…** E.g. **packet switching**, the **concept of virtual networks**, **characteristics of an assembler**, and **check digits**."
  - "Content divided into sub-sections… You may notice the content has moved around in some places."
  - "Moved content out of the appendices… e.g. Boolean logic tabulation of symbols."

### Inferences
- **Which J276 material is safe to use:** systems architecture/CPU, memory and storage devices, systems software, ethical/legal/cultural/environmental impacts, Boolean logic, searching/sorting concepts, and most network content (with care). These map onto J277 1.1, 1.2.1–1.2.2, 1.5, 1.6, 2.4, 2.1.3.
- **Which J276 material actively misleads:** anything on **packet switching, virtual networks, assemblers, check digits** (all removed from J277 — spec p.45); the **1998** Data Protection Act; J276 pseudocode syntax (superseded by ERL, and critically, J276's pseudocode is not valid for J277 Section B); and the **placement** of data representation (a J276 Paper 2 past paper will contain binary/hex questions that in 2027 appear on Paper 1 — fine as topic practice, useless as paper simulation).
- **J276 has no equivalent of Paper 2 Section B**, so it cannot be used to practise the single most discriminating part of the J277 assessment.
- **Recommended sequencing for a Year 11 going into 2027:** use J277 2022–2026 (ten papers) as full timed mocks held in reserve, with the most recent (2025, 2026) saved for late-stage full dress rehearsals; use J276 papers and ExamBuilder only as topic-level drilling for the mapped theory topics, never as whole-paper practice.
- Note the ERL versioning trap again: **any J277 practice material written before February 2024 may use `do … while` instead of `do … until` and "Modulus" instead of "Modulo"** (spec p.43). 2022 and 2023 past papers themselves predate that change.

### Gaps
- I could not verify from OCR directly that the June 2026 papers/mark schemes/examiners' reports are now publicly released (the J277 assessment page was unreachable); the evidence is third-party mirrors.
- Whether OCR has released any November resit series for J277 was not established (section 3i says one series per year in May/June, which implies none).

---

## 12. Announced changes affecting the 2027 assessment

### Takeaway
**No content or assessment changes to J277 affecting the May/June 2027 series were found.** The specification in force is **Version 3.1 (May 2026)**, and every change since 2020 has been clarification, rebranding or reformatting — not reform. One live uncertainty: DfE announced updated Computer Science subject content in March 2025 and boards *may* choose to adopt it; no evidence was found that OCR has done so for J277.

### Cited Findings
- The specification on disk is **Version 3.1, dated May 2026**, "For first assessment in 2022". — J277 spec cover.
- Full change log (spec pp.42–44):
  - **v2 (June 2020):** guidance updates to 1.2.3, 1.2.4, 1.3.1, 1.5.1, 2.1.3, 2.2.3, 2.3.2; ERL — added concatenation to string handling, added an additional way of declaring 1D arrays; new Section 7 "Pathways for computing".
  - **v2.1 (January 2021):** cover update for digital accessibility standards.
  - **v2.2 (July 2023):** inserted new section 3f, Total qualification time.
  - **v2.3 (February 2024):** 1.5.2 utility software clarified; **2.1.2 added "Use of nesting for selection and iteration"**; 2.1.3 updated to include "and the segments of code in it"; **ERL: "Modulus" → "Modulo"; DO WHILE loop → DO UNTIL loop**; string handling corrections; 3g/3h availability and language disclaimer; 4a resilience guidance.
  - **v2.4 (September 2024):** 1.2.1 updated to include **'Cache'**; "HDD" replaced with "secondary storage" in 1.2.2 guidance; 1.2.4 Characters wording correction; 1.3.2 guidance updated to include "its format" (MAC addresses); 1.5.1 updated to include "The allocation of memory to applications".
  - **v3.0 (February 2026):** "Updated covers, footers and certificate title to reflect the new **Cambridge OCR** brand… Minor rewording in generic section 1a." — branding only.
  - **v3.1 (May 2026):** "3c Exam reference language — **Pages reformatted.**" — formatting only.
- **Rebranding (no assessment effect):** "As of September 2025, our name is **Cambridge OCR**. Students who sat an exam in summer 2025 will receive a Cambridge OCR branded exam certificate… which will be the same for all future exam series." Resources still carrying the OCR / Oxford Cambridge and RSA name remain applicable to the specification being taught. — J277 spec inside cover.
- OCR subject-update pages confirming the amendments were clarifications: [Amended specification for GCSE Computer Science J277 (709716)](https://www.ocr.org.uk/administration/support-and-tools/subject-updates/gcse-compsci-spec-709716/); [Minor amendments for GCSE Computer Science specification (721899)](https://www.ocr.org.uk/administration/support-and-tools/subject-updates/gcse-compsci-spec-721899/). The v2.4 amendments applied from the June 2024 series.
- [Smart Revise May 2025 update](https://smartrevise.craigndave.org/may-2025-update) states there are **no changes to OCR GCSE J277** (its listed changes were to AQA 8525). *(Secondary, and dated — treat as corroborating, not conclusive.)*
- **Open question:** the DfE announced updates to GCSE Computer Science subject content in **March 2025**, and "examination boards have the choice to adopt the suggested changes to their current specifications." No search result indicated OCR has adopted them for J277. *(Search-snippet level; the DfE document itself was not read.)*

### Inferences
- A 2027 candidate should work from **Version 3.1 (May 2026)** of the spec, and should assume the content and assessment model are **unchanged from the 2025 and 2026 series**. The 2025 and 2026 past papers are therefore fully representative.
- The only practically relevant "changes" for revision purposes are the **February 2024 ERL changes** (DO UNTIL, Modulo) and the **2024 content clarifications** (cache in primary storage, memory allocation to applications, MAC address format, nesting). Pre-2024 revision material should be checked against these four points.
- Branding change ("Cambridge OCR") means papers and certificates look different but nothing about J277 assessment changes; the family should not be alarmed by resources branded either way.

### Gaps
- **Not confirmed:** whether OCR will adopt the DfE's March 2025 updated subject content, and if so from which first-teaching cohort. This is the one thing worth re-checking on the OCR subject-updates page closer to the exam; a change adopted for first teaching 2026 or later would **not** affect a candidate sitting in 2027, but this should be verified rather than assumed.
- The DfE March 2025 subject-content document itself was not read (host unreachable).

---

## 13. Cross-cutting: highest-yield preparation activities implied by the assessment architecture

### Takeaway
This section is **inference drawn from the cited findings above**, not separately sourced. It is included because the objective asks for actionable strategy.

### Inferences
1. **Fix the Section B format rule first (5 minutes of learning, up to ~10 marks).** "Write"/"Refine" → ERL or real code only; prose, bullets and flowcharts score zero (spec p.24). Decide in advance which language the student will use and stick to it.
2. **Drill non-calculator number work to automaticity.** Denary→binary and →hex are the examiner-identified weak directions; always write two hex digits. (2023/2022/2024 J277/01 reports.)
3. **Memorise the three file-size formulae and always show working** — "Calculate" demands shown stages (spec p.32), and method marks survive arithmetic slips.
4. **Practise handwriting code without an IDE.** Paper 2 Section B is 30 marks (18.75% of the GCSE) and 60% of Paper 2 is AO3.
5. **Trace tables: write the line number and the data for every row.** (OCR exemplar guidance.) Watch the three ERL traps: `for i=0 to 9` is inclusive; `.substring(x, i)` takes start + count; arrays and substrings are 0-indexed.
6. **Answer the scenario, never the topic.** Generic definitions of abstraction scored nothing in 2024; "rewriting the question" was the named failure mode in 2022.
7. **For the single 8-mark Paper 1 question: breadth, then depth, then judgement.** Band 3 requires a "wide range of considerations" plus sustained reasoning; three developed and *different* considerations plus a conclusion is the target shape.
8. **Read the spec's "Not required" column once, properly.** It eliminates TCP/IP layer names, compression algorithms, register-to-register transfers, assemblers, paging/segmentation, character-code memorisation and memorised sort/search code — all of which appear in general-purpose GCSE CS resources.
9. **Mark own past papers against the official mark scheme, then read the matching examiners' report for that exact paper.** This is the only free resource that tells a candidate specifically how grade-9 answers differ from grade-7 ones.
10. **Treat Paper 2 as the discriminator.** In 2024 the grade-9 component boundary was 71/80 (89%) on Paper 2 versus 65/80 (81%) on Paper 1.
11. **Resource hygiene:** use only J277-badged material. AQA/Edexcel pseudocode will produce zero-scoring Section B answers.

---

## Overall research gaps and health warnings

- **The biggest gap in this research is the examiners' reports.** Network restrictions prevented reading any of them in full; only search-engine snippets were available. The report-writer should treat §6 as a partial sketch and either obtain the PDFs or flag the limitation in the final briefing. The six 2022–2024 PDF URLs and the OCR assessment page are listed in §6.
- **Grade boundary figures for 2022, 2023, 2025 and 2026 are from secondary aggregators**, not OCR's own publications (only June 2024 came from an OCR document, via snippet). The 2026 row in particular is low confidence and internally contested between sources. Grade 8 boundaries for 2022–2024 are missing entirely; the midpoint figures I mention are **my estimates and are labelled as such**.
- **Blocked hosts in this session:** `www.ocr.org.uk`, `savemyexams.com`, `papafy.com`, `stlouisgrammar.com`, `pmt.physicsandmathstutor.com` and others returned DNS/proxy refusals (403 on CONNECT). Only WebSearch result summaries were available for these. If the briefing is to be finalised to a high standard, these hosts need to be allowed in the session's network settings and the OCR documents read directly.
- **No per-topic mark weighting exists** for J277. Any such figure in the final report would be an invention.
- **No evidence was found** of examiner criticism specific to SQL, Boolean logic, sorting/searching, defensive design, validation, or network topologies — searches for those themes returned no matching report text. Absence of found evidence is not evidence of absence, and the final report should not claim examiner criticism of those topics.
- Everything attributed to "J277 spec p.N" was read directly from the PDF on disk (Version 3.1, May 2026) and is high confidence.
