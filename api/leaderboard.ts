import type { VercelRequest, VercelResponse } from "@vercel/node";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export default async function handler(
  _req: VercelRequest,
  res: VercelResponse
) {
  try {
    const filePath = join(process.cwd(), "results", "leaderboard.json");
    const data = await readFile(filePath, "utf8");
    res.setHeader("Content-Type", "application/json");
    res.status(200).send(data);
  } catch (error: any) {
    res.status(404).json({
      error: "leaderboard not found",
      details: error?.message,
    });
  }
}
