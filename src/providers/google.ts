import { ORMessage, ORUsage } from "../types";

export type ChatResult = {
  text: string;
  usage?: ORUsage;
  reasoning_content?: string;
  parsed_json?: any;
};

type GoogleChatOptions = {
  apiKey: string;
  model: string;
  baseURL?: string; // default https://generativelanguage.googleapis.com/v1beta
  messages: ORMessage[];
  parameters?: Record<string, unknown>; // passed to generationConfig by default
  systemInstruction?: string; // optional system prompt
  useStructured?: boolean; // when true, request JSON/text via responseMimeType
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

export async function chatCompletionGoogle(
  opts: GoogleChatOptions
): Promise<ChatResult> {
  const {
    apiKey,
    model,
    baseURL,
    messages,
    parameters,
    systemInstruction,
    useStructured,
    headers,
    signal,
  } = opts;

  const apiBase = (
    baseURL || "https://generativelanguage.googleapis.com/v1beta"
  ).replace(/\/$/, "");
  const url = `${apiBase}/models/${encodeURIComponent(model)}:generateContent`;

  // Split out system messages into a single system instruction if not provided explicitly
  let systemFromMessages = "";
  const nonSystemMessages: ORMessage[] = [];
  for (const m of messages) {
    if (m.role === "system") {
      systemFromMessages += (systemFromMessages ? "\n" : "") + m.content;
    } else {
      nonSystemMessages.push(m);
    }
  }
  const finalSystemInstruction =
    systemInstruction || systemFromMessages || undefined;

  // Map ORMessage[] -> Gemini contents
  const contents = nonSystemMessages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  // Build generationConfig
  let generationConfig: Record<string, unknown> | undefined;
  if (parameters && typeof parameters === "object") {
    // If the caller already provided a generationConfig, use it; otherwise wrap parameters
    if (Object.prototype.hasOwnProperty.call(parameters, "generationConfig")) {
      generationConfig = (parameters as any).generationConfig as Record<
        string,
        unknown
      >;
    } else {
      generationConfig = { ...parameters };
    }

    // Normalize common snake_case fields to Google's expected camelCase
    if (generationConfig) {
      const cfg = { ...generationConfig };

      if (Object.prototype.hasOwnProperty.call(cfg, "max_tokens")) {
        (cfg as any).maxOutputTokens = (cfg as any).max_tokens;
        delete (cfg as any).max_tokens;
      }
      if (Object.prototype.hasOwnProperty.call(cfg, "max_output_tokens")) {
        (cfg as any).maxOutputTokens = (cfg as any).max_output_tokens;
        delete (cfg as any).max_output_tokens;
      }
      if (Object.prototype.hasOwnProperty.call(cfg, "top_p")) {
        (cfg as any).topP = (cfg as any).top_p;
        delete (cfg as any).top_p;
      }
      if (Object.prototype.hasOwnProperty.call(cfg, "top_k")) {
        (cfg as any).topK = (cfg as any).top_k;
        delete (cfg as any).top_k;
      }
      if (Object.prototype.hasOwnProperty.call(cfg, "stop_sequences")) {
        (cfg as any).stopSequences = (cfg as any).stop_sequences;
        delete (cfg as any).stop_sequences;
      }
      if (Object.prototype.hasOwnProperty.call(cfg, "stop")) {
        const stopVal = (cfg as any).stop;
        (cfg as any).stopSequences = Array.isArray(stopVal)
          ? stopVal
          : [stopVal];
        delete (cfg as any).stop;
      }
      if (Object.prototype.hasOwnProperty.call(cfg, "presence_penalty")) {
        (cfg as any).presencePenalty = (cfg as any).presence_penalty;
        delete (cfg as any).presence_penalty;
      }
      if (Object.prototype.hasOwnProperty.call(cfg, "frequency_penalty")) {
        (cfg as any).frequencyPenalty = (cfg as any).frequency_penalty;
        delete (cfg as any).frequency_penalty;
      }

      generationConfig = cfg;
    }
  }
  if (useStructured) {
    generationConfig = {
      responseMimeType: "application/json",
      ...(generationConfig || {}),
    };
  }

  const payload: any = {
    contents,
  };
  if (finalSystemInstruction) {
    payload.system_instruction = { parts: [{ text: finalSystemInstruction }] };
  }
  if (generationConfig) {
    payload.generationConfig = generationConfig;
  }

  const reqHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    "x-goog-api-key": apiKey,
    ...(headers || {}),
  };

  // Basic retry with exponential backoff for transient failures (429/5xx)
  const maxAttempts = 3;
  let lastErr: any = null;
  let json: any = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: reqHeaders,
        body: JSON.stringify(payload),
        signal,
      });
      if (!res.ok) {
        let detail = "";
        try {
          const errJson = await res.json();
          detail = errJson?.error?.message || JSON.stringify(errJson);
        } catch {
          detail = await res.text().catch(() => "");
        }
        const e: any = new Error(
          `Google Gemini error ${res.status}: ${detail}`
        );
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
      const delay =
        500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  if (!json)
    throw lastErr || new Error("Unknown error calling Google Gemini API");

  // Extract text from candidates -> content.parts[].text
  let text = "";
  const candidates = Array.isArray(json?.candidates) ? json.candidates : [];
  for (const c of candidates) {
    const content = c?.content;
    if (content && Array.isArray(content.parts)) {
      for (const p of content.parts) {
        if (typeof p?.text === "string") {
          text += (text ? "\n" : "") + p.text;
        }
      }
    }
  }

  // Map usageMetadata if present
  const um = json?.usageMetadata || {};
  const usage: ORUsage | undefined =
    um &&
    (um.promptTokenCount != null ||
      um.candidatesTokenCount != null ||
      um.totalTokenCount != null)
      ? {
          prompt_tokens: um.promptTokenCount,
          completion_tokens: um.candidatesTokenCount,
          total_tokens: um.totalTokenCount,
        }
      : undefined;

  let parsed_json: any;
  if (useStructured && typeof text === "string") {
    try {
      parsed_json = JSON.parse(text);
    } catch {}
  }

  return { text, usage, parsed_json };
}
