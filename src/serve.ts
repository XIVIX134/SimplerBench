import express from "express";
import path from "node:path";
import fs from "node:fs/promises";

const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const root = process.cwd();

app.get("/api/leaderboard", async (_req: any, res: any) => {
  try {
    const p = path.join(root, "results", "leaderboard.json");
    const txt = await fs.readFile(p, "utf8");
    res.type("application/json").send(txt);
  } catch (e: any) {
    res.status(404).json({ error: "leaderboard not found", details: e?.message });
  }
});

app.get("/api/models", async (_req: any, res: any) => {
  try {
    const dir = path.join(root, "responses");
    const entries: any[] = await fs.readdir(dir, { withFileTypes: true }) as any;
    const models = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    res.json({ models });
  } catch {
    res.json({ models: [] });
  }
});

app.get("/api/runs", async (req: any, res: any) => {
  const model = String(req.query.model || "");
  if (!model) return res.status(400).json({ error: "model required" });
  try {
    const dir = path.join(root, "responses", model);
    const entries: any[] = await fs.readdir(dir, { withFileTypes: true }) as any;
    const runs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    res.json({ runs });
  } catch {
    res.json({ runs: [] });
  }
});

app.get("/api/run", async (req: any, res: any) => {
  const model = String(req.query.model || "");
  const run = String(req.query.run || "");
  if (!model || !run) return res.status(400).json({ error: "model and run required" });
  try {
    const p = path.join(root, "responses", model, run, "run_summary.json");
    const txt = await fs.readFile(p, "utf8");
    res.type("application/json").send(txt);
  } catch (e: any) {
    res.status(404).json({ error: "run not found", details: e?.message });
  }
});

app.get("/api/response", async (req: any, res: any) => {
  const model = String(req.query.model || "");
  const run = String(req.query.run || "");
  const question = String(req.query.question || "");
  if (!model || !run || !question) return res.status(400).json({ error: "model, run, question required" });
  try {
    const p = path.join(root, "responses", model, run, `q-${question}.json`);
    const txt = await fs.readFile(p, "utf8");
    res.type("application/json").send(txt);
  } catch (e: any) {
    res.status(404).json({ error: "response not found", details: e?.message });
  }
});

app.get("/api/question-stats", async (req: any, res: any) => {
  const model = String(req.query.model || "");
  if (!model) return res.status(400).json({ error: "model required" });
  try {
    const p = path.join(root, "results", model, "question_stats.json");
    const txt = await fs.readFile(p, "utf8");
    res.type("application/json").send(txt);
  } catch (e: any) {
    res.status(404).json({ error: "question stats not found", details: e?.message });
  }
});

app.get("/api/question-examples", async (req: any, res: any) => {
  const model = String(req.query.model || "");
  const question = Number(req.query.question || 0);
  const per = Math.max(1, Math.min(5, Number(req.query.per || 2))); // 1..5 examples per option
  if (!model || !question) return res.status(400).json({ error: "model and question required" });
  const dir = path.join(root, "responses", model);
  try {
    const runDirs: any[] = await fs.readdir(dir, { withFileTypes: true }) as any;
    const buckets: Record<string, any[]> = {};
    for (const rd of runDirs) {
      if (!rd.isDirectory()) continue;
      const runPath = path.join(dir, rd.name);
      const qPath = path.join(runPath, `q-${question}.json`);
      try {
        const raw = await fs.readFile(qPath, "utf8");
        const j = JSON.parse(raw);
        const key = (j?.predicted_choice ?? "null") as string;
        const excerpt = String(j?.model_answer_raw ?? "").slice(0, 500);
        const row = {
          run: rd.name,
          is_correct: !!j?.is_correct,
          correct_answer: j?.correct_answer ?? null,
          predicted_choice: j?.predicted_choice ?? null,
          latency_ms: j?.latency_ms ?? null,
          excerpt,
        };
        if (!buckets[key]) buckets[key] = [];
        if (buckets[key].length < per) buckets[key].push(row);
      } catch {}
    }
    res.json({ question_id: question, examples: buckets });
  } catch (e: any) {
    res.status(404).json({ error: "examples not available", details: e?.message });
  }
});

app.get("/api/model-metrics", async (req: any, res: any) => {
  const model = String(req.query.model || "");
  if (!model) return res.status(400).json({ error: "model required" });
  try {
    const p = path.join(root, "results", model, "metrics.json");
    const txt = await fs.readFile(p, "utf8");
    res.type("application/json").send(txt);
  } catch (e: any) {
    res.status(404).json({ error: "model metrics not found", details: e?.message });
  }
});

// Serve built web app if available
const webDist = path.join(root, "web", "dist");
app.use(express.static(webDist));

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
