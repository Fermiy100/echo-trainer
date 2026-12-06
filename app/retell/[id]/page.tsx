"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { VStack } from "@astryxdesign/core/VStack";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Icon } from "@astryxdesign/core/Icon";
import { Banner } from "@astryxdesign/core/Banner";
import { TextArea } from "@astryxdesign/core/TextArea";
import { type Paragraph } from "@/lib/mock-data";
import { useParagraph } from "@/lib/hooks/useParagraph";
import { ParagraphMissing, ParagraphLoading } from "@/components/ui/ParagraphMissing";
import { storeReview } from "@/lib/review-store";
import { apiFetch } from "@/lib/client-session";
import { recordLocalAttempt } from "@/lib/local-history";
import { HintChip } from "@/components/ui/HintChip";
import styles from "./page.module.css";

const RECOMMENDED_LIMIT_SECONDS = 90;
const BAR_COUNT = 10;

// Три режима пересказа — одна и та же механика записи, разный уровень подсказки:
// - guided (по умолчанию, первая попытка со страницы объяснения) — все опорные
//   тезисы видны целиком.
// - recall (после неудачного пересказа, только пропущенные пункты) — подсказки
//   скрыты, можно приоткрывать по одному слову за тап ("угасающая" подсказка).
// - battle ("Тренировка у доски") — подсказок нет вообще, явно отдельный режим.
type RetellMode = "guided" | "recall" | "battle";

function parseMode(value: string | null): RetellMode {
  return value === "recall" || value === "battle" ? value : "guided";
}

function parseFocusIndices(value: string | null, total: number): number[] {
  if (!value) return Array.from({ length: total }, (_, i) => i);
  const parsed = value
    .split(",")
    .map((v) => Number.parseInt(v, 10))
    .filter((i) => Number.isInteger(i) && i >= 0 && i < total);
  return parsed.length > 0 ? parsed : Array.from({ length: total }, (_, i) => i);
}

function formatTime(totalSeconds: number) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// Web Speech API — бесплатная расшифровка прямо в браузере. Поддержана не везде
// (например, отсутствует в Safari на iOS) — там, где её нет, ученик печатает
// пересказ вручную вместо того, чтобы молча ничего не записывать.
function getSpeechRecognition(): { new (): SpeechRecognition } | null {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
}

// Groq Whisper — бесплатный резервный сервис расшифровки (см. app/api/transcribe).
// Единственный путь на Safari/iOS, где нет Web Speech API вообще, и запасной
// вариант там, где он есть, но распознал плохо.
async function transcribeWithGroq(blob: Blob): Promise<string> {
  const form = new FormData();
  form.append("audio", blob, "retell.webm");
  const res = await apiFetch("/api/transcribe", { method: "POST", body: form });
  const data = await res.json();
  if (!res.ok || typeof data?.text !== "string") {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data.text as string;
}

type Phase = "idle" | "recording" | "transcribing" | "reviewing" | "submitting";

export default function RetellPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const searchParams = useSearchParams();
  const state = useParagraph(id);
  if (state.status === "loading") return <ParagraphLoading />;
  if (state.status === "missing") return <ParagraphMissing />;
  return <RetellContent key={`${id}:${searchParams.toString()}`} id={id} initial={state.paragraph} />;
}

