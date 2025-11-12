import type { VercelRequest, VercelResponse } from "@vercel/node";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

export default async function handler(
  _req: VercelRequest,
  res: VercelResponse
) {
  try {
    const dir = join(process.cwd(), "responses");
    const entries = await readdir(dir, { withFileTypes: true });
    const models = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    res.status(200).json({ models });
  } catch {
    res.status(200).json({ models: [] });
  }
}
