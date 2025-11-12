#!/usr/bin/env bun
/**
 * CLI wrapper for simplebench
 * Usage:
 *   bun run bench                        # run normal benchmark
 *   bun run bench retry                  # retry latest batch
 *   bun run bench retry <runId>          # retry specific run
 *   bun run bench retry <runId> <q-10>   # retry specific question in run
 */

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] !== "retry") {
    // Normal bench mode
    const { runBench } = await import("./runner");
    await runBench();
  } else {
    // Retry mode with args
    const [, runId, question] = args;

    if (runId) {
      process.env.RETRY_FAILED_FROM_RUN = runId;
    } else {
      process.env.RETRY_LATEST_BATCH = "1";
    }

    if (question) {
      // Extract question number from "q-10" or "10"
      const qMatch = question.match(/(?:q-)?(\d+)/);
      if (qMatch) {
        process.env.RETRY_QUESTIONS = qMatch[1];
      }
    }

    const { runBench } = await import("./runner");
    await runBench();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

export {};
