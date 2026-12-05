import { NextRequest, NextResponse } from "next/server";
import { transcribeAudio } from "@/lib/ai/groq";
import { transcribeAudioWithOpenAI } from "@/lib/ai/openai-transcribe";
import { getSessionStudentId } from "@/lib/session";
import { checkRateLimit, consumeDailyQuota } from "@/lib/cache";

// Только для демо-режима: точная расшифровка на защите важнее бюджета
// (см. 02-ARCHITECTURE.md). Обычный пилот использует бесплатный Web Speech API
// прямо в браузере, сюда не заходит.
export async function POST(req: NextRequest) {
  if (!getSessionStudentId(req)) return NextResponse.json({ error: "Нет сессии" }, { status: 401 });
  const studentId = getSessionStudentId(req);
  if (!(await consumeDailyQuota(`transcribe:${studentId}`, 20))) {
    return NextResponse.json({ error: "Дневной лимит расшифровок исчерпан" }, { status: 429 });
  }
  if (!(await checkRateLimit(`transcribe:${studentId}`))) {
    return NextResponse.json({ error: "Сейчас многолюдно, попробуй через минуту" }, { status: 429 });
  }
  const formData = await req.formData();
  const audio = formData.get("audio");
  if (!(audio instanceof Blob)) {
    return NextResponse.json({ error: "Ожидается поле audio" }, { status: 400 });
  }
  if (audio.size > 12 * 1024 * 1024) {
    return NextResponse.json({ error: "Аудиозапись слишком большая" }, { status: 413 });
  }

  try {
    let text: string;
    try {
      text = await transcribeAudioWithOpenAI(audio);
    } catch (openaiError) {
      console.error("transcribe: OpenAI недоступен, пробую Groq", openaiError);
      text = await transcribeAudio(audio);
    }
    return NextResponse.json({ text });
  } catch (err) {
    console.error("transcribe: Groq недоступен", err);
    return NextResponse.json(
      { error: "Расшифровка недоступна, используй обычный пересказ" },
      { status: 503 },
    );
  }
}
