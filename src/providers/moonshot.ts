import { ORMessage, ORUsage } from "../types";

export type ChatResult = {
  text: string;
  usage?: ORUsage;
  reasoning_content?: string;
  parsed_json?: any;
};

type MoonshotChatOptions = {
  apiKey: string;
  model: string;
  baseURL?: string; // default https://api.moonshot.cn/v1
  messages: ORMessage[];
  parameters?: Record<string, unknown>;
  useStructured?: boolean; // when true, request JSON mode
  signal?: AbortSignal;
};

export async function chatCompletionMoonshot(opts: MoonshotChatOptions): Promise<ChatResult> {
  const { apiKey, model, baseURL, messages, parameters, useStructured, signal } = opts;
  const url = `${(baseURL || "https://api.moonshot.ai/v1").replace(/\/$/, "")}/chat/completions`;

  // Map ORMessage -> OpenAI Chat API messages
  const chatMessages = messages.map((m) => ({ role: m.role, content: m.content }));

  // Filter parameters to OpenAI-compatible fields
  const params: Record<string, unknown> = { ...(parameters || {}) };
  // Remove Responses-only fields like `reasoning`
  if (Object.prototype.hasOwnProperty.call(params, "reasoning")) delete (params as any).reasoning;

  const payload: any = {
    model,
    messages: chatMessages,
    ...params,
  };
  if (useStructured) {
    payload.response_format = { type: "json_object" };
  }

  // Basic retry for 429/5xx
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };

  const maxAttempts = 3;
  let lastErr: any = null;
  let json: any = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload), signal });
      if (!res.ok) {
        let detail = "";
        try {
          const errJson = await res.json();
          detail = errJson?.error?.message || JSON.stringify(errJson);
        } catch {
          detail = await res.text().catch(() => "");
        }
        const e: any = new Error(`Moonshot error ${res.status}: ${detail}`);
        e.status = res.status;
        throw e;
      }
      json = await res.json();
      lastErr = null;
      break;
    } catch (e: any) {
      lastErr = e;
      const status = e?.status ?? 0;
      const retryable = status === 429 || status >= 500 || status === 0;
      if (!retryable || attempt === maxAttempts) break;
      const delay = 500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  if (!json) throw lastErr || new Error("Unknown error calling Moonshot API");

  const message = json?.choices?.[0]?.message || {};
  const text = typeof message?.content === "string" ? message.content : "";
  // Reasoning content may appear alongside content
  const reasoning_content = typeof message?.reasoning_content === "string" ? message.reasoning_content : undefined;

  const u = json?.usage || {};
  const usage: ORUsage | undefined = (u && (u.prompt_tokens != null || u.completion_tokens != null || u.total_tokens != null))
    ? { prompt_tokens: u.prompt_tokens, completion_tokens: u.completion_tokens, total_tokens: u.total_tokens }
    : undefined;

  let parsed_json: any;
  if (useStructured && typeof text === "string") {
    try { parsed_json = JSON.parse(text); } catch {}
  }

  return { text, usage, reasoning_content, parsed_json };
}


