/**
 * Backfill parameters field into existing run_summary.json files
 * by reading from the first question file in each run
 */
import fs from "node:fs/promises";
import path from "node:path";

async function listDirs(p: string) {
  try {
    const entries = await fs.readdir(p, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

async function listFiles(p: string) {
  try {
    const entries = await fs.readdir(p, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
}

async function main() {
  const root = process.cwd();
  const responsesRoot = path.join(root, "responses");
  const models = await listDirs(responsesRoot);

  let updated = 0;

  for (const modelName of models) {
    const modelDir = path.join(responsesRoot, modelName);
    const runDirs = await listDirs(modelDir);

    for (const runDir of runDirs) {
      const runPath = path.join(modelDir, runDir);
      const summaryPath = path.join(runPath, "run_summary.json");

      try {
        // Read current summary
        const summaryText = await fs.readFile(summaryPath, "utf8");
        const summary = JSON.parse(summaryText);

        // Skip if already has parameters
        if (summary.parameters) {
          continue;
        }

        // Find first question file to get parameters from
        const files = await listFiles(runPath);
        const qfile = files.find((f) => /^q-\d+\.json$/i.test(f));
        if (!qfile) continue;

        const qPath = path.join(runPath, qfile);
        const qText = await fs.readFile(qPath, "utf8");
        const question = JSON.parse(qText);

        if (question.parameters) {
          // Add parameters to summary
          summary.parameters = question.parameters;

          // Write back
          await fs.writeFile(
            summaryPath,
            JSON.stringify(summary, null, 2),
            "utf8"
          );
          console.log(`✓ Updated ${modelName}/${runDir}`);
          updated++;
        }
      } catch (e) {
        console.error(`✗ Failed ${modelName}/${runDir}: ${e}`);
      }
    }
  }

  console.log(`\nBackfilled parameters into ${updated} run summaries.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

