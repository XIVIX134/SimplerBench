import { ORMessage, ORUsage } from "../types";

export type ChatResult = {
  text: string;
  usage?: ORUsage;
  reasoning_content?: string;
  parsed_json?: any;
};

type DeepseekChatOptions = {
  apiKey: string;
  model: string;
  baseURL?: string; // default https://api.deepseek.com
  messages: ORMessage[];
  parameters?: Record<string, unknown>;
  useStructured?: boolean; // when true, enforce JSON via response_format
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

export async function chatCompletionDeepseek(
  opts: DeepseekChatOptions
): Promise<ChatResult> {
  const {
    apiKey,
    model,
    baseURL,
    messages,
    parameters,
    useStructured,
    headers,
    signal,
  } = opts;

  const apiBase = (baseURL || "https://api.deepseek.com").replace(/\/$/, "");
  const url = `${apiBase}/chat/completions`;

  // Map ORMessage[] -> OpenAI-compatible messages
  const input = messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  // Build parameters, optionally enforce JSON output
  const params: Record<string, unknown> = { ...(parameters || {}) };
  if (useStructured) {
    (params as any).response_format = { type: "json_object" };
  }

  const payload: any = {
    model,
    messages: input,
    ...params,
  };

  const reqHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
    ...(headers || {}),
  };

  // Basic retry with exponential backoff for transient failures (429/5xx)
  const maxAttempts = 3;
  let lastErr: any = null;
  let json: any = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Create a timeout signal if none provided (default 5 minutes for reasoning models)
    const timeoutMs = 300000; // 5 minutes
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const effectiveSignal = signal || controller.signal;

      const res = await fetch(url, {
        method: "POST",
        headers: reqHeaders,
        body: JSON.stringify(payload),
        signal: effectiveSignal,
      });

      if (!res.ok) {
        let detail = "";
        try {
          const errJson = await res.json();
          detail =
            errJson?.error?.message ||
            errJson?.message ||
            JSON.stringify(errJson);
        } catch {
          detail = await res.text().catch(() => "");
        }
        const e: any = new Error(`DeepSeek error ${res.status}: ${detail}`);
        e.status = res.status;
        throw e;
      }
      json = await res.json();
      lastErr = null;
      break;
    } catch (e: any) {
      lastErr = e;
      // Check if it's an abort/timeout error
      if (e.name === "AbortError") {
        lastErr = new Error("DeepSeek API request timed out after 5 minutes");
        (lastErr as any).status = 0;
      }
      const status = e?.status ?? 0;
      const retryable = status === 429 || status >= 500 || status === 0;
      if (!retryable || attempt === maxAttempts) break;
      const delay =
        500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
      await new Promise((r) => setTimeout(r, delay));
    } finally {
      clearTimeout(timeoutId);
    }
  }
  if (!json) throw lastErr || new Error("Unknown error calling DeepSeek API");

  // OpenAI-compatible response
  // text content
  const choice = Array.isArray(json?.choices) ? json.choices[0] : undefined;
  const message = choice?.message || {};
  const text: string =
    typeof message?.content === "string" ? message.content : "";

  // optional reasoning content (for deepseek-reasoner)
  const reasoning_content: string | undefined =
    typeof message?.reasoning_content === "string"
      ? message.reasoning_content
      : undefined;

  // usage mapping is already OpenAI-shaped
  const usage: ORUsage | undefined = json?.usage;

  let parsed_json: any;
  if (useStructured && typeof text === "string") {
    try {
      parsed_json = JSON.parse(text);
    } catch {}
  }

  return { text, usage, reasoning_content, parsed_json };
}
