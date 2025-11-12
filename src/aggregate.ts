import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { LeaderboardEntry, ModelMetrics, RunSummary } from "./types";

async function exists(p: string) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readJSON<T>(p: string): Promise<T> {
  const buf = await fs.readFile(p, "utf8");
  return JSON.parse(buf) as T;
}

async function listDirs(p: string) {
  try {
    const entries: any[] = (await fs.readdir(p, {
      withFileTypes: true,
    })) as any;
    const names: string[] = [];
    for (const e of entries) {
      if (e.isDirectory()) names.push(e.name);
    }
    return names;
  } catch {
    return [];
  }
}

async function listFiles(p: string) {
  try {
    const entries: any[] = (await fs.readdir(p, {
      withFileTypes: true,
    })) as any;
    const names: string[] = [];
    for (const e of entries) {
      if (e.isFile()) names.push(e.name);
    }
    return names;
  } catch {
    return [];
  }
}

function parseFinalFromText(text: string | undefined | null): string | null {
  if (!text || typeof text !== "string") return null;
  let m = text.match(/Final\s*Answer\s*[:\-]\s*([A-F])(?![a-z])/i);
  if (m) return m[1].toUpperCase();
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/__(.*?)__/g, "$1");
  const lines = cleaned.split(/\r?\n/).map((l) => l.trim());
  for (const line of lines) {
    const mm = line.match(
      /^\s*[>\-\*\u2022\u25CF\u25E6\u2023\u2043\s]*\(?([A-F])\)?[)\.:\-]\s+/
    );
    if (mm) return mm[1].toUpperCase();
  }
  const windows: RegExp[] = [
    /(?:answer\s+is|most\s+(?:appropriate|likely)\s+answer\s+is)\s*[:\-\s]*([A-F])(?![a-z])/i,
    /^(?:answer|final)\s*[:\-]\s*([A-F])(?![a-z])/im,
    /\boption\s*([A-F])\b/i,
  ];
  for (const re of windows) {
    const m2 = cleaned.match(re);
    if (m2) return (m2 as RegExpMatchArray)[1].toUpperCase();
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const mm = lines[i].match(/^([A-F])$/);
    if (mm) return mm[1].toUpperCase();
  }
  return null;
}

function avg(nums: number[]) {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
}

export async function aggregateAll() {
  const root = process.cwd();
  const responsesRoot = path.join(root, "responses");
  const resultsRoot = path.join(root, "results");
  await fs.mkdir(resultsRoot, { recursive: true });

  const models = await listDirs(responsesRoot);
  const leaderboard: LeaderboardEntry[] = [];

  for (const modelName of models) {
    const modelDir = path.join(responsesRoot, modelName);
    const runDirs = await listDirs(modelDir);
    const runs: RunSummary[] = [];
    // Per-question aggregation across all runs
    const perQuestion: Record<
      string,
      {
        question_id: number;
        total: number;
        correct: number;
        counts: Record<string, number>; // A..F,null
      }
    > = {};
    for (const run of runDirs) {
      const sumPath = path.join(modelDir, run, "run_summary.json");
      if (!(await exists(sumPath))) continue;
      try {
        const summary = await readJSON<RunSummary>(sumPath);
        runs.push(summary);
        // Scan question files for this run
        const files = await listFiles(path.join(modelDir, run));
        const qfiles = files.filter((f) => /^q-\d+\.json$/i.test(f));
        for (const qf of qfiles) {
          try {
            const q = await readJSON<any>(path.join(modelDir, run, qf));
            const qid: number =
              q?.question_id ?? Number(qf.match(/q-(\d+)\.json/i)?.[1] ?? 0);
            if (!qid) continue;
            const key = String(qid);
            if (!perQuestion[key]) {
              perQuestion[key] = {
                question_id: qid,
                total: 0,
                correct: 0,
                counts: {},
              };
            }
            perQuestion[key].total += 1;
            const predicted: string | null =
              (q?.predicted_choice as string | null) ??
              parseFinalFromText(q?.model_answer_raw);
            const isCorrect =
              typeof q?.is_correct === "boolean"
                ? q.is_correct
                : predicted
                ? predicted === q?.correct_answer
                : false;
            if (isCorrect) perQuestion[key].correct += 1;
            const choice = (predicted ?? "null") as string;
            perQuestion[key].counts[choice] =
              (perQuestion[key].counts[choice] ?? 0) + 1;
          } catch {}
        }
      } catch (e) {
        // skip malformed
      }
    }
    if (!runs.length) continue;

    const sortedAcc = runs.map((r) => r.accuracy).sort((a, b) => b - a);
    const top5Acc = avg(sortedAcc.slice(0, 5));
    const overallAcc = avg(sortedAcc);
    const overallLatency = avg(runs.map((r) => r.avg_latency_ms));
    const modelMetrics: ModelMetrics = {
      model: runs[0].model,
      model_name: runs[0].model_name,
      parameters: runs[0].parameters, // include model parameters
      runs: runs.sort((a, b) => a.runId.localeCompare(b.runId)),
      overall: {
        accuracy: overallAcc,
        avg_latency_ms: overallLatency,
        total_runs: runs.length,
      },
    };

    const outDir = path.join(resultsRoot, modelName);
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(
      path.join(outDir, "metrics.json"),
      JSON.stringify(modelMetrics, null, 2),
      "utf8"
    );
    // Write per-question stats sorted by question_id
    const pqArr = Object.values(perQuestion)
      .sort((a, b) => a.question_id - b.question_id)
      .map((s) => ({
        question_id: s.question_id,
        total: s.total,
        correct: s.correct,
        accuracy: s.total ? s.correct / s.total : 0,
        counts: s.counts,
      }));
    await fs.writeFile(
      path.join(outDir, "question_stats.json"),
      JSON.stringify(pqArr, null, 2),
      "utf8"
    );

    leaderboard.push({
      model: modelMetrics.model,
      model_name: modelMetrics.model_name,
      // Show Top-5 runs average accuracy on the leaderboard
      accuracy: top5Acc,
      // Also include average across all runs
      accuracy_all: overallAcc,
      avg_latency_ms: modelMetrics.overall.avg_latency_ms,
      total_runs: modelMetrics.overall.total_runs,
      folder: modelName,
      parameters: modelMetrics.parameters, // include model parameters
    });
  }

  // sort by accuracy desc, then latency asc
  leaderboard.sort((a, b) => {
    if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
    return a.avg_latency_ms - b.avg_latency_ms;
  });

  await fs.writeFile(
    path.join(resultsRoot, "leaderboard.json"),
    JSON.stringify(leaderboard, null, 2),
    "utf8"
  );
  console.log(`Aggregated ${leaderboard.length} model(s).`);
}
// If executed directly via `bun run src/aggregate.ts`, run the aggregator.
const isDirect = (() => {
  try {
    return import.meta.url === pathToFileURL(process.argv[1]!).href;
  } catch {
    return false;
  }
})();

if (isDirect) {
  aggregateAll().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
