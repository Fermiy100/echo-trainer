import Link from "next/link";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/VStack";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";

export function ParagraphMissing({
  title = "Параграф не найден",
  description = "Этот разбор остался в другой вкладке или устройстве. Сфотографируй параграф ещё раз — это займёт минуту.",
}: {
  title?: string;
  description?: string;
}) {
  return (
    <Center axis="both" minHeight="100dvh">
      <VStack gap={3} hAlign="center" padding={5}>
        <Heading level={1} justify="center">
          {title}
        </Heading>
        <Text type="body" color="secondary" justify="center">
          {description}
        </Text>
        <Link href="/capture">
          <Button label="Сфотографировать параграф" variant="primary" />
        </Link>
        <Link href="/history">
          <Button label="К истории" variant="ghost" />
        </Link>
      </VStack>
    </Center>
  );
}

export function ParagraphLoading() {
  return (
    <Center axis="both" minHeight="100dvh">
      <Text type="supporting">Загружаю параграф…</Text>
    </Center>
  );
}
