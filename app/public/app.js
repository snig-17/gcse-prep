// Wiring only: fetch, events, DOM. Every rule lives in logic.js.
import {
  answersHtml, buildConfirmEdits, buildLevelConfirmEdits, calibrationHtml, coverageScreenHtml, draftCardHtml, draftRevealHtml,
  escalationsHtml, isLevelsAnswer, noticesHtml, satAtIso, todayHtml, esc,
} from "/logic.js";

const $ = (s) => document.querySelector(s);
const PLAN_KEY = "planEnds";

async function api(path, init) {
  const r = await fetch(path, init);
  const body = await r.json().catch(() => ({}));
  // Server error strings are fixed text (never model output), safe to show.
  if (!r.ok) throw new Error(typeof body.error === "string" ? body.error : `Request failed (${r.status})`);
  return body;
}
const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
const say = (el, msg, bad = false) => { el.textContent = msg; el.className = bad ? "error" : ""; };

// ---- tabs ----
function show() {
  const tab = ["today", "log", "coverage"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "today";
  for (const s of document.querySelectorAll(".screen")) s.hidden = s.id !== tab;
  for (const a of document.querySelectorAll(".tabs a")) a.dataset.tab === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  ({ today: loadToday, log: loadLog, coverage: loadCoverage })[tab]();
}
window.addEventListener("hashchange", show);

// ---- Today ----
async function loadToday() {
  const el = $("#today-body");
  try { el.innerHTML = todayHtml(await api(`/api/today?minutes=${encodeURIComponent($("#minutes").value)}`)); }
  catch (e) { say(el, e.message, true); }
}
$("#minutes").addEventListener("change", loadToday);

// Each card's record control (spec 7.3a). Without this the queue has no way to change: three of
// the four actions are not paper uploads, so nothing she did could reach the scheduler.
$("#today-body").addEventListener("click", async (ev) => {
  const btn = ev.target.closest("button[data-statement]"); if (!btn) return;
  const card = btn.closest(".item");
  for (const b of card.querySelectorAll("button[data-statement]")) b.disabled = true;
  try {
    await post("/api/attempts", {
      statementId: Number(btn.dataset.statement),
      correct: btn.dataset.correct === "1",
      conditions: btn.dataset.conditions,
    });
    // Reload: the attempt changes the queue, which is the whole point of the control.
    await loadToday();
  } catch (e) {
    const p = document.createElement("p");
    p.className = "error"; p.textContent = e.message;
    card.append(p);
    for (const b of card.querySelectorAll("button[data-statement]")) b.disabled = false;
  }
});

// ---- Log ----
let papers = [];
async function loadLog() {
  try {
    // Today by default; she changes it when the paper was sat earlier and is only being uploaded now.
    if (!$("#sat-at").value) $("#sat-at").value = new Date().toISOString().slice(0, 10);
    if (!papers.length) {
      papers = await api("/api/papers");
      $("#paper").innerHTML = papers.map((p) => `<option value="${esc(p.paperCode)}" data-subject="${esc(p.subject)}">${esc(p.subject)} ${esc(p.paperCode)} (${esc(p.maxMarks)} marks)</option>`).join("");
    }
    await Promise.all([loadDrafts(), loadUnmarked()]);
  } catch (e) { say($("#drafts"), e.message, true); }
}

async function loadUnmarked() {
  const list = await api("/api/captures");
  $("#unmarked").innerHTML = list.length
    ? `<h2>Uploaded, not marked</h2><ul>${list.map((c) => `<li>Upload ${esc(c.id)} (${esc(c.status)}) <button type="button" class="secondary retry" data-id="${esc(c.id)}">Mark this one</button></li>`).join("")}</ul>`
    : "";
}
$("#unmarked").addEventListener("click", (ev) => {
  const b = ev.target.closest(".retry"); if (!b) return;
  $("#upload-form").dataset.captureId = b.dataset.id;
  say($("#log-status"), `Upload ${b.dataset.id} selected: choose its paper, paste its mark scheme and press the button. No new file needed.`);
});

$("#upload-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.currentTarget, status = $("#log-status"), go = $("#go");
  go.disabled = true;
  try {
    const opt = $("#paper").selectedOptions[0];
    let captureId = form.dataset.captureId ? Number(form.dataset.captureId) : null;
    const file = $("#file").files[0];
    if (file) {
      say(status, "Uploading…");
      const minted = await post("/api/log/upload-url", { subject: opt.dataset.subject.toLowerCase() });
      const put = await fetch(minted.url, { method: "PUT", headers: { "content-type": "application/pdf" }, body: file });
      const body = await put.json().catch(() => ({}));
      if (!put.ok) throw new Error(typeof body.error === "string" ? body.error : "Upload failed");
      captureId = body.captureId;
    }
    if (!captureId) throw new Error("Choose the PDF to upload.");
    say(status, "Marking… this can take a few minutes. Keep this page open.");
    const result = await post(`/api/captures/${captureId}/process`, {
      paperCode: opt.value, series: $("#series").value, markSchemeText: $("#markscheme").value, conditions: $("#conditions").value,
      satAt: satAtIso($("#sat-at").value),
    });
    say(status, `${result.pendingIds.length} drafts ready to confirm below.`);
    $("#markscheme").value = ""; $("#file").value = ""; delete form.dataset.captureId;
    await loadLog();
  } catch (e) {
    say(status, e.message, true); await loadUnmarked().catch(() => {});
  } finally { go.disabled = false; }
});

