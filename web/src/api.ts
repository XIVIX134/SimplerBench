export type LeaderboardEntry = {
  model: string;
  model_name: string;
  accuracy: number;
  accuracy_all?: number;
  avg_latency_ms: number;
  total_runs: number;
  folder?: string;
};

export async function getLeaderboard(): Promise<LeaderboardEntry[]> {
  const res = await fetch('/api/leaderboard');
  if (!res.ok) return [];
  return res.json();
}

export async function getModels(): Promise<string[]> {
  const res = await fetch('/api/models');
  if (!res.ok) return [];
  const j = await res.json();
  return j.models ?? [];
}

export async function getRuns(model: string): Promise<string[]> {
  const url = new URL('/api/runs', window.location.origin);
  url.searchParams.set('model', model);
  const res = await fetch(url.toString());
  if (!res.ok) return [];
  const j = await res.json();
  return j.runs ?? [];
}

export async function getRunSummary(model: string, run: string): Promise<any | null> {
  const url = new URL('/api/run', window.location.origin);
  url.searchParams.set('model', model);
  url.searchParams.set('run', run);
  const res = await fetch(url.toString());
  if (!res.ok) return null;
  return res.json();
}

export async function getResponse(model: string, run: string, questionId: number): Promise<any | null> {
  const url = new URL('/api/response', window.location.origin);
  url.searchParams.set('model', model);
  url.searchParams.set('run', run);
  url.searchParams.set('question', String(questionId));
  const res = await fetch(url.toString());
  if (!res.ok) return null;
  return res.json();
}

export type QuestionStat = {
  question_id: number;
  total: number;
  correct: number;
  accuracy: number; // 0..1
  counts: Record<string, number>; // A..F or "null"
};

export async function getQuestionStats(model: string): Promise<QuestionStat[]> {
  const url = new URL('/api/question-stats', window.location.origin);
  url.searchParams.set('model', model);
  const res = await fetch(url.toString());
  if (!res.ok) return [];
  return res.json();
}

export type QuestionExamples = {
  question_id: number;
  examples: Record<string, Array<{
    run: string;
    is_correct: boolean;
    correct_answer: string | null;
    predicted_choice: string | null;
    latency_ms: number | null;
    excerpt: string;
  }>>;
};

export async function getQuestionExamples(model: string, questionId: number, per = 2): Promise<QuestionExamples | null> {
  const url = new URL('/api/question-examples', window.location.origin);
  url.searchParams.set('model', model);
  url.searchParams.set('question', String(questionId));
  url.searchParams.set('per', String(per));
  const res = await fetch(url.toString());
  if (!res.ok) return null;
  return res.json();
}

export type ModelMetrics = {
  model: string;
  model_name: string;
  parameters?: Record<string, unknown>;
  runs: any[];
  overall: {
    accuracy: number;
    avg_latency_ms: number;
    total_runs: number;
  };
};

export async function getModelMetrics(model: string): Promise<ModelMetrics | null> {
  const url = new URL('/api/model-metrics', window.location.origin);
  url.searchParams.set('model', model);
  const res = await fetch(url.toString());
  if (!res.ok) return null;
  return res.json();
}