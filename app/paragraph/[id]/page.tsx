"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { StackItem } from "@astryxdesign/core/Stack";
import { AppFrame } from "@/components/shell/AppFrame";
import { ParagraphMissing, ParagraphLoading } from "@/components/ui/ParagraphMissing";
import { useParagraph } from "@/lib/hooks/useParagraph";
import { apiFetch } from "@/lib/client-session";
import { pluralizeRu } from "@/lib/pluralize";
import { dateInMoscow, describeDue } from "@/lib/schedule";
import type { Paragraph } from "@/lib/mock-data";

type Attempt = {
  id: number;
  covered_count: number;
  total_count: number;
  covered_indices: number[] | null;
  created_at: string;
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}

export default function ParagraphPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const state = useParagraph(id);
  if (state.status === "loading") return <ParagraphLoading />;
  if (state.status === "missing") return <ParagraphMissing />;
  return <ParagraphContent key={id} id={id} paragraph={state.paragraph} />;
}

function ParagraphContent({ id, paragraph }: { id: string; paragraph: Paragraph }) {
  const router = useRouter();
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [dueOn, setDueOn] = useState<string | null>(null);

  useEffect(() => {
    apiFetch(`/api/paragraphs/${encodeURIComponent(id)}`)
      .then((res) => (res.ok ? res.json() : { attempts: [] }))
      .then((data) => {
        setAttempts(data.attempts ?? []);
        setDueOn(data.schedule?.dueOn ?? null);
      })
      .catch((err) => {
        console.error("paragraph: не удалось загрузить попытки", err);
        setAttempts([]);
      });
  }, [id]);

  const last = attempts?.[0] ?? null;
  const covered = last?.covered_indices ?? null;
  const missedIndices = covered ? paragraph.keyPoints.map((_, i) => i).filter((i) => !covered.includes(i)) : [];
  const hasQuiz = (paragraph.termCards?.length ?? 0) >= 2;

  return (
    <AppFrame active="history">
      <VStack gap={6} padding={5}>
        <VStack gap={0.5}>
          <Text type="supporting">Параграф</Text>
          <Heading level={1} type="display-2">
            {paragraph.subject || "Без темы"}
          </Heading>
        </VStack>

        <Card padding={4} elevation="low">
          {attempts === null ? (
            <Text type="supporting">Загружаю результаты…</Text>
          ) : last ? (
            <HStack gap={3} vAlign="center">
              <Text type="display-2" color="accent" hasTabularNumbers>
                {last.covered_count}/{last.total_count}
              </Text>
              <StackItem size="fill">
                <VStack gap={0}>
                  <Text type="body" weight="bold">
                    Последний пересказ, {formatDate(last.created_at)}
                  </Text>
                  <Text type="supporting" size="xsm">
                    {attempts.length} {pluralizeRu(attempts.length, "попытка", "попытки", "попыток")}
                    {dueOn ? ` · повтор ${describeDue(dueOn, dateInMoscow())}` : ""}
                  </Text>
                </VStack>
              </StackItem>
            </HStack>
          ) : (
            <Text type="body">Этот параграф ещё не пересказывали.</Text>
          )}
        </Card>

        <Card padding={0}>
          <List>
            {paragraph.keyPoints.map((point, i) => {
              const status = covered ? (covered.includes(i) ? "success" : "warning") : null;
              return (
                <ListItem
                  key={point}
                  label={point}
                  startContent={status ? <Icon icon={status} color={status} /> : <Icon icon="info" color="secondary" />}
                />
              );
            })}
          </List>
        </Card>

        <VStack gap={3}>
          {missedIndices.length > 0 ? (
            <Button
              label={`Пересказать пропущенное (${missedIndices.length}) →`}
              variant="primary"
              width="100%"
              onClick={() => router.push(`/retell/${id}?mode=recall&focus=${missedIndices.join(",")}`)}
            />
          ) : (
            <Button
              label={last ? "Тренировка у доски →" : "Пересказать →"}
              variant="primary"
              width="100%"
              onClick={() => router.push(last ? `/retell/${id}?mode=battle` : `/retell/${id}`)}
            />
          )}
          <Button label="Перечитать разбор" variant="secondary" width="100%" onClick={() => router.push(`/explain/${id}`)} />
          {hasQuiz && <Button label="Квиз по терминам" variant="secondary" width="100%" onClick={() => router.push(`/quiz/${id}`)} />}
        </VStack>
      </VStack>
    </AppFrame>
  );
}
