import { ProviderError } from "./types";

const TIMEOUT_MS = 30_000;

export async function transcribeAudioWithOpenAI(audio: Blob, filename = "retell.webm"): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new ProviderError("openai", "OPENAI_API_KEY не задан");
  const form = new FormData();
  form.append("file", audio, filename);
  form.append("model", process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe");
  form.append("language", "ru");
  form.append("prompt", "Школьный пересказ на русском языке. Сохраняй термины: перпендикуляр, прямая, точка, угол, теорема.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) throw new ProviderError("openai", `HTTP ${res.status}: ${await res.text()}`);
    const data = await res.json();
    if (typeof data?.text !== "string" || !data.text.trim()) throw new ProviderError("openai", "Пустая расшифровка");
    return data.text.trim();
  } finally {
    clearTimeout(timeout);
  }
}
