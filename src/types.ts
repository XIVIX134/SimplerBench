export type MCQItem = {
  question_id: number;
  prompt: string;
  answer: "A" | "B" | "C" | "D" | "E" | "F";
};

export type Dataset = {
  eval_data: MCQItem[];
};

export type ModelSpec = {
  name: string; // Friendly name
  model: string; // Model identifier (OpenRouter: provider/model, Moonshot: kimi-*)
  provider?: "openrouter" | "moonshot" | "google" | "deepseek"; // default: openrouter
  baseURL?: string; // optional per-model base URL override
  headers?: Record<string, string>; // optional per-model headers override
  parameters?: Record<string, unknown>;
  reasoning?: {
    effort?: "minimal" | "low" | "medium" | "high";
  };
  enabled?: boolean; // default: true (if omitted, model runs)
};

export type Config = {
  runsPerModel: number;
  concurrency: number; // global task concurrency
  questionConcurrency?: number; // per-run concurrency of questions
  useStructuredOutputs?: boolean;
  httpHeaders?: Record<string, string>;
  reasoning?: {
    effort?: "minimal" | "low" | "medium" | "high";
  };
  // Optional retry scope when retry mode is enabled
  // - "all": retry missing, errors, and incorrect/null predictions (default)
  // - "errors": retry only records with an error field
  // - "incorrect": retry incorrect or null-prediction records (no transport error)
  // - "missing": retry only missing outputs
  // - "failed": retry only errors OR incorrect/null (not missing)
  retryScope?: "all" | "errors" | "incorrect" | "missing" | "failed";
  // When retrying, process all existing runs for each model (default false)
  retryAllRuns?: boolean;
  // Retry a specific run ID (alternative to env var RETRY_FAILED_FROM_RUN)
  retryFromRunId?: string;
  // Retry specific question IDs only (alternative to env var RETRY_QUESTIONS)
  retryQuestions?: number[];
  // Per-question retry controls (within a single run)
  // Defaults: attempt up to 3 times, retry on API errors and null predictions, do not retry on incorrect by default
  questionMaxAttempts?: number;
  retryOnError?: boolean;
  retryOnIncorrect?: boolean;
  backoffBaseMs?: number; // base backoff for per-question retries (default 300ms)
  backoffJitterMs?: number; // random jitter added (default 200ms)
  models: ModelSpec[];
};

export type ORMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type ORUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

export type QuestionResult = {
  question_id: number;
  prompt: string;
  correct_answer: MCQItem["answer"];
  model_answer_raw: string;
  reasoning_content?: string; // optional reasoning trace from kimi-k2-thinking
  predicted_choice: MCQItem["answer"] | null;
  is_correct: boolean | null;
  latency_ms: number;
  usage?: ORUsage;
  model: string; // identifier
  model_name: string; // friendly name
  parameters?: Record<string, unknown>;
  timestamp: string;
  error?: {
    message: string;
    status?: number;
  };
};

export type RunSummary = {
  model: string;
  model_name: string;
  runId: string;
  startedAt: string;
  finishedAt: string;
  question_count: number;
  correct_count: number;
  failed_count?: number;
  accuracy: number; // 0..1
  avg_latency_ms: number;
  usage_sum?: ORUsage;
  parameters?: Record<string, unknown>; // model parameters from config
};

export type ModelMetrics = {
  model: string;
  model_name: string;
  parameters?: Record<string, unknown>; // model parameters from config
  runs: RunSummary[];
  overall: {
    accuracy: number;
    avg_latency_ms: number;
    total_runs: number;
  };
};

export type LeaderboardEntry = {
  model: string;
  model_name: string;
  accuracy: number;
  accuracy_all?: number;
  avg_latency_ms: number;
  total_runs: number;
  folder?: string; // folder name under responses/ and results/
  parameters?: Record<string, unknown>; // model parameters from config
};
