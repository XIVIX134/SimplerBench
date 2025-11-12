import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chatCompletion, parseFinalAnswer } from "./providers/openrouter";
import { chatCompletionMoonshot } from "./providers/moonshot";
import { chatCompletionGoogle } from "./providers/google";
import { chatCompletionDeepseek } from "./providers/deepseek";
import {
  Config,
  Dataset,
  MCQItem,
  ORMessage,
  QuestionResult,
  RunSummary,
} from "./types";
import { createPool } from "./utils/concurrency";

async function readJSON<T>(p: string): Promise<T> {
  const buf = await fs.readFile(p, "utf8");
  return JSON.parse(buf) as T;
}

async function ensureDir(p: string) {
  await fs.mkdir(p, { recursive: true });
}

function nowISO() {
  return new Date().toISOString();
}

function runId(idx: number) {
  const d = new Date();
  const stamp = d
    .toISOString()
    .replace(/[-:TZ.]/g, "")
    .slice(0, 14);
  return `${stamp}-run${idx + 1}`;
}

export async function runBench() {
  const root = process.cwd();
  const config = await readJSON<Config>(path.join(root, "config.json"));
  const dataset = await readJSON<Dataset>(path.join(root, "Dataset.json"));
  const systemPrompt = await fs.readFile(
    path.join(root, "system-prompt.txt"),
    "utf8"
  );

  // Filter enabled models (default to enabled if not specified)
  const enabledModels = config.models.filter((m: any) => m.enabled !== false);
  console.log(
    `Enabled models: ${enabledModels.length} of ${config.models.length}`
  );
  if (enabledModels.length === 0) {
    console.error("No enabled models in config.");
    process.exit(1);
  }

  // Determine required providers and validate env keys
  const needsOpenRouter = enabledModels.some(
    (m: any) => (m.provider ?? "openrouter") === "openrouter"
  );
  const needsMoonshot = enabledModels.some(
    (m: any) => (m.provider ?? "openrouter") === "moonshot"
  );
  const needsGoogle = enabledModels.some(
    (m: any) => (m.provider ?? "openrouter") === "google"
  );
  const needsDeepseek = enabledModels.some(
    (m: any) => (m.provider ?? "openrouter") === "deepseek"
  );

  const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
  const MOONSHOT_API_KEY = process.env.MOONSHOT_API_KEY;
  const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
  const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;
  if (needsOpenRouter && !OPENROUTER_API_KEY) {
    console.error(
      "Missing OPENROUTER_API_KEY env var (required by at least one model)."
    );
    process.exit(1);
  }
  if (needsMoonshot && !MOONSHOT_API_KEY) {
    console.error(
      "Missing MOONSHOT_API_KEY env var (required by at least one model)."
    );
    process.exit(1);
  }
  if (needsGoogle && !GEMINI_API_KEY) {
    console.error(
      "Missing GEMINI_API_KEY env var (required by at least one model)."
    );
    process.exit(1);
  }
  if (needsDeepseek && !DEEPSEEK_API_KEY) {
    console.error(
      "Missing DEEPSEEK_API_KEY env var (required by at least one model)."
    );
    process.exit(1);
  }

  // Preflight: test a tiny request per model before running the full benchmark
  for (const model of enabledModels) {
    const provider = (model as any).provider ?? "openrouter";
    const useStructuredForThis =
      provider === "moonshot" ? true : !!config.useStructuredOutputs;
    const messages: ORMessage[] = [
      {
        role: "system",
        content: "Preflight check: respond briefly as instructed.",
      },
      ...(useStructuredForThis
        ? [
            {
              role: "system",
              content:
                "Return only a JSON object: { final_answer: 'A', explanation: 'ok' }",
            } as ORMessage,
          ]
        : []),
      {
        role: "user",
        content: useStructuredForThis
          ? 'Health check: reply with {"final_answer": "A", "explanation": "ok"}.'
          : "Health check: reply 'OK'.",
      },
    ];

    try {
      const mergedParams: Record<string, unknown> = {
        ...(model.parameters || {}),
        temperature: 0,
      };
      // Remove non-generation-config keys if present
      if ("system_prompt" in (mergedParams as any))
        delete (mergedParams as any).system_prompt;
      if ("system_prompt_append" in (mergedParams as any))
        delete (mergedParams as any).system_prompt_append;
      if (provider === "moonshot") {
        await chatCompletionMoonshot({
          apiKey: MOONSHOT_API_KEY!,
          model: model.model,
          baseURL: (model as any).baseURL,
          messages,
          parameters: mergedParams,
          useStructured: true,
        });
      } else if (provider === "google") {
        await chatCompletionGoogle({
          apiKey: GEMINI_API_KEY!,
          model: model.model,
          baseURL: (model as any).baseURL,
          messages,
          parameters: mergedParams,
          useStructured: !!config.useStructuredOutputs,
          headers: (model as any).headers,
        });
      } else if (provider === "deepseek") {
        await chatCompletionDeepseek({
          apiKey: DEEPSEEK_API_KEY!,
          model: model.model,
          baseURL: (model as any).baseURL,
          messages,
          parameters: mergedParams,
          useStructured: !!config.useStructuredOutputs,
          headers: {
            ...(config.httpHeaders || {}),
            ...((model as any).headers || {}),
          },
        });
      } else {
        await chatCompletion({
          apiKey: OPENROUTER_API_KEY!,
          model: model.model,
          messages,
          headers: {
            ...(config.httpHeaders || {}),
            ...((model as any).headers || {}),
          },
          parameters: mergedParams,
          useStructured: !!config.useStructuredOutputs,
        });
      }
      console.log(`Preflight OK for ${model.name} (${provider})`);
    } catch (e: any) {
      const status = e?.status as number | undefined;
      console.error(`Preflight FAILED for ${model.name} (${provider})`);
      console.error(e?.message ?? String(e));
      if (provider === "moonshot" && status === 401) {
        console.error(
          "Hint: Verify MOONSHOT_API_KEY and that baseURL matches your key region (use https://api.moonshot.ai/v1 or https://api.moonshot.cn/v1)."
        );
      }
      process.exit(1);
    }
  }

  const globalPool = createPool(Math.max(1, config.concurrency));

  const tasks: Array<() => Promise<void>> = [];

  for (const model of enabledModels) {
    // Determine if we should retry failed from a specific run
    const retryFromRunIdEnv =
      process.env.RETRY_FAILED_FROM_RUN || (config as any).retryFromRunId;
    const retryLastEnv = process.env.RETRY_LAST_FAILED;
    const retryAllRunsFlag =
      (config as any).retryAllRuns === true ||
      /^(1|true)$/i.test(process.env.RETRY_ALL_RUNS ?? "");

    // Helper to find the latest runId for this model under responses/
    async function getLatestRunIdForModel(): Promise<string | undefined> {
      const modelDir = path.join(root, "responses", sanitize(model.name));
      try {
        const entries = await fs.readdir(modelDir, { withFileTypes: true });
        const runDirs = entries
          .filter((e) => e.isDirectory() && /-run\d+$/.test(e.name))
          .map((e) => e.name);
        runDirs.sort(); // lexicographic; timestamp prefix keeps chronological order
        return runDirs.at(-1);
      } catch {
        return undefined;
      }
    }

    // Helper to list all runIds for this model
    async function listAllRunIdsForModel(): Promise<string[]> {
      const modelDir = path.join(root, "responses", sanitize(model.name));
      try {
        const entries = await fs.readdir(modelDir, { withFileTypes: true });
        const runDirs = entries
          .filter((e) => e.isDirectory() && /-run\d+$/.test(e.name))
          .map((e) => e.name);
        runDirs.sort();
        return runDirs;
      } catch {
        return [];
      }
    }

    // Build set of question IDs to retry (if requested)
    // Accept an additional alias "failed" which equals errors OR incorrect/null (but NOT missing)
    const retryScopeEnv = process.env.RETRY_SCOPE as
      | ("all" | "errors" | "incorrect" | "missing" | "failed")
      | undefined;
    const retryScopeGlobal = (retryScopeEnv ||
      (config as any).retryScope ||
      "all") as "all" | "errors" | "incorrect" | "missing" | "failed";

    // Support for retrying specific question IDs (e.g., RETRY_QUESTIONS="10" or "1,5,10")
    const retryQuestionsEnv = process.env.RETRY_QUESTIONS;
    const retryQuestionsConfig = (config as any).retryQuestions;
    const specificQuestions = retryQuestionsEnv
      ? new Set(
          retryQuestionsEnv
            .split(",")
            .map((s) => Number(s.trim()))
            .filter((n) => !isNaN(n) && n > 0)
        )
      : retryQuestionsConfig && Array.isArray(retryQuestionsConfig)
      ? new Set(
          retryQuestionsConfig.filter(
            (n: any) => typeof n === "number" && n > 0
          )
        )
      : null;

    async function computeRetrySetForRun(runDir: string): Promise<Set<number>> {
      // If specific questions are requested, only retry those
      if (specificQuestions && specificQuestions.size > 0) {
        console.log(
          `Retrying specific questions: ${Array.from(specificQuestions).join(
            ", "
          )}`
        );
        return specificQuestions;
      }

      const allIds = new Set<number>(
        dataset.eval_data.map((d) => d.question_id)
      );
      const files = await fs.readdir(runDir).catch(() => [] as string[]);
      const present = new Map<number, QuestionResult>();
      for (const f of files) {
        const m = f.match(/^q-(\d+)\.json$/);
        if (!m) continue;
        const qid = Number(m[1]);
        try {
          const rec = await readJSON<QuestionResult>(path.join(runDir, f));
          present.set(qid, rec);
        } catch {
          present.set(qid, {
            question_id: qid,
            prompt: "",
            correct_answer: "A",
            model_answer_raw: "",
            predicted_choice: null,
            is_correct: null,
            latency_ms: 0,
            model: "",
            model_name: "",
            timestamp: nowISO(),
            error: { message: "unreadable" },
          } as any);
        }
      }
      const idsToRetry = new Set<number>();
      if (retryScopeGlobal === "missing" || retryScopeGlobal === "all") {
        for (const id of allIds) {
          if (!present.has(id)) idsToRetry.add(id);
        }
      }
      if (
        retryScopeGlobal === "errors" ||
        retryScopeGlobal === "all" ||
        retryScopeGlobal === "failed"
      ) {
        for (const [id, rec] of present) {
          const hasTransportErr = !!rec?.error;
          const hasErrorText =
            typeof rec?.model_answer_raw === "string" &&
            rec.model_answer_raw.startsWith("ERROR:");
          if (hasTransportErr || hasErrorText) idsToRetry.add(id);
        }
      }
      if (
        retryScopeGlobal === "incorrect" ||
        retryScopeGlobal === "all" ||
        retryScopeGlobal === "failed"
      ) {
        for (const [id, rec] of present) {
          if (rec?.error) continue;
          const isIncorrect = rec?.is_correct === false;
          const noFinal = rec?.predicted_choice == null;
          if (isIncorrect || noFinal) idsToRetry.add(id);
        }
      }
      return idsToRetry;
    }

    let runIdsToProcess: string[] | undefined;
    if (retryFromRunIdEnv) {
      runIdsToProcess = [retryFromRunIdEnv];
    } else if (retryAllRunsFlag) {
      runIdsToProcess = await listAllRunIdsForModel();
    } else if (retryLastEnv) {
      const latest = await getLatestRunIdForModel();
      runIdsToProcess = latest ? [latest] : [];
    } else if (/^(1|true)$/i.test(process.env.RETRY_LATEST_BATCH ?? "")) {
      // Select the latest timestamp batch: all run folders sharing the max timestamp prefix
      const all = await listAllRunIdsForModel();
      if (all.length) {
        const prefixes = all.map((n) => n.replace(/-run\d+$/i, ""));
        // the list is sorted, so the last prefix is the max
        const latestPrefix = prefixes[prefixes.length - 1];
        runIdsToProcess = all.filter((n) =>
          n.startsWith(latestPrefix + "-run")
        );
      } else {
        runIdsToProcess = [];
      }
    }

    if (runIdsToProcess && runIdsToProcess.length > 0) {
      // Prepare retry plans for each run
      const retryPlans: Array<{ runId: string; retryOnlyIds: Set<number> }> =
        [];
      for (const rid of runIdsToProcess) {
        const runDir = path.join(root, "responses", sanitize(model.name), rid);
        try {
          const set = await computeRetrySetForRun(runDir);
          retryPlans.push({ runId: rid, retryOnlyIds: set });
          console.log(
            `Retry mode for ${model.name}: scope=${retryScopeGlobal}, ${set.size} question(s) from ${rid}`
          );
        } catch (e) {
          console.warn(
            `Warning: could not load previous run ${rid} for ${model.name}: ${e}`
          );
        }
      }

      for (const plan of retryPlans) {
        const isRetryMode = true;
        const thisRunId = plan.runId;
        const retryOnlyIds = plan.retryOnlyIds;
        const runOutDir = path.join(
          root,
          "responses",
          sanitize(model.name),
          thisRunId
        );
        tasks.push(async () => {
          const startedAt = nowISO();
          // do not create directories for retry; they should already exist
          const perRunPool = createPool(
            Math.max(1, config.questionConcurrency ?? 3)
          );
          const results: QuestionResult[] = [];
          let failedCount = 0;

          const itemsToRun = Array.from(retryOnlyIds).length
            ? dataset.eval_data.filter((it) => retryOnlyIds.has(it.question_id))
            : [];

          // Progress/logging setup
          const totalQ = itemsToRun.length;
          let completedQ = 0;
          let correctQ = 0;
          let wrongQ = 0;
          let nullPredQ = 0;
          let apiErrQ = 0;
          const providerName = (model as any).provider ?? "openrouter";
          const useStructuredForThis =
            providerName === "moonshot" ? true : !!config.useStructuredOutputs;

          console.log(`\n=== Retry ${model.name} ${thisRunId} ===`);
          console.log(`Writing into existing run at ${runOutDir}`);
          console.log(
            `Model: ${model.model} | Provider: ${providerName}${
              providerName === "moonshot" && (model as any).baseURL
                ? ` | BaseURL: ${(model as any).baseURL}`
                : ""
            }`
          );
          console.log(
            `Questions: ${totalQ} | Concurrency: ${Math.max(
              1,
              config.questionConcurrency ?? 3
            )}`
          );
          const retryScope = retryScopeGlobal;
          console.log(`Retry scope: ${retryScope}`);

          let startedCount = 0;
          let finishedCount = 0;
          let inFlight = 0;
          for (const it of itemsToRun) {
            console.log(`Enqueue q-${it.question_id}`);
          }

          if (itemsToRun.length === 0) {
            console.log(
              `No questions to run for ${model.name} (retry set empty).`
            );
            return;
          }

          await Promise.all(
            itemsToRun.map((item) =>
              perRunPool.run(async () => {
                startedCount += 1;
                inFlight += 1;
                console.log(
                  `Start   q-${item.question_id} | in-flight=${inFlight} started=${startedCount}/${totalQ}`
                );
                const provider = providerName;

                // Build effective system prompt (global + optional per-model append)
                const modelSystemAppend =
                  ((model as any)?.parameters?.system_prompt as
                    | string
                    | undefined) ??
                  ((model as any)?.parameters?.system_prompt_append as
                    | string
                    | undefined) ??
                  ((model as any)?.system_prompt as string | undefined) ??
                  ((model as any)?.system_prompt_append as string | undefined);
                const effectiveSystem = [
                  systemPrompt.trim(),
                  String(modelSystemAppend ?? "").trim(),
                ]
                  .filter(Boolean)
                  .join("\n\n");

                const baseMessages: ORMessage[] = [
                  { role: "system", content: effectiveSystem },
                  ...(useStructuredForThis
                    ? [
                        {
                          role: "system",
                          content:
                            "Output only a valid JSON object with fields: final_answer (one of A,B,C,D,E,F) and explanation (string). Do not include any extra text or markdown.",
                        } as ORMessage,
                      ]
                    : []),
                  { role: "user", content: item.prompt },
                ];
                const started = Date.now();
                let text = "";
                let usage;
                let reasoning_content: string | undefined;
                let errObj: { message: string; status?: number } | undefined;

                // Configurable per-question retry attempts and policy
                const maxAttempts = Math.max(
                  1,
                  (config as any).questionMaxAttempts ?? 3
                );
                const retryOnError = (config as any).retryOnError ?? true;
                const retryOnIncorrect =
                  (config as any).retryOnIncorrect ?? false;
                const backoffBaseMs = Math.max(
                  1,
                  (config as any).backoffBaseMs ?? 300
                );
                const backoffJitterMs = Math.max(
                  0,
                  (config as any).backoffJitterMs ?? 200
                );
                let predicted: MCQItem["answer"] | null = null;
                for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                  console.log(`Attempt ${attempt} q-${item.question_id}`);
                  const retryHint = useStructuredForThis
                    ? "\n\nReminder: respond strictly with the JSON object described."
                    : "\n\nOn the last line, output exactly: Final Answer: X (where X is A, B, C, D, E, or F).";
                  const messages: ORMessage[] =
                    attempt === 1
                      ? baseMessages
                      : [
                          baseMessages[0],
                          { role: "user", content: item.prompt + retryHint },
                        ];
                  try {
                    // Merge parameters with optional reasoning for OpenRouter only
                    const effectiveReasoning =
                      (model as any).reasoning ?? (config as any).reasoning;
                    const mergedParams: Record<string, unknown> = {
                      ...(model.parameters || {}),
                    };
                    // Strip custom prompt keys so providers don't receive unknown params
                    if ("system_prompt" in (mergedParams as any))
                      delete (mergedParams as any).system_prompt;
                    if ("system_prompt_append" in (mergedParams as any))
                      delete (mergedParams as any).system_prompt_append;
                    if (
                      provider === "openrouter" &&
                      effectiveReasoning?.effort
                    ) {
                      mergedParams.reasoning = {
                        effort: effectiveReasoning.effort,
                      };
                    }

                    if (provider === "moonshot") {
                      const dbgParams = { ...(mergedParams as any) };
                      if ("headers" in dbgParams)
                        delete (dbgParams as any).headers;
                      console.log(
                        `Calling Moonshot q-${item.question_id} model=${
                          model.model
                        } baseURL=${
                          (model as any).baseURL ?? "(default)"
                        } params=${JSON.stringify(dbgParams)}`
                      );
                      const res = await chatCompletionMoonshot({
                        apiKey: MOONSHOT_API_KEY!,
                        model: model.model,
                        baseURL: (model as any).baseURL,
                        messages,
                        parameters: mergedParams,
                        useStructured: true, // enforce JSON mode for Moonshot
                      });
                      text = res.text;
                      usage = res.usage;
                      reasoning_content = res.reasoning_content;
                      const len = typeof text === "string" ? text.length : 0;
                      console.log(
                        `Moonshot done q-${
                          item.question_id
                        } usage=${JSON.stringify(
                          usage || {}
                        )} content_len=${len}`
                      );
                    } else if (provider === "openrouter") {
                      const dbgParams = { ...(mergedParams as any) };
                      if ("headers" in dbgParams)
                        delete (dbgParams as any).headers;
                      console.log(
                        `Calling OpenRouter q-${item.question_id} model=${
                          model.model
                        } params=${JSON.stringify(dbgParams)}`
                      );
                      const res = await chatCompletion({
                        apiKey: OPENROUTER_API_KEY!,
                        model: model.model,
                        messages,
                        headers: {
                          ...(config.httpHeaders || {}),
                          ...((model as any).headers || {}),
                        },
                        parameters: mergedParams,
                        useStructured: useStructuredForThis,
                      });
                      text = res.text;
                      usage = res.usage;
                      const len = typeof text === "string" ? text.length : 0;
                      console.log(
                        `OpenRouter done q-${
                          item.question_id
                        } usage=${JSON.stringify(
                          usage || {}
                        )} content_len=${len}`
                      );
                    } else if (provider === "google") {
                      const dbgParams = { ...(mergedParams as any) };
                      if ("headers" in dbgParams)
                        delete (dbgParams as any).headers;
                      console.log(
                        `Calling Google q-${item.question_id} model=${
                          model.model
                        } params=${JSON.stringify(dbgParams)}`
                      );
                      const res = await chatCompletionGoogle({
                        apiKey: GEMINI_API_KEY!,
                        model: model.model,
                        baseURL: (model as any).baseURL,
                        messages,
                        parameters: mergedParams,
                        useStructured: useStructuredForThis,
                        headers: (model as any).headers,
                      });
                      text = res.text;
                      usage = res.usage;
                      const len = typeof text === "string" ? text.length : 0;
                      console.log(
                        `Google done q-${
                          item.question_id
                        } usage=${JSON.stringify(
                          usage || {}
                        )} content_len=${len}`
                      );
                    } else if (provider === "deepseek") {
                      const dbgParams = { ...(mergedParams as any) };
                      if ("headers" in dbgParams)
                        delete (dbgParams as any).headers;
                      console.log(
                        `Calling DeepSeek q-${item.question_id} model=${
                          model.model
                        } baseURL=${
                          (model as any).baseURL ?? "(default)"
                        } params=${JSON.stringify(dbgParams)}`
                      );
                      const res = await chatCompletionDeepseek({
                        apiKey: DEEPSEEK_API_KEY!,
                        model: model.model,
                        baseURL: (model as any).baseURL,
                        messages,
                        parameters: mergedParams,
                        useStructured: useStructuredForThis,
                        headers: {
                          ...(config.httpHeaders || {}),
                          ...((model as any).headers || {}),
                        },
                      });
                      text = res.text;
                      usage = res.usage;
                      const len = typeof text === "string" ? text.length : 0;
                      console.log(
                        `DeepSeek done q-${
                          item.question_id
                        } usage=${JSON.stringify(
                          usage || {}
                        )} content_len=${len}`
                      );
                    }
                  } catch (e: any) {
                    const status = e?.status as number | undefined;
                    const msg = e?.message ?? String(e);
                    const canRetry = retryOnError && attempt < maxAttempts;
                    console.log(
                      `q-${item.question_id} ! API error (${status ?? ""})${
                        canRetry ? " -> will retry" : ""
                      }`
                    );
                    if (canRetry) {
                      const delay =
                        backoffBaseMs * Math.pow(2, attempt - 1) +
                        Math.floor(Math.random() * backoffJitterMs);
                      console.log(
                        `Retry wait q-${item.question_id} ${delay}ms (API error)`
                      );
                      await new Promise((r) => setTimeout(r, delay));
                      continue;
                    } else {
                      text = `ERROR: ${msg}`;
                      errObj = { message: msg, status };
                      failedCount += 1;
                      apiErrQ += 1;
                      completedQ += 1;
                      break;
                    }
                  }
                  if (useStructuredForThis) {
                    // Attempt to parse strict JSON with { final_answer, explanation }
                    let parsedObj: any = null;
                    try {
                      parsedObj = JSON.parse(text);
                    } catch {}
                    const fa: string | undefined =
                      parsedObj?.final_answer ??
                      parsedObj?.finalAnswer ??
                      parsedObj?.final;
                    const letter =
                      typeof fa === "string"
                        ? fa.trim().toUpperCase()
                        : undefined;
                    predicted =
                      letter && /^[A-F]$/.test(letter)
                        ? (letter as MCQItem["answer"])
                        : null;
                    if (!predicted) {
                      // Fallback to text parsing if JSON incomplete
                      const fallback = parseFinalAnswer(text);
                      predicted = (fallback.final as MCQItem["answer"]) ?? null;
                    }
                  } else {
                    const parsed = parseFinalAnswer(text);
                    predicted = (parsed.final as MCQItem["answer"]) ?? null;
                  }
                  // If we have a prediction, optionally retry on incorrect
                  if (predicted) {
                    const wouldBeIncorrect = predicted !== item.answer;
                    if (
                      retryOnIncorrect &&
                      wouldBeIncorrect &&
                      attempt < maxAttempts
                    ) {
                      const delay =
                        backoffBaseMs * Math.pow(2, attempt - 1) +
                        Math.floor(Math.random() * backoffJitterMs);
                      console.log(
                        `Retry incorrect q-${item.question_id} (predicted=${predicted}) wait ${delay}ms`
                      );
                      // Clear to force another attempt
                      predicted = null;
                      await new Promise((r) => setTimeout(r, delay));
                      continue;
                    }
                    break;
                  }
                  // No final prediction -> retry if attempts remain
                  if (attempt < maxAttempts) {
                    const delay =
                      backoffBaseMs * Math.pow(2, attempt - 1) +
                      Math.floor(Math.random() * backoffJitterMs);
                    console.log(
                      `Retry wait q-${item.question_id} ${delay}ms before next attempt`
                    );
                    await new Promise((r) => setTimeout(r, delay));
                  }
                }

                const latency_ms = Date.now() - started;
                const is_correct = predicted ? predicted === item.answer : null;
                const rec: QuestionResult = {
                  question_id: item.question_id,
                  prompt: item.prompt,
                  correct_answer: item.answer,
                  model_answer_raw: text,
                  reasoning_content,
                  predicted_choice: predicted,
                  is_correct,
                  latency_ms,
                  usage,
                  model: model.model,
                  model_name: model.name,
                  parameters: model.parameters,
                  timestamp: nowISO(),
                  error: errObj,
                };
                results.push(rec);
                const outPath = path.join(
                  runOutDir,
                  `q-${item.question_id}.json`
                );
                await fs.writeFile(
                  outPath,
                  JSON.stringify(rec, null, 2),
                  "utf8"
                );

                // Update progress counters and log
                if (errObj) {
                  // already counted
                } else if (is_correct === true) {
                  correctQ += 1;
                  console.log(
                    `q-${item.question_id} ✓ correct (${latency_ms} ms)`
                  );
                } else if (is_correct === false) {
                  wrongQ += 1;
                  console.log(
                    `q-${item.question_id} × wrong (${latency_ms} ms)`
                  );
                } else {
                  nullPredQ += 1;
                  console.log(
                    `q-${item.question_id} ? no final answer (${latency_ms} ms)`
                  );
                }
                completedQ += 1;
                const pct = totalQ
                  ? ((completedQ / totalQ) * 100).toFixed(0)
                  : "100";
                console.log(
                  `Progress ${completedQ}/${totalQ} (${pct}%) | ✓ ${correctQ} · × ${wrongQ} · ? ${nullPredQ} · ! ${apiErrQ}`
                );
                finishedCount += 1;
                inFlight -= 1;
                console.log(
                  `Finish q-${item.question_id} | in-flight=${inFlight} finished=${finishedCount}/${totalQ}`
                );
              })
            )
          );

          // Summary recompute for retry mode
          const finishedAt = nowISO();
          let prevStartedAt: string | undefined;
          try {
            const prev = JSON.parse(
              await fs.readFile(
                path.join(runOutDir, `run_summary.json`),
                "utf8"
              )
            ) as RunSummary;
            prevStartedAt = prev?.startedAt;
          } catch {}

          const files = await fs.readdir(runOutDir).catch(() => [] as string[]);
          const qfiles = files.filter((f) => /^q-\d+\.json$/i.test(f));
          const allRecs: QuestionResult[] = [];
          for (const qf of qfiles) {
            try {
              const rec = JSON.parse(
                await fs.readFile(path.join(runOutDir, qf), "utf8")
              ) as QuestionResult;
              allRecs.push(rec);
            } catch {}
          }
          const correct_count = allRecs.filter(
            (r) => r.is_correct === true
          ).length;
          const latencies = allRecs
            .map((r) => r.latency_ms)
            .filter((n) => typeof n === "number");
          const avg_latency_ms =
            latencies.reduce((a, b) => a + b, 0) / (latencies.length || 1);
          const usage_sum = allRecs.reduce<
            Required<QuestionResult>["usage"] | undefined
          >((acc, r) => {
            if (!r.usage) return acc;
            return {
              prompt_tokens:
                (acc?.prompt_tokens ?? 0) + (r.usage?.prompt_tokens ?? 0),
              completion_tokens:
                (acc?.completion_tokens ?? 0) +
                (r.usage?.completion_tokens ?? 0),
              total_tokens:
                (acc?.total_tokens ?? 0) + (r.usage?.total_tokens ?? 0),
            };
          }, undefined);
          const failed_count =
            allRecs.filter((r) => !!r.error).length || undefined;
          const summary: RunSummary = {
            model: model.model,
            model_name: model.name,
            runId: thisRunId,
            startedAt: prevStartedAt || startedAt,
            finishedAt,
            question_count: dataset.eval_data.length,
            correct_count,
            failed_count,
            accuracy: dataset.eval_data.length
              ? correct_count / dataset.eval_data.length
              : 0,
            avg_latency_ms,
            usage_sum,
          };
          await fs.writeFile(
            path.join(runOutDir, `run_summary.json`),
            JSON.stringify(summary, null, 2),
            "utf8"
          );
          console.log(
            `Updated ${model.name} ${thisRunId}: ${(
              summary.accuracy * 100
            ).toFixed(1)}% | ${Math.round(summary.avg_latency_ms)} ms avg`
          );
        });
      }
      // Skip normal run generation when retrying existing runs
      continue;
    }

    // No retry mode targeting existing runs -> schedule fresh runs
    const runsForThisModel = config.runsPerModel;
    for (let r = 0; r < runsForThisModel; r++) {
      const isRetryMode = false;
      const thisRunId = runId(r);
      const runOutDir = path.join(
        root,
        "responses",
        sanitize(model.name),
        thisRunId
      );
      tasks.push(async () => {
        const startedAt = nowISO();
        await ensureDir(runOutDir);
        const perRunPool = createPool(
          Math.max(1, config.questionConcurrency ?? 3)
        );
        const results: QuestionResult[] = [];
        let failedCount = 0;

        const itemsToRun = dataset.eval_data;

        // Progress/logging setup
        const totalQ = itemsToRun.length;
        let completedQ = 0;
        let correctQ = 0;
        let wrongQ = 0;
        let nullPredQ = 0;
        let apiErrQ = 0;
        const providerName = (model as any).provider ?? "openrouter";
        const useStructuredForThis =
          providerName === "moonshot" ? true : !!config.useStructuredOutputs;

        console.log(`\n=== Run ${model.name} ${thisRunId} ===`);
        console.log(
          `Model: ${model.model} | Provider: ${providerName}${
            providerName === "moonshot" && (model as any).baseURL
              ? ` | BaseURL: ${(model as any).baseURL}`
              : ""
          }`
        );
        console.log(
          `Questions: ${totalQ} | Concurrency: ${Math.max(
            1,
            config.questionConcurrency ?? 3
          )}`
        );

        let startedCount = 0;
        let finishedCount = 0;
        let inFlight = 0;
        for (const it of itemsToRun) {
          console.log(`Enqueue q-${it.question_id}`);
        }

        await Promise.all(
          itemsToRun.map((item) =>
            perRunPool.run(async () => {
              startedCount += 1;
              inFlight += 1;
              console.log(
                `Start   q-${item.question_id} | in-flight=${inFlight} started=${startedCount}/${totalQ}`
              );
              const provider = providerName;

              // Build effective system prompt (global + optional per-model append)
              const modelSystemAppend =
                ((model as any)?.parameters?.system_prompt as
                  | string
                  | undefined) ??
                ((model as any)?.parameters?.system_prompt_append as
                  | string
                  | undefined) ??
                ((model as any)?.system_prompt as string | undefined) ??
                ((model as any)?.system_prompt_append as string | undefined);
              const effectiveSystem = [
                systemPrompt.trim(),
                String(modelSystemAppend ?? "").trim(),
              ]
                .filter(Boolean)
                .join("\n\n");

              const baseMessages: ORMessage[] = [
                { role: "system", content: effectiveSystem },
                ...(useStructuredForThis
                  ? [
                      {
                        role: "system",
                        content:
                          "Output only a valid JSON object with fields: final_answer (one of A,B,C,D,E,F) and explanation (string). Do not include any extra text or markdown.",
                      } as ORMessage,
                    ]
                  : []),
                { role: "user", content: item.prompt },
              ];
              const started = Date.now();
              let text = "";
              let usage;
              let reasoning_content: string | undefined;
              let errObj: { message: string; status?: number } | undefined;

              // Configurable per-question retry attempts and policy
              const maxAttempts = Math.max(
                1,
                (config as any).questionMaxAttempts ?? 3
              );
              const retryOnError = (config as any).retryOnError ?? true;
              const retryOnIncorrect =
                (config as any).retryOnIncorrect ?? false;
              const backoffBaseMs = Math.max(
                1,
                (config as any).backoffBaseMs ?? 300
              );
              const backoffJitterMs = Math.max(
                0,
                (config as any).backoffJitterMs ?? 200
              );
              let predicted: MCQItem["answer"] | null = null;
              for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                console.log(`Attempt ${attempt} q-${item.question_id}`);
                const retryHint = useStructuredForThis
                  ? "\n\nReminder: respond strictly with the JSON object described."
                  : "\n\nOn the last line, output exactly: Final Answer: X (where X is A, B, C, D, E, or F).";
                const messages: ORMessage[] =
                  attempt === 1
                    ? baseMessages
                    : [
                        baseMessages[0],
                        { role: "user", content: item.prompt + retryHint },
                      ];
                try {
                  // Merge parameters with optional reasoning for OpenRouter only
                  const effectiveReasoning =
                    (model as any).reasoning ?? (config as any).reasoning;
                  const mergedParams: Record<string, unknown> = {
                    ...(model.parameters || {}),
                  };
                  // Strip custom prompt keys so providers don't receive unknown params
                  if ("system_prompt" in (mergedParams as any))
                    delete (mergedParams as any).system_prompt;
                  if ("system_prompt_append" in (mergedParams as any))
                    delete (mergedParams as any).system_prompt_append;
                  if (provider === "openrouter" && effectiveReasoning?.effort) {
                    mergedParams.reasoning = {
                      effort: effectiveReasoning.effort,
                    };
                  }

                  if (provider === "moonshot") {
                    const dbgParams = { ...(mergedParams as any) };
                    if ("headers" in dbgParams)
                      delete (dbgParams as any).headers;
                    console.log(
                      `Calling Moonshot q-${item.question_id} model=${
                        model.model
                      } baseURL=${
                        (model as any).baseURL ?? "(default)"
                      } params=${JSON.stringify(dbgParams)}`
                    );
                    const res = await chatCompletionMoonshot({
                      apiKey: MOONSHOT_API_KEY!,
                      model: model.model,
                      baseURL: (model as any).baseURL,
                      messages,
                      parameters: mergedParams,
                      useStructured: true, // enforce JSON mode for Moonshot
                    });
                    text = res.text;
                    usage = res.usage;
                    reasoning_content = res.reasoning_content;
                    const len = typeof text === "string" ? text.length : 0;
                    console.log(
                      `Moonshot done q-${
                        item.question_id
                      } usage=${JSON.stringify(usage || {})} content_len=${len}`
                    );
                  } else if (provider === "openrouter") {
                    const dbgParams = { ...(mergedParams as any) };
                    if ("headers" in dbgParams)
                      delete (dbgParams as any).headers;
                    console.log(
                      `Calling OpenRouter q-${item.question_id} model=${
                        model.model
                      } params=${JSON.stringify(dbgParams)}`
                    );
                    const res = await chatCompletion({
                      apiKey: OPENROUTER_API_KEY!,
                      model: model.model,
                      messages,
                      headers: {
                        ...(config.httpHeaders || {}),
                        ...((model as any).headers || {}),
                      },
                      parameters: mergedParams,
                      useStructured: useStructuredForThis,
                    });
                    text = res.text;
                    usage = res.usage;
                    const len = typeof text === "string" ? text.length : 0;
                    console.log(
                      `OpenRouter done q-${
                        item.question_id
                      } usage=${JSON.stringify(usage || {})} content_len=${len}`
                    );
                  } else if (provider === "google") {
                    const dbgParams = { ...(mergedParams as any) };
                    if ("headers" in dbgParams)
                      delete (dbgParams as any).headers;
                    console.log(
                      `Calling Google q-${item.question_id} model=${
                        model.model
                      } params=${JSON.stringify(dbgParams)}`
                    );
                    const res = await chatCompletionGoogle({
                      apiKey: GEMINI_API_KEY!,
                      model: model.model,
                      baseURL: (model as any).baseURL,
                      messages,
                      parameters: mergedParams,
                      useStructured: useStructuredForThis,
                      headers: (model as any).headers,
                    });
                    text = res.text;
                    usage = res.usage;
                    const len = typeof text === "string" ? text.length : 0;
                    console.log(
                      `Google done q-${item.question_id} usage=${JSON.stringify(
                        usage || {}
                      )} content_len=${len}`
                    );
                  } else if (provider === "deepseek") {
                    const dbgParams = { ...(mergedParams as any) };
                    if ("headers" in dbgParams)
                      delete (dbgParams as any).headers;
                    console.log(
                      `Calling DeepSeek q-${item.question_id} model=${
                        model.model
                      } baseURL=${
                        (model as any).baseURL ?? "(default)"
                      } params=${JSON.stringify(dbgParams)}`
                    );
                    const res = await chatCompletionDeepseek({
                      apiKey: DEEPSEEK_API_KEY!,
                      model: model.model,
                      baseURL: (model as any).baseURL,
                      messages,
                      parameters: mergedParams,
                      useStructured: useStructuredForThis,
                      headers: {
                        ...(config.httpHeaders || {}),
                        ...((model as any).headers || {}),
                      },
                    });
                    text = res.text;
                    usage = res.usage;
                    const len = typeof text === "string" ? text.length : 0;
                    console.log(
                      `DeepSeek done q-${
                        item.question_id
                      } usage=${JSON.stringify(usage || {})} content_len=${len}`
                    );
                  }
                } catch (e: any) {
                  const status = e?.status as number | undefined;
                  const msg = e?.message ?? String(e);
                  const canRetry = retryOnError && attempt < maxAttempts;
                  console.log(
                    `q-${item.question_id} ! API error (${status ?? ""})${
                      canRetry ? " -> will retry" : ""
                    }`
                  );
                  if (canRetry) {
                    const delay =
                      backoffBaseMs * Math.pow(2, attempt - 1) +
                      Math.floor(Math.random() * backoffJitterMs);
                    console.log(
                      `Retry wait q-${item.question_id} ${delay}ms (API error)`
                    );
                    await new Promise((r) => setTimeout(r, delay));
                    continue;
                  } else {
                    text = `ERROR: ${msg}`;
                    errObj = { message: msg, status };
                    failedCount += 1;
                    apiErrQ += 1;
                    completedQ += 1;
                    break;
                  }
                }
                if (useStructuredForThis) {
                  // Attempt to parse strict JSON with { final_answer, explanation }
                  let parsedObj: any = null;
                  try {
                    parsedObj = JSON.parse(text);
                  } catch {}
                  const fa: string | undefined =
                    parsedObj?.final_answer ??
                    parsedObj?.finalAnswer ??
                    parsedObj?.final;
                  const letter =
                    typeof fa === "string"
                      ? fa.trim().toUpperCase()
                      : undefined;
                  predicted =
                    letter && /^[A-F]$/.test(letter)
                      ? (letter as MCQItem["answer"])
                      : null;
                  if (!predicted) {
                    // Fallback to text parsing if JSON incomplete
                    const fallback = parseFinalAnswer(text);
                    predicted = (fallback.final as MCQItem["answer"]) ?? null;
                  }
                } else {
                  const parsed = parseFinalAnswer(text);
                  predicted = (parsed.final as MCQItem["answer"]) ?? null;
                }
                // If we have a prediction, optionally retry on incorrect
                if (predicted) {
                  const wouldBeIncorrect = predicted !== item.answer;
                  if (
                    retryOnIncorrect &&
                    wouldBeIncorrect &&
                    attempt < maxAttempts
                  ) {
                    const delay =
                      backoffBaseMs * Math.pow(2, attempt - 1) +
                      Math.floor(Math.random() * backoffJitterMs);
                    console.log(
                      `Retry incorrect q-${item.question_id} (predicted=${predicted}) wait ${delay}ms`
                    );
                    // Clear to force another attempt
                    predicted = null;
                    await new Promise((r) => setTimeout(r, delay));
                    continue;
                  }
                  break;
                }
                // No final prediction -> retry if attempts remain
                if (attempt < maxAttempts) {
                  const delay =
                    backoffBaseMs * Math.pow(2, attempt - 1) +
                    Math.floor(Math.random() * backoffJitterMs);
                  console.log(
                    `Retry wait q-${item.question_id} ${delay}ms before next attempt`
                  );
                  await new Promise((r) => setTimeout(r, delay));
                }
              }

              const latency_ms = Date.now() - started;
              const is_correct = predicted ? predicted === item.answer : null;
              const rec: QuestionResult = {
                question_id: item.question_id,
                prompt: item.prompt,
                correct_answer: item.answer,
                model_answer_raw: text,
                reasoning_content,
                predicted_choice: predicted,
                is_correct,
                latency_ms,
                usage,
                model: model.model,
                model_name: model.name,
                parameters: model.parameters,
                timestamp: nowISO(),
                error: errObj,
              };
              results.push(rec);
              const outPath = path.join(
                runOutDir,
                `q-${item.question_id}.json`
              );
              await fs.writeFile(outPath, JSON.stringify(rec, null, 2), "utf8");

              // Update progress counters and log
              if (errObj) {
                // already counted
              } else if (is_correct === true) {
                correctQ += 1;
                console.log(
                  `q-${item.question_id} ✓ correct (${latency_ms} ms)`
                );
              } else if (is_correct === false) {
                wrongQ += 1;
                console.log(`q-${item.question_id} × wrong (${latency_ms} ms)`);
              } else {
                nullPredQ += 1;
                console.log(
                  `q-${item.question_id} ? no final answer (${latency_ms} ms)`
                );
              }
              completedQ += 1;
              const pct = totalQ
                ? ((completedQ / totalQ) * 100).toFixed(0)
                : "100";
              console.log(
                `Progress ${completedQ}/${totalQ} (${pct}%) | ✓ ${correctQ} · × ${wrongQ} · ? ${nullPredQ} · ! ${apiErrQ}`
              );
              finishedCount += 1;
              inFlight -= 1;
              console.log(
                `Finish q-${item.question_id} | in-flight=${inFlight} finished=${finishedCount}/${totalQ}`
              );
            })
          )
        );

        // Summary
        const finishedAt = nowISO();

        if (isRetryMode) {
          // Recompute summary from ALL q-*.json in the existing run directory
          let prevStartedAt: string | undefined;
          try {
            const prev = JSON.parse(
              await fs.readFile(
                path.join(runOutDir, `run_summary.json`),
                "utf8"
              )
            ) as RunSummary;
            prevStartedAt = prev?.startedAt;
          } catch {}

          const files = await fs.readdir(runOutDir).catch(() => [] as string[]);
          const qfiles = files.filter((f) => /^q-\d+\.json$/i.test(f));
          const allRecs: QuestionResult[] = [];
          for (const qf of qfiles) {
            try {
              const rec = JSON.parse(
                await fs.readFile(path.join(runOutDir, qf), "utf8")
              ) as QuestionResult;
              allRecs.push(rec);
            } catch {}
          }
          const correct_count = allRecs.filter(
            (r) => r.is_correct === true
          ).length;
          const latencies = allRecs
            .map((r) => r.latency_ms)
            .filter((n) => typeof n === "number");
          const avg_latency_ms =
            latencies.reduce((a, b) => a + b, 0) / (latencies.length || 1);
          const usage_sum = allRecs.reduce<
            Required<QuestionResult>["usage"] | undefined
          >((acc, r) => {
            if (!r.usage) return acc;
            return {
              prompt_tokens:
                (acc?.prompt_tokens ?? 0) + (r.usage?.prompt_tokens ?? 0),
              completion_tokens:
                (acc?.completion_tokens ?? 0) +
                (r.usage?.completion_tokens ?? 0),
              total_tokens:
                (acc?.total_tokens ?? 0) + (r.usage?.total_tokens ?? 0),
            };
          }, undefined);
          const failed_count =
            allRecs.filter((r) => !!r.error).length || undefined;
          const summary: RunSummary = {
            model: model.model,
            model_name: model.name,
            runId: thisRunId,
            startedAt: prevStartedAt || startedAt,
            finishedAt,
            question_count: dataset.eval_data.length,
            correct_count,
            failed_count,
            accuracy: dataset.eval_data.length
              ? correct_count / dataset.eval_data.length
              : 0,
            avg_latency_ms,
            usage_sum,
          };
          await fs.writeFile(
            path.join(runOutDir, `run_summary.json`),
            JSON.stringify(summary, null, 2),
            "utf8"
          );
          console.log(
            `Updated ${model.name} ${thisRunId}: ${(
              summary.accuracy * 100
            ).toFixed(1)}% | ${Math.round(summary.avg_latency_ms)} ms avg`
          );
        } else {
          // Normal path summary (based on this run's results array)
          const correct_count = results.filter(
            (r) => r.is_correct === true
          ).length;
          const latencies = results.map((r) => r.latency_ms);
          const avg_latency_ms =
            latencies.reduce((a, b) => a + b, 0) / (latencies.length || 1);
          const usage_sum = results.reduce<
            Required<QuestionResult>["usage"] | undefined
          >((acc, r) => {
            if (!r.usage) return acc;
            return {
              prompt_tokens:
                (acc?.prompt_tokens ?? 0) + (r.usage?.prompt_tokens ?? 0),
              completion_tokens:
                (acc?.completion_tokens ?? 0) +
                (r.usage?.completion_tokens ?? 0),
              total_tokens:
                (acc?.total_tokens ?? 0) + (r.usage?.total_tokens ?? 0),
            };
          }, undefined);
          const summary: RunSummary = {
            model: model.model,
            model_name: model.name,
            runId: thisRunId,
            startedAt,
            finishedAt,
            question_count: dataset.eval_data.length,
            correct_count,
            failed_count: failedCount || undefined,
            accuracy: dataset.eval_data.length
              ? correct_count / dataset.eval_data.length
              : 0,
            avg_latency_ms,
            usage_sum,
          };
          await fs.writeFile(
            path.join(runOutDir, `run_summary.json`),
            JSON.stringify(summary, null, 2),
            "utf8"
          );
          console.log(
            `Completed ${model.name} ${thisRunId}: ${(
              summary.accuracy * 100
            ).toFixed(1)}% | ${Math.round(summary.avg_latency_ms)} ms avg`
          );
        }
      });
    }
  }

  // Execute all runs in global pool concurrently (across models and runs)
  await Promise.all(tasks.map((t) => globalPool.run(t)));
}

function sanitize(name: string) {
  return name.replace(/[^a-z0-9-_]/gi, "_");
}

// If executed directly via `bun run src/runner.ts`, run the bench.
const isDirect = (() => {
  try {
    return import.meta.url === pathToFileURL(process.argv[1]!).href;
  } catch {
    return false;
  }
})();

if (isDirect) {
  runBench().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
