import { ORMessage, ORUsage } from "../types";

const RESPONSES_URL = "https://openrouter.ai/api/v1/responses";

type ChatOptions = {
  apiKey: string;
  model: string;
  messages: ORMessage[];
  parameters?: Record<string, unknown>;
  headers?: Record<string, string>;
  useStructured?: boolean;
  signal?: AbortSignal;
};

export type ChatResult = {
  text: string;
  usage?: ORUsage;
  reasoning_content?: string;
  parsed_json?: any;
};

async function postJSON(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal?: AbortSignal
) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    const err = new Error(`OpenRouter error ${res.status}: ${txt}`);
    (err as any).status = res.status;
    throw err;
  }
  return res.json();
}

export async function chatCompletion(opts: ChatOptions): Promise<ChatResult> {
  const {
    apiKey,
    model,
    messages,
    parameters,
    headers,
    useStructured,
    signal,
  } = opts;

  const authHeaders: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    ...(headers || {}),
  };

  // Map ORMessage[] to Responses API input messages
  const input = messages.map((m) => ({
    type: "message",
    role: m.role,
    content: [
      {
        type: "input_text",
        text: m.content,
      },
    ],
  }));

  // Map parameters, including max_tokens -> max_output_tokens if present
  const params: Record<string, unknown> = { ...(parameters || {}) };
  if (Object.prototype.hasOwnProperty.call(params, "max_tokens")) {
    (params as any).max_output_tokens = (params as any).max_tokens;
    delete (params as any).max_tokens;
  }

  const payload: any = {
    model,
    input,
    ...params,
  };

  // Basic retry with exponential backoff for transient failures (429/5xx)
  const maxAttempts = 3;
  let lastErr: any = null;
  let json: any = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      json = await postJSON(RESPONSES_URL, payload, authHeaders, signal);
      lastErr = null;
      break;
    } catch (e: any) {
      lastErr = e;
      const status = e?.status ?? 0;
      const retryable = status === 429 || status >= 500 || status === 0;
      if (!retryable || attempt === maxAttempts) break;
      const delay =
        500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  if (!json) throw lastErr || new Error("Unknown error calling Responses API");

  // Extract output text from Responses API (support both output_text and text types)
  let text = "";
  const output = Array.isArray(json?.output) ? json.output : [];
  for (const item of output) {
    if (item?.type === "message" && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (
          (part?.type === "output_text" || part?.type === "text") &&
          typeof part.text === "string"
        ) {
          text += (text ? "\n" : "") + part.text;
        }
      }
    } else if (item?.type === "output_text" && typeof item.text === "string") {
      text += (text ? "\n" : "") + item.text;
    } else if (item?.type === "text" && typeof item.text === "string") {
      text += (text ? "\n" : "") + item.text;
    }
  }

  // Normalize usage to existing ORUsage shape
  const u = json?.usage || {};
  const usage: ORUsage | undefined =
    u &&
    (u.input_tokens != null ||
      u.output_tokens != null ||
      u.total_tokens != null)
      ? {
          prompt_tokens: u.input_tokens,
          completion_tokens: u.output_tokens,
          total_tokens: u.total_tokens,
        }
      : json?.usage; // fallback if server still returns old fields

  return { text, usage };
}

export function parseFinalAnswer(text: string): { final: string | null } {
  // 1) Explicit "Final Answer: X"
  let m = text.match(/Final\s*Answer\s*[:\-]\s*([A-F])(?![a-z])/i);
  if (m) return { final: m[1].toUpperCase() };

  // Preprocess: strip bold/italics and code fences for simpler matching
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " ") // remove fenced code blocks
    .replace(/\*\*(.*?)\*\*/g, "$1") // bold
    .replace(/\*(.*?)\*/g, "$1") // italics
    .replace(/__(.*?)__/g, "$1"); // underline

  const lines = cleaned.split(/\r?\n/).map((l) => l.trim());

  // 2) Look for strong signal lines like "B.", "(B)", "B)" at line start
  for (const line of lines) {
    const mm = line.match(
      /^\s*[>\-\*\u2022\u25CF\u25E6\u2023\u2043\s]*\(?([A-F])\)?[)\.:\-]\s+/
    );
    if (mm) return { final: mm[1].toUpperCase() };
  }

  // 3) Heuristic: after phrases like "answer is" or "most appropriate answer is"
  const windows: RegExp[] = [
    /(?:answer\s+is|most\s+(?:appropriate|likely)\s+answer\s+is)\s*[:\-\s]*([A-F])(?![a-z])/i,
    /^(?:answer|final)\s*[:\-]\s*([A-F])(?![a-z])/im,
    /\boption\s*([A-F])\b/i,
  ];
  for (const re of windows) {
    m = cleaned.match(re);
    if (m) return { final: m[1].toUpperCase() };
  }

  // 4) Fallback: any standalone capital letter A-F on a line
  for (let i = lines.length - 1; i >= 0; i--) {
    const mm = lines[i].match(/^([A-F])$/);
    if (mm) return { final: mm[1].toUpperCase() };
  }

  return { final: null };
}
