import {
  getLeaderboard,
  getModels,
  getRuns,
  getRunSummary,
  getResponse,
  getQuestionStats,
  getQuestionExamples,
  getModelMetrics,
} from "./api";
import type { QuestionStat, LeaderboardEntry, ModelMetrics } from "./api";

const app = document.getElementById("app")!;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string
) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function fmtPct(x: number) {
  return `${(x * 100).toFixed(1)}%`;
}

async function renderLeaderboard() {
  const container = el("div", "container");
  const card = el("div", "section-card");
  const head = el("div", "card-header");
  head.innerHTML = `<div class="card-title">Leaderboard</div>`;
  const body = el("div", "card-body");
  const table = el("table", "table");
  const thead = el("thead");
  thead.innerHTML = `<tr><th>Model</th><th>Accuracy (Top 5 avg)</th><th>Avg (All runs)</th><th>Runs</th><th class="muted">Avg latency</th></tr>`;
  table.appendChild(thead);
  const tbody = el("tbody");
  table.appendChild(tbody);
  body.appendChild(table);
  card.append(head, body);
  container.appendChild(card);

  const data = await getLeaderboard();
  data.forEach((row: LeaderboardEntry) => {
    const tr = el("tr", "clickable");
    const accBadge = row.accuracy >= 0.5 ? "badge ok" : "badge bad";
    const accAll = row.accuracy_all != null ? fmtPct(row.accuracy_all) : "—";
    tr.innerHTML = `<td>${
      row.model_name
    }</td><td><span class="${accBadge}">${fmtPct(
      row.accuracy
    )}</span></td><td>${accAll}</td><td>${
      row.total_runs
    }</td><td class="muted">${Math.round(row.avg_latency_ms)} ms</td>`;
    tr.addEventListener("click", () => {
      const folder = row.folder ?? row.model_name; // fallback if folder absent
      window.location.hash = `#model=${encodeURIComponent(folder)}`;
      renderModel(folder);
    });
    tbody.appendChild(tr);
  });

  return container;
}

async function renderModel(modelName: string) {
  app.innerHTML = "";
  const h = el("h2", "", `Model: ${modelName}`);
  const back = el("button", "btn btn-ghost btn-sm", "← Back");
  back.onclick = () => init();
  const head = el("div", "page-head");
  head.append(back, h);
  const container = el("div", "container");
  container.append(head);

  // Model parameters panel
  const metrics = await getModelMetrics(modelName);
  if (metrics?.parameters && Object.keys(metrics.parameters).length > 0) {
    const card = el("div", "section-card");
    const cardHead = el("div", "card-header");
    cardHead.innerHTML = `<div class="card-title">Model Parameters</div>`;
    const cbody = el("div", "card-body");
    const paramsDiv = el("div", "params-list");
    Object.entries(metrics.parameters).forEach(([key, value]) => {
      const paramRow = el("div", "param-row");
      const keySpan = el("span", "param-key", key);
      const valueSpan = el("span", "param-value");
      valueSpan.textContent =
        typeof value === "string" ? value : JSON.stringify(value);
      paramRow.append(keySpan, valueSpan);
      paramsDiv.appendChild(paramRow);
    });
    cbody.appendChild(paramsDiv);
    card.append(cardHead, cbody);
    container.appendChild(card);
  }

  // Per-question accuracy panel
  const stats = await getQuestionStats(modelName);
  if (stats.length) {
    const card = el("div", "section-card");
    const head = el("div", "card-header");
    head.innerHTML = `<div class="card-title">Per-question accuracy</div>`;
    const cbody = el("div", "card-body");
    const grid = el("div", "q-grid");
    stats.forEach((s) => {
      const cell = el("div", "q-cell");
      const pct = Math.round(s.accuracy * 100);
      cell.innerHTML = `
        <div class="q-label">Q${s.question_id}</div>
        <div class="q-bar"><div class="q-fill" style="width:${pct}%;"></div></div>
        <div class="q-meta">${pct}% • ${s.correct}/${s.total}</div>
      `;
      cell.title = optionCountsTooltip(s);
      cell.addEventListener("click", () => openQuestionPanel(modelName, s));
      grid.appendChild(cell);
    });
    cbody.appendChild(grid);
    card.append(head, cbody);
    container.appendChild(card);
  }

  const runs = await getRuns(modelName);
  if (!runs.length) {
    container.append(el("p", "muted", "No runs found."));
    return;
  }
  const runsCard = el("div", "section-card");
  const runsHead = el("div", "card-header");
  runsHead.innerHTML = `<div class="card-title">Runs</div>`;
  const ulWrap = el("div", "card-body");
  const ul = el("ul");
  for (const run of runs) {
    const li = el("li");
    const a = el("a");
    a.href = "#";
    a.textContent = run;
    a.onclick = async (e) => {
      e.preventDefault();
      await renderRun(modelName, run);
    };
    li.appendChild(a);
    ul.appendChild(li);
  }
  ulWrap.appendChild(ul);
  runsCard.append(runsHead, ulWrap);
  container.appendChild(runsCard);
  app.appendChild(container);
}

