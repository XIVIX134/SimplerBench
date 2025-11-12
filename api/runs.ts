import type { VercelRequest, VercelResponse } from "@vercel/node";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const model = String(req.query.model || "");

  if (!model) {
    return res.status(400).json({ error: "model required" });
  }

  try {
    const dir = join(process.cwd(), "responses", model);
    const entries = await readdir(dir, { withFileTypes: true });
    const runs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    res.status(200).json({ runs });
  } catch {
    res.status(200).json({ runs: [] });
  }
}