async function loadDrafts() {
  const el = $("#drafts");
  const [drafts, notices] = await Promise.all([api("/api/pending"), api("/api/pending/notices")]);
  // Stored with the capture, so they are here even if the tab was backgrounded while marking.
  $("#notices").innerHTML = notices.map(noticesHtml).join("");
  if (!drafts.length) { el.textContent = "Nothing waiting for you."; return; }
  const ids = [...new Set(drafts.flatMap((d) => d.statements.map((s) => s.statementId)))];
  const rows = ids.length ? await api(`/api/statements?ids=${ids.join(",")}`) : [];
  const labels = Object.fromEntries(rows.map((r) => [r.id, r]));
  el.innerHTML = drafts.map((d) => draftCardHtml(d, labels)).join("");
  el._drafts = Object.fromEntries(drafts.map((d) => [d.id, d]));
  el._labels = labels;
}

$("#drafts").addEventListener("change", (ev) => {
  if (!ev.target.classList.contains("tick")) return;
  const card = ev.target.closest(".draft");
  card.querySelector(".written").textContent = String(card.querySelectorAll(".tick:checked").length);
});

/** A levels card's answer is the index of the one level she picked; a tick card's is one boolean per mark. */
const chosenLevel = (card) => {
  const picked = card.querySelector(".level-pick:checked");
  return picked ? Number(picked.value) : null;
};
$("#drafts").addEventListener("click", async (ev) => {
  const btn = ev.target.closest("button[data-draft]"); if (!btn) return;
  const card = btn.closest(".draft"), id = btn.dataset.draft, status = $("#log-status");
  btn.disabled = true;
  try {
    const draft = $("#drafts")._drafts[id];
    const levels = isLevelsAnswer(draft);
    if (btn.classList.contains("commit")) {
      // Lock her answer, then (and only then) show the AI's reading.
      if (levels) {
        const pick = chosenLevel(card);
        if (pick === null) { say(status, "Pick the level your answer meets."); return; }
        for (const r of card.querySelectorAll(".level-pick")) r.disabled = true;
        card.querySelector(".reveal").innerHTML = draftRevealHtml(draft, pick, $("#drafts")._labels);
      } else {
        const boxes = [...card.querySelectorAll(".tick")];
        boxes.forEach((t) => (t.disabled = true));
        card.querySelector(".reveal").innerHTML = draftRevealHtml(draft, boxes.map((t) => t.checked), $("#drafts")._labels);
      }
      btn.hidden = true;
      return;
    }
    if (btn.classList.contains("reject")) {
      if (!confirm("Throw this draft away? It will not count for anything.")) return;
      await post(`/api/pending/${id}/reject`);
    } else if (levels) {
      const pick = chosenLevel(card);
      if (pick === null) { say(status, "Pick the level your answer meets."); return; }
      await post(`/api/pending/${id}/confirm`, { edits: buildLevelConfirmEdits(draft, pick) });
    } else {
      const ticks = [...card.querySelectorAll(".tick")].map((t) => t.checked);
      if (!ticks.some(Boolean) && !confirm("No mark points ticked: this records 0 marks. Continue?")) return;
      await post(`/api/pending/${id}/confirm`, { edits: buildConfirmEdits(draft, ticks) });
    }
    card.remove();
    if (!document.querySelector(".draft")) $("#drafts").textContent = "Nothing waiting for you.";
  } catch (e) { say(status, e.message, true); }
  finally { btn.disabled = false; }
});

// ---- Coverage ----
function readPlanEnds() { try { return JSON.parse(localStorage.getItem(PLAN_KEY) ?? "{}"); } catch { return {}; } }
function writePlanEnds(v) { try { localStorage.setItem(PLAN_KEY, JSON.stringify(v)); } catch { /* private mode: no note next time */ } }

async function loadCoverage() {
  try {
    const [cov, cal, esc_] = await Promise.all([api("/api/coverage"), api("/api/calibration"), api("/api/escalations")]);
    const prev = readPlanEnds();
    $("#coverage-body").innerHTML = coverageScreenHtml(cov, prev);
    writePlanEnds(Object.fromEntries(Object.entries(cov).map(([k, v]) => [k, v.planEnd])));
    $("#calibration").innerHTML = calibrationHtml(cal.bias);
    $("#escalations").innerHTML = escalationsHtml(esc_.escalations);
    $("#answers").innerHTML = answersHtml(await api("/api/answers"));
  } catch (e) { say($("#coverage-body"), e.message, true); }
}

$("#answers").addEventListener("click", async (ev) => {
  const btn = ev.target.closest(".save-teacher"); if (!btn) return;
  const li = btn.closest(".answer"), input = li.querySelector(".teacher-mark");
  if (input.value === "" || !input.checkValidity()) { input.reportValidity(); return; }
  btn.disabled = true;
  try { await post(`/api/attempts/${btn.dataset.attempt}/teacher-reading`, { marks: Number(input.value) }); await loadCoverage(); }
  catch (e) { say($("#answers-status"), e.message, true); }
  finally { btn.disabled = false; }
});

show();