async function renderRun(modelName: string, runId: string) {
  app.innerHTML = "";
  const container = el("div", "container");
  const title = el("h2", "", `${modelName} · ${runId}`);
  const back = el("button", "btn btn-ghost btn-sm", "← Back to model");
  back.onclick = () => renderModel(modelName);
  const head = el("div", "page-head");
  head.append(back, title);
  container.append(head);

  const summary = await getRunSummary(modelName, runId);
  if (!summary) {
    app.append(el("p", "muted", "Run summary not found."));
    return;
  }

  const meta = el("div", "grid");
  meta.innerHTML = `
    <div><strong>Accuracy</strong><div>${fmtPct(summary.accuracy)}</div></div>
    <div><strong>Avg latency</strong><div>${Math.round(
      summary.avg_latency_ms
    )} ms</div></div>
    <div><strong>Questions</strong><div>${summary.question_count}</div></div>
  `;
  container.append(meta);

  // Load individual question files 1..question_count
  const tableCard = el("div", "section-card");
  const tHead = el("div", "card-header");
  tHead.innerHTML = `<div class="card-title">Questions</div>`;
  const tBody = el("div", "card-body");
  const table = el("table", "table");
  table.innerHTML = `<thead><tr><th>Q#</th><th>Predicted</th><th>Correct</th><th>Latency</th><th>OK?</th></tr></thead>`;
  const tbody = el("tbody");
  table.appendChild(tbody);
  tBody.appendChild(table);
  tableCard.append(tHead, tBody);
  container.appendChild(tableCard);
  app.appendChild(container);

  for (let i = 1; i <= summary.question_count; i++) {
    const r = await getResponse(modelName, runId, i);
    if (!r) continue;
    const tr = el("tr", r.is_correct ? "ok" : "bad");
    tr.innerHTML = `<td>${r.question_id}</td><td>${
      r.predicted_choice ?? "–"
    }</td><td>${r.correct_answer}</td><td>${Math.round(
      r.latency_ms
    )} ms</td><td>${r.is_correct ? "✓" : "✗"}</td>`;
    tr.addEventListener("click", () =>
      openTextModal(
        `Q${r.question_id} · ${r.is_correct ? "✓" : "✗"}`,
        r.model_answer_raw
      )
    );
    tbody.appendChild(tr);
  }
}

async function init() {
  app.innerHTML = "";
  const header = el("header", "header");
  header.innerHTML = `<div class="brand"><span class="dot"></span><div class="title">SimplerBench</div></div>`;
  app.appendChild(header);

  const content = el("div");
  content.appendChild(await renderLeaderboard());
  app.appendChild(content);
}

function openTextModal(title: string, text: string) {
  const overlay = el("div", "modal-overlay");
  const panel = el("div", "modal");
  const header = el("div", "modal-header");
  header.innerHTML = `<strong>${escapeHtml(
    title
  )}</strong><span class="spacer"></span><button class="btn" id="closeTextBtn">✕</button>`;
  const body = el("div", "modal-body");
  const pre = el("pre");
  pre.className = "ex-text";
  pre.textContent = text || "(no content)";
  body.appendChild(pre);
  panel.append(header, body);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);
  (document.getElementById("closeTextBtn") as HTMLButtonElement).onclick = () =>
    overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
}

function optionCountsTooltip(s: QuestionStat): string {
  const labels = ["A", "B", "C", "D", "E", "F", "null"];
  return labels.map((k) => `${k}: ${s.counts[k] ?? 0}`).join(" | ");
}

async function openQuestionPanel(modelName: string, s: QuestionStat) {
  const overlay = el("div", "modal-overlay");
  const panel = el("div", "modal");
  const header = el("div", "modal-header");
  header.innerHTML = `<strong>Question ${s.question_id}</strong><span class="spacer"></span><button class="btn" id="closeBtn">✕</button>`;
  const body = el("div", "modal-body");
  const counts = el("div");
  counts.innerHTML =
    `<div class="muted">Per-option counts</div>` +
    ["A", "B", "C", "D", "E", "F", "null"]
      .map((k) => `<div>${k}: <strong>${s.counts[k] ?? 0}</strong></div>`)
      .join("");

  body.appendChild(counts);

  const examples = await getQuestionExamples(modelName, s.question_id, 2);
  if (examples) {
    const exWrap = el("div");
    exWrap.innerHTML = `<h4>Examples</h4>`;
    const options = ["A", "B", "C", "D", "E", "F", "null"];
    options.forEach((opt: string) => {
      const arr = examples.examples[opt];
      if (!arr || !arr.length) return;
      const section = el("div", "ex-section");
      section.innerHTML = `<div class="ex-opt">${opt}</div>`;
      arr.forEach((item: any) => {
        const row = el("div", "ex-row");
        row.innerHTML = `
          <div class="ex-meta">${item.is_correct ? "✓" : "✗"} • run ${
          item.run
        } • ${item.latency_ms ? Math.round(item.latency_ms) + " ms" : ""}</div>
          <div class="ex-text">${escapeHtml(item.excerpt)}</div>
        `;
        row.addEventListener("click", async () => {
          // Fetch full response for this run/question to show full text
          const full = await getResponse(modelName, item.run, s.question_id);
          if (full && full.model_answer_raw) {
            alert(full.model_answer_raw);
          }
        });
        section.appendChild(row);
      });
      exWrap.appendChild(section);
    });
    body.appendChild(exWrap);
  }

  panel.append(header, body);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);
  (document.getElementById("closeBtn") as HTMLButtonElement).onclick = () =>
    overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] || c)
  );
}

init();
