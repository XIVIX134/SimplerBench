import { runBench } from "./runner";
import { aggregateAll } from "./aggregate";

async function main() {
  // Defaults for simple "bun run retry":
  // - operate on the latest batch of runs per model (same timestamp prefix)
  // - retry only failed items (errors OR incorrect/null), do not include missing by default
  if (!process.env.RETRY_FAILED_FROM_RUN && !process.env.RETRY_ALL_RUNS && !process.env.RETRY_LAST_FAILED) {
    process.env.RETRY_LATEST_BATCH = process.env.RETRY_LATEST_BATCH ?? "1";
  }
  if (!process.env.RETRY_SCOPE) {
    process.env.RETRY_SCOPE = "failed"; // errors OR incorrect/null
  }

  await runBench();
  await aggregateAll();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