function RetellContent({ id, initial }: { id: string; initial: Paragraph }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const mode = parseMode(searchParams.get("mode"));
  const stage = searchParams.get("stage") ?? "guided";
  const paragraph = initial;
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [liveText, setLiveText] = useState("");
  const [finalText, setFinalText] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const transcriptRef = useRef("");
  // Последний ещё не подтверждённый ("interim") кусок речи — некоторые браузеры
  // никогда не помечают самую последнюю фразу как isFinal перед остановкой,
  // и она просто пропадает, если не подстраховаться этим буфером.
  const interimRef = useRef("");
  const wasStoppedByUserRef = useRef(false);
  // На сервере window нет — SSR всегда рендерит false. Если вычислить реальное
  // значение сразу на клиенте, оно может отличаться от того, что уже отрисовал
  // сервер (Chrome/Edge поддерживают, Safari — нет), и React бросает ошибку
  // гидратации. Поэтому сначала везде false, а настоящее значение — уже после
  // маунта, когда сервер ни при чём.
  const [speechSupported, setSpeechSupported] = useState(false);
  // Резервная запись звука (для Groq Whisper) — идёт параллельно с Web Speech,
  // где он есть, и заменяет его целиком там, где его нет (Safari/iOS). Никакой
  // ручной кнопки "расшифровать точнее" нет — если бы она была, ей бы жали
  // всегда просто на всякий случай. Вместо этого резерв включается сам собой,
  // молча, ровно тогда, когда Web Speech не смог ничего распознать.
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioStopPromiseRef = useRef<Promise<Blob | null> | null>(null);

  const focusIndices = parseFocusIndices(searchParams.get("focus"), paragraph.keyPoints.length);
  const hintPoints = focusIndices.map((i) => paragraph.keyPoints[i]).filter(Boolean);
  // Раньше все подсказки были видны сразу — это как раз то, чего пересказ и
  // должен избегать: ученик читает готовый ответ вместо того, чтобы вспомнить
  // сам. Теперь подсказки открываются по одной, только по явному запросу.
  const [revealedHintCount, setRevealedHintCount] = useState(mode === "guided" ? hintPoints.length : 0);
  const hintPanel = mode !== "battle" && hintPoints.length > 0 && (
    <VStack gap={2} width="100%">
      {hintPoints.slice(0, revealedHintCount).map((point, i) => (
        <HintChip key={i} text={point} peekable={mode === "recall"} />
      ))}
      {revealedHintCount < hintPoints.length && (
        <Button
          label={revealedHintCount === 0 ? "Хочу подсказку" : "Ещё подсказку"}
          variant="ghost"
          onClick={() => setRevealedHintCount((c) => Math.min(c + 1, hintPoints.length))}
        />
      )}
    </VStack>
  );
  const modeCopy: { heading: string; subtitle: string } = {
    guided: {
      heading: "Готов пересказать?",
      subtitle: "Расскажи, что запомнил, своими словами — не вспоминается, попроси подсказку",
    },
    recall: {
      heading: "Закрой пробелы",
      subtitle: "В прошлый раз это осталось за кадром — попробуй сам, а если совсем забыл, попроси подсказку",
    },
    battle: {
      heading: "Отвечаешь у доски",
      subtitle: "Без подсказок — как по-настоящему",
    },
  }[mode];

  useEffect(() => {
    setSpeechSupported(getSpeechRecognition() !== null);
  }, []);

  useEffect(() => {
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      recognitionRef.current?.abort();
      mediaRecorderRef.current?.stop();
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (phase === "recording") {
      intervalRef.current = setInterval(() => {
        setElapsed((s) => {
          if (s + 1 >= RECOMMENDED_LIMIT_SECONDS) {
            stopRecording();
            return RECOMMENDED_LIMIT_SECONDS;
          }
          return s + 1;
        });
      }, 1000);
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Единая точка фиксации текста: включает и подтверждённую (final) речь, и
  // ещё не подтверждённый последний кусок (interim) — некоторые браузеры так и
  // не помечают самую последнюю фразу как isFinal перед остановкой, и раньше
  // она просто пропадала бесследно. Если Web Speech в итоге не распознал
  // вообще ничего (мисс-распознавание, сбой, отвалившееся соединение) —
  // Готовую аудиозапись отдаём серверной транскрибации, потому что браузерный
  // Web Speech часто искажает школьные термины. Его текст остаётся запасом.
  const commitTranscript = async (message?: string) => {
    const combined = `${transcriptRef.current} ${interimRef.current}`.trim();
    interimRef.current = "";
    let text = combined;
    const blob = audioStopPromiseRef.current ? await audioStopPromiseRef.current : null;
    audioStopPromiseRef.current = null;
    if (blob) {
      setPhase("transcribing");
      try {
        const serverText = await transcribeWithGroq(blob);
        if (serverText.trim()) text = serverText.trim();
      } catch (err) {
        console.error("retell: серверная расшифровка недоступна, оставляю текст браузера", err);
      }
    }
    setFinalText(text);
    if (message) setErrorMessage(message);
    setPhase("reviewing");
  };

  // Резервная запись звука для Groq — независимо от Web Speech API. Если
  // микрофон недоступен по этой линии, просто нет резерва — не мешаем
  // основному сценарию сообщением об ошибке.
  const startAudioCapture = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
    } catch (err) {
      console.error("retell: резервная запись звука недоступна", err);
      mediaRecorderRef.current = null;
    }
  };

  const stopAudioCapture = (): Promise<Blob | null> => {
    return new Promise((resolve) => {
      const recorder = mediaRecorderRef.current;
      if (!recorder || recorder.state === "inactive") {
        resolve(null);
        return;
      }
      recorder.onstop = () => {
        const blob =
          audioChunksRef.current.length > 0
            ? new Blob(audioChunksRef.current, { type: recorder.mimeType || "audio/webm" })
            : null;
        mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        resolve(blob);
      };
      recorder.stop();
    });
  };

  // Safari на iPhone и другие браузеры без Web Speech API идут этим путём
  // целиком: расшифровка приходит из Groq уже после остановки записи, а не
  // по ходу — здесь просто нечего показывать вживую.
  const finishWithoutSpeechRecognition = async () => {
    setPhase("transcribing");
    const blob = await stopAudioCapture();
    if (!blob) {
      setErrorMessage("Не удалось записать звук — впиши пересказ текстом");
      setPhase("reviewing");
      return;
    }
    try {
      const text = await transcribeWithGroq(blob);
      setFinalText(text);
    } catch (err) {
      console.error("retell: резервная расшифровка недоступна", err);
      setErrorMessage("Резервная расшифровка сейчас недоступна — впиши пересказ текстом");
    }
    setPhase("reviewing");
  };

  const startRecording = async () => {
    transcriptRef.current = "";
    interimRef.current = "";
    wasStoppedByUserRef.current = false;
    setLiveText("");
    setElapsed(0);
    setErrorMessage(null);
    audioStopPromiseRef.current = null;
    // Сначала включаем резервную запись и только после этого запускаем Web
    // Speech. Иначе быстрый onerror успевал сработать раньше MediaRecorder,
    // резерв получал пустой Blob и ученик видел пустое поле.
    await startAudioCapture();
    const Recognition = getSpeechRecognition();
    if (!Recognition) {
      // Нет Web Speech API вообще (Safari/iOS) — расшифруем целиком через
      // резервную запись после остановки, см. finishWithoutSpeechRecognition.
      setPhase("recording");
      return;
    }
    try {
      const recognition = new Recognition();
      recognition.lang = "ru-RU";
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = (event: SpeechRecognitionEvent) => {
        let finalChunk = "";
        let interimChunk = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalChunk += text;
          else interimChunk += text;
        }
        if (finalChunk) transcriptRef.current += ` ${finalChunk}`;
        interimRef.current = interimChunk;
        // Показываем и уже распознанное, и то, что распознаётся прямо сейчас —
        // так ученик сразу видит, слушает его приложение или нет.
        setLiveText(`${transcriptRef.current} ${interimChunk}`.trim());
      };
      recognition.onerror = (e: SpeechRecognitionErrorEvent) => {
        console.error("retell: SpeechRecognition ошибка", e.error);
        // "no-speech"/"aborted" — тишина между фразами или сам перезапуск сессии
        // (см. onend ниже), не повод останавливать запись. Всё остальное (нет
        // доступа к микрофону и т.д.) — честно останавливаем.
        if (e.error === "no-speech" || e.error === "aborted") return;
        recognitionRef.current = null;
        // Останавливаем и резервную запись здесь же — иначе commitTranscript
        // не увидит готовый блок звука и не сможет подстраховаться через Groq.
        audioStopPromiseRef.current = stopAudioCapture();
        commitTranscript(
          e.error === "not-allowed" || e.error === "service-not-allowed"
            ? "Нет доступа к микрофону — разреши его в браузере или впиши пересказ текстом"
            : "Распознавание речи не сработало — впиши пересказ текстом",
        );
      };
      recognition.onend = () => {
        if (recognitionRef.current === recognition) {
          // Браузер сам обрывает сессию распознавания через какое-то время (это
          // штатное поведение Web Speech API, не ошибка, происходит примерно
          // раз в минуту) — ученик ещё не нажал "Остановить", значит нужно сразу
          // перезапустить, иначе вторая половина пересказа молча пропадает.
          try {
            recognition.start();
          } catch (err) {
            console.error("retell: не удалось перезапустить распознавание", err);
            audioStopPromiseRef.current = stopAudioCapture();
            commitTranscript();
          }
          return;
        }
        if (wasStoppedByUserRef.current) {
          // Настоящая остановка по кнопке — по спецификации Web Speech API все
          // финальные результаты уже доставлены к этому моменту (в отличие от
          // немедленного чтения transcriptRef прямо в обработчике клика, которое
          // могло проскочить последний ещё не подтверждённый кусок речи).
          wasStoppedByUserRef.current = false;
          commitTranscript();
        }
      };
      recognition.start();
      recognitionRef.current = recognition;
    } catch (err) {
      console.error("retell: не удалось запустить распознавание", err);
      audioStopPromiseRef.current = stopAudioCapture();
      setErrorMessage("Не удалось включить микрофон — впиши пересказ текстом");
      setPhase("reviewing");
      return;
    }
    setPhase("recording");
  };

  const stopRecording = () => {
    if (!recognitionRef.current) {
      // Либо Web Speech вообще не поддержан (см. startRecording), либо уже
      // остановлено ошибкой ранее — либо расшифровываем резервную запись,
      // либо ждать больше нечего.
      finishWithoutSpeechRecognition();
      return;
    }
    wasStoppedByUserRef.current = true;
    recognitionRef.current.stop();
    recognitionRef.current = null;
    // Резервную запись останавливаем сразу — commitTranscript ниже дождётся
    // этот же промис и молча подстрахуется через Groq, если Web Speech в
    // итоге не распознал ни слова.
    audioStopPromiseRef.current = stopAudioCapture();
    // Текст фиксируется в onend (см. выше), а не здесь — .stop() завершает
    // сессию асинхронно, и последний ещё не подтверждённый кусок речи мог
    // прийти уже ПОСЛЕ немедленного чтения transcriptRef в этом обработчике.
    // Подстраховка на случай, если onend по какой-то причине вообще не придёт —
    // не оставляем экран висеть на "Слушаю тебя…" навсегда.
    setTimeout(() => {
      if (wasStoppedByUserRef.current) {
        wasStoppedByUserRef.current = false;
        commitTranscript();
      }
    }, 1500);
  };

  const submit = async () => {
    const transcript = finalText.trim();
    if (!transcript) {
      setErrorMessage("Пересказ пустой — впиши хотя бы пару предложений, что запомнил");
      return;
    }
    setPhase("submitting");
    setErrorMessage(null);
    try {
      const res = await apiFetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          keyPoints: paragraph.keyPoints,
          transcript,
          subject: paragraph.subject,
          paragraphId: paragraph.id,
          mode,
          hintsUsed: revealedHintCount,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      storeReview(paragraph.id, {
        coveredIndices: data.coveredIndices,
        source: data.source,
        nextReviewOn: data.nextReviewOn,
        details: data.details,
        hintsUsed: revealedHintCount,
      });
      // Пишем и локально: пока Neon не подключён, /api/verify честно ничего не
      // сохраняет на сервере — без этого история осталась бы вечно пустой.
      recordLocalAttempt({
        subject: paragraph.subject || "Без темы",
        covered_count: data.coveredIndices.length,
        total_count: paragraph.keyPoints.length,
      });
      const missedIndices = paragraph.keyPoints
        .map((_, index) => index)
        .filter((index) => !data.coveredIndices.includes(index));
      if (stage === "guided") {
        if (missedIndices.length > 0) {
          router.push(`/retell/${paragraph.id}?mode=recall&stage=practice&focus=${missedIndices.join(",")}`);
        } else {
          router.push(`/retell/${paragraph.id}?mode=battle&stage=final`);
        }
      } else if (stage === "practice") {
        router.push(`/retell/${paragraph.id}?mode=battle&stage=final`);
      } else {
        router.push(`/review/${paragraph.id}`);
      }
    } catch (err) {
      // Честно показываем ошибку прямо здесь и даём попробовать снова — вместо
      // того чтобы молча уйти на /review с придуманным результатом.
      console.error("retell: /api/verify недоступен", err);
      setErrorMessage("Не получилось проверить пересказ — проверь интернет и попробуй ещё раз");
      setPhase("reviewing");
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <Link href={`/explain/${paragraph.id}`} aria-label="Назад" className={styles.backLink}>
          <IconButton label="Назад" icon={<Icon icon="chevronLeft" />} variant="ghost" />
        </Link>
        <Text type="body" weight="bold">
          {mode === "battle" ? "Тренировка у доски" : mode === "recall" ? "Закрой пробелы" : "Перескажи своими словами"}
        </Text>
        <div className={styles.headerSpacer} />
      </div>

      {!speechSupported && phase === "idle" && (
        <VStack padding={5}>
          <Banner
            status="info"
            title="Мгновенная расшифровка не поддержана в этом браузере"
            description="Это нормально для некоторых мобильных браузеров (например, Safari на iPhone) — запись всё равно работает, просто текст появится сразу после того, как остановишь её, через отдельный резервный сервис, а не по ходу."
          />
        </VStack>
      )}

      {phase === "idle" && (
        <VStack gap={6} padding={5} hAlign="center">
          <VStack gap={1} hAlign="center">
            <Heading level={1} justify="center">
              {modeCopy.heading}
            </Heading>
            <Text type="body" color="secondary" justify="center">
              {modeCopy.subtitle}
            </Text>
          </VStack>
          {hintPanel}
          <div className={styles.recordButtonWrap}>
            <IconButton
              label="Начать запись"
              icon={<Icon icon="microphone" size="lg" />}
              variant="primary"
              elevation="high"
              size="lg"
              onClick={startRecording}
            />
          </div>
          {/* Равноправный способ, а не запасной выход: в классе или в
              транспорте вслух пересказывать неудобно. */}
          <Button
            label={speechSupported ? "Не могу говорить — напечатаю" : "Напечатать текст самому"}
            variant="ghost"
            onClick={() => setPhase("reviewing")}
          />
        </VStack>
      )}

      {phase === "recording" && (
        <VStack gap={5} hAlign="center" padding={5}>
          <Heading level={1} justify="center">
            {mode === "battle" ? "Отвечаешь у доски…" : "Слушаю тебя…"}
          </Heading>

          <div className={styles.waveform} data-active="true">
            {Array.from({ length: BAR_COUNT }).map((_, i) => (
              <span key={i} className={styles.bar} style={{ animationDelay: `${i * 70}ms` }} />
            ))}
          </div>

          <Text type="display-2" hasTabularNumbers color="accent">
            {formatTime(elapsed)}
          </Text>

          {/* Черновик Web Speech не показываем: он часто искажает русские
              школьные термины. Точный текст появится после остановки записи. */}
          <div className={styles.liveTranscript}>
            <Text type="body" color="secondary" justify="center">
              Идёт запись — точный текст появится после остановки
            </Text>
          </div>

          {/* Тот же список, что и на экране "Готов пересказать?" — открытые
              подсказки не пропадают, когда начинается запись, а состояние
              "сколько уже открыто" переносится вместе с hintPanel. */}
          {hintPanel}

          <IconButton
            label="Остановить запись"
            icon={<Icon icon="stop" size="lg" />}
            variant="primary"
            elevation="high"
            size="lg"
            onClick={stopRecording}
          />
        </VStack>
      )}

      {phase === "transcribing" && (
        <VStack gap={5} hAlign="center" padding={5}>
          <Heading level={1} justify="center">
            Расшифровываю…
          </Heading>
          <Text type="body" color="secondary" justify="center">
            Секунду — резервный сервис слушает запись
          </Text>
        </VStack>
      )}

      {(phase === "reviewing" || phase === "submitting") && (
        <VStack gap={4} padding={5}>
          <Heading level={1}>Проверь, что расслышали</Heading>
          <Text type="supporting" color="secondary">
            Можешь поправить текст, если приложение что-то не расслышало — проверяться будет
            именно то, что здесь написано
          </Text>
          <TextArea
            label="Твой пересказ"
            isLabelHidden
            value={finalText}
            onChange={(value) => {
              setFinalText(value);
              // Ошибка относится к автоматическому распознаванию, а не к
              // ручному тексту. Как только ученик начинает исправлять текст,
              // старое сообщение больше не должно выглядеть актуальным.
              if (value.trim()) setErrorMessage(null);
            }}
            placeholder="Расскажи своими словами, что запомнил из параграфа…"
            rows={6}
            isDisabled={phase === "submitting"}
          />
          {errorMessage && <Banner status="error" title="Не получилось" description={errorMessage} />}
          <VStack gap={2}>
            <Button
              label={phase === "submitting" ? "Проверяю…" : "Отправить на проверку →"}
              variant="primary"
              width="100%"
              isLoading={phase === "submitting"}
              onClick={submit}
            />
            <Button
              label="Записать заново"
              variant="ghost"
              width="100%"
              isDisabled={phase === "submitting"}
              onClick={() => {
                // Настоящий новый заход — открытые подсказки не должны
                // достаться "бесплатно" во второй попытке того же пересказа.
                setRevealedHintCount(0);
                startRecording();
              }}
            />
          </VStack>
        </VStack>
      )}
    </div>
  );
}
