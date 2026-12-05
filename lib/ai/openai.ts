// OpenAI (gpt-4o-mini) — платный быстрый провайдер, ~$9 бюджета хватает на
// весь класс на семестр много раз. В отличие от бесплатного NIM: принимает
// несколько фото в ОДНОМ запросе и гарантирует валидный JSON через response_format,
// поэтому не нужен ни двухфазный OCR-обход, ни ретраи на случай сломанного JSON.
import {
  buildExplainSystemPrompt,
  buildExplainFromTextPrompt,
  VERIFY_SYSTEM_PROMPT,
  buildVerifyUserPrompt,
  buildAskSystemPrompt,
  buildRewordSystemPrompt,
} from "@/lib/prompts";
import { normalizeExplainResult, normalizeVerifyResult, ProviderError, type ExplainResult, type VerifyResult } from "./types";

const OPENAI_BASE_URL = "https://api.openai.com/v1";
const MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const TIMEOUT_MS = 30_000;

function requireApiKey(): string {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new ProviderError("openai", "OPENAI_API_KEY не задан");
  return key;
}

async function chatCompletionAsJson<T>(messages: unknown, apiKey: string): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        temperature: 0.3,
        max_tokens: 2048,
        // Гарантирует, что content — валидный JSON-текст, без ретраев на сломанный формат.
        response_format: { type: "json_object" },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new ProviderError("openai", `HTTP ${res.status}: ${await res.text()}`);
    }
    const data = await res.json();
    const content: string | undefined = data?.choices?.[0]?.message?.content;
    if (!content) throw new ProviderError("openai", "Пустой ответ модели");
    return JSON.parse(content) as T;
  } finally {
    clearTimeout(timeout);
  }
}

export async function explainFromImage(imageDataUrls: string[], interest?: string | null): Promise<ExplainResult> {
  const apiKey = requireApiKey();
  const isMulti = imageDataUrls.length > 1;
  const systemPrompt = isMulti ? buildExplainFromTextPrompt(interest, imageDataUrls.length) : buildExplainSystemPrompt(interest);
  const label = isMulti
    ? `Вот ${imageDataUrls.length} фото одного параграфа учебника подряд (по порядку):`
    : "Вот фото страницы учебника:";

  const result = normalizeExplainResult(await chatCompletionAsJson<unknown>(
    [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: [
          { type: "text", text: label },
          ...imageDataUrls.map((url) => ({ type: "image_url", image_url: { url } })),
        ],
      },
    ],
    apiKey,
  ));
  if (result.unreadable) {
    throw new ProviderError("openai", "Модель пометила фото как нечитаемое");
  }
  return isMulti ? { ...result, pagesRead: imageDataUrls.length, pagesTotal: imageDataUrls.length } : result;
}

export async function verifyRetell(keyPoints: string[], transcript: string): Promise<VerifyResult> {
  const apiKey = requireApiKey();
  return normalizeVerifyResult(await chatCompletionAsJson<unknown>(
    [
      { role: "system", content: VERIFY_SYSTEM_PROMPT },
      { role: "user", content: buildVerifyUserPrompt(keyPoints, transcript) },
    ],
    apiKey,
  ));
}

async function chatCompletionText(messages: unknown, apiKey: string): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: MODEL, messages, temperature: 0.4, max_tokens: 400 }),
      signal: controller.signal,
    });
    if (!res.ok) throw new ProviderError("openai", `HTTP ${res.status}: ${await res.text()}`);
    const data = await res.json();
    const content: string | undefined = data?.choices?.[0]?.message?.content;
    if (!content) throw new ProviderError("openai", "Пустой ответ модели");
    return content.trim();
  } finally {
    clearTimeout(timeout);
  }
}

export async function askQuestion(explanationText: string, question: string): Promise<string> {
  const apiKey = requireApiKey();
  return chatCompletionText(
    [
      { role: "system", content: buildAskSystemPrompt(explanationText) },
      { role: "user", content: question },
    ],
    apiKey,
  );
}

export async function rewordExplanation(originalText: string): Promise<string[]> {
  const apiKey = requireApiKey();
  const result = await chatCompletionAsJson<{ explanationBlocks: string[] }>(
    [{ role: "system", content: buildRewordSystemPrompt(originalText) }],
    apiKey,
  );
  return result.explanationBlocks;
}
