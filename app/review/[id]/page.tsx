"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { VStack } from "@astryxdesign/core/VStack";
import { Center } from "@astryxdesign/core/Center";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { List, ListItem } from "@astryxdesign/core/List";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { Banner } from "@astryxdesign/core/Banner";
import { UnderstandingRing } from "@/components/ui/UnderstandingRing";
import { isDemoId, type Paragraph } from "@/lib/mock-data";
import { useParagraph } from "@/lib/hooks/useParagraph";
import { ParagraphMissing, ParagraphLoading } from "@/components/ui/ParagraphMissing";
import { loadLastReview, type StoredReview } from "@/lib/review-store";
import { apiFetch } from "@/lib/client-session";
import { isPro } from "@/lib/pro";
import { pluralizeRu } from "@/lib/pluralize";
import { dateInMoscow, describeDue } from "@/lib/schedule";
import styles from "./page.module.css";

// Только для явного /demo: у настоящего параграфа без сохранённого результата
// экран честно говорит "результат не найден", а не показывает выдуманные "3 из 4".
const DEMO_REVIEW: StoredReview = { coveredIndices: [0, 1, 3], source: undefined };

export default function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const state = useParagraph(id);
  if (state.status === "loading") return <ParagraphLoading />;
  if (state.status === "missing") return <ParagraphMissing />;
  return <ReviewContent key={id} id={id} paragraph={state.paragraph} />;
}

