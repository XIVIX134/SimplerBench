import { runBench } from "./runner";
import { aggregateAll } from "./aggregate";

async function main() {
  await runBench();
  await aggregateAll();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