function ReviewContent({ id, paragraph }: { id: string; paragraph: Paragraph }) {
  const router = useRouter();
  // undefined — ещё не читали, null — результата нет
  const [storedReview, setStoredReview] = useState<StoredReview | null | undefined>(undefined);
  const [proActive, setProActive] = useState(false);
  const [weakSpotCount, setWeakSpotCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadLastReview(id).then((loaded) => {
      if (!cancelled) setStoredReview(loaded ?? (isDemoId(id) ? DEMO_REVIEW : null));
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    setProActive(isPro());
    apiFetch("/api/weak-spots")
      .then((res) => res.json())
      .then((data) => setWeakSpotCount((data.spots ?? []).length))
      .catch((err) => console.error("review: /api/weak-spots недоступен", err));
  }, []);

  if (storedReview === undefined) return <ParagraphLoading />;
  if (storedReview === null) {
    return (
      <ParagraphMissing
        title="Результат не найден"
        description="Пересказ этого параграфа не сохранился на этом устройстве. Перескажи его ещё раз — проверка займёт минуту."
      />
    );
  }
  const review = storedReview;
  const coveredIndices = review.coveredIndices;
  const covered = coveredIndices.length;
  const total = paragraph.keyPoints.length;
  const missedIndices = paragraph.keyPoints.map((_, i) => i).filter((i) => !coveredIndices.includes(i));
  const missed = missedIndices.map((i) => paragraph.keyPoints[i]);
  const ratio = total > 0 ? covered / total : 0;

  // Честная обратная связь — это весь смысл приложения, поэтому заголовок
  // не может быть одинаково бодрым и при 3 из 4, и при 0 из 4.
  const heading =
    missed.length === 0
      ? "Ты назвал всё до единой мысли!"
      : ratio >= 0.5
        ? "Почти всё запомнил!"
        : ratio > 0
          ? "Есть над чем поработать"
          : "Пока не совсем — и это нормально";
  const subtitle =
    missed.length === 0
      ? "Отлично поработал — можно двигаться дальше"
      : ratio > 0
        ? `Не хватило: «${missed[0]}» — скажи об этом в следующий раз`
        : "Перечитай объяснение ещё раз и попробуй пересказать заново";

  return (
    <div className={styles.page}>
      <div className={styles.shell}>
        <VStack gap={6} padding={5} hAlign="center">
          {review.source === "heuristic" && (
            <Banner
              status="info"
              title="Проверено упрощённым способом"
              description="Нейросеть сейчас недоступна, поэтому пересказ сверили по совпадению ключевых слов, а не по смыслу — результат может быть менее точным, чем обычно."
            />
          )}
          <Center>
            <UnderstandingRing covered={covered} total={total} />
          </Center>

          {review.nextReviewOn && (
            <Banner
              status="info"
              title={`Вернёмся к этому параграфу ${describeDue(review.nextReviewOn, dateInMoscow())}`}
              description="Повтор через несколько дней запоминается лучше, чем ещё один заход подряд. Он появится на главной в блоке «На сегодня»."
            />
          )}

          <VStack gap={1} hAlign="center">
            <Heading level={1} justify="center">
              {heading}
            </Heading>
            <Text type="body" color="secondary" justify="center">
              {subtitle}
            </Text>
            {review.hintsUsed !== undefined && review.hintsUsed > 0 && (
              <Text type="supporting" size="xsm" justify="center">
                Подсказок использовано: {review.hintsUsed} — идеи, названные с подсказкой, при планировании повтора не считаются
              </Text>
            )}
          </VStack>

          <Card padding={0} width="100%">
            <List>
              {paragraph.keyPoints.map((point, i) => {
                const isCovered = coveredIndices.includes(i);
                const detail = review.details?.find((d) => d.index === i);
                return (
                  <ListItem
                    key={point}
                    label={point}
                    description={
                      !isCovered && detail?.status === "confused" && detail.note
                        ? `Ты сказал: ${detail.note}`
                        : undefined
                    }
                    startContent={
                      <Icon icon={isCovered ? "success" : "warning"} color={isCovered ? "success" : "warning"} />
                    }
                  />
                );
              })}
            </List>
          </Card>

          {/* Ровно тот момент, когда напоминание о системной проблеме
              убеждает сильнее всего: ученик только что своими глазами увидел,
              что пропустил мысль — здесь же честно показываем, что это не
              разовая случайность, а часть накопленной статистики. */}
          {missedIndices.length > 0 && !proActive && weakSpotCount !== null && weakSpotCount > 0 && (
            <Link href="/weak-spots" className={styles.plainLink}>
              <Card padding={4} width="100%" elevation="low">
                <VStack gap={1} hAlign="center">
                  <Text type="body" weight="bold" justify="center">
                    Это не в первый раз
                  </Text>
                  <Text type="supporting" justify="center">
                    Уже {weakSpotCount} {pluralizeRu(weakSpotCount, "мысль", "мысли", "мыслей")} по разным
                    параграфам ускользают вот так же — карта слабых мест в Эхо Про показывает их все сразу.
                  </Text>
                </VStack>
              </Card>
            </Link>
          )}

          {/* Иерархия кнопок намеренно строгая: ровно одна главная (primary) —
              самое полезное следующее действие. Остальные — secondary (с
              видимой рамкой, но не яркие) или ghost (просто текст, для самого
              редкого и необязательного действия). Раньше здесь было две
              одинаково яркие "primary"-кнопки на одном экране, из-за чего было
              непонятно, какая из них главная. */}
          {missedIndices.length > 0 ? (
            <Button
              label={`Пересказать пропущенное (${missedIndices.length}) →`}
              variant="primary"
              width="100%"
              onClick={() => router.push(`/retell/${paragraph.id}?mode=recall&focus=${missedIndices.join(",")}`)}
            />
          ) : (
            <Button
              label="Тренировка у доски →"
              variant="primary"
              width="100%"
              onClick={() => router.push(`/retell/${paragraph.id}?mode=battle`)}
            />
          )}

          {paragraph.termCards && paragraph.termCards.length >= 2 && (
            <Button
              label="Закрепить в квизе"
              variant="secondary"
              width="100%"
              onClick={() => router.push(`/quiz/${paragraph.id}`)}
            />
          )}

          <Button label="Готово, на главную" variant="secondary" width="100%" onClick={() => router.push("/")} />

          <Button
            label="Пересказать весь параграф заново"
            variant="ghost"
            width="100%"
            onClick={() => router.push(`/retell/${paragraph.id}`)}
          />
        </VStack>
      </div>
    </div>
  );
}
