import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Link } from "@astryxdesign/core/Link";
import { AppFrame } from "@/components/shell/AppFrame";
import styles from "./page.module.css";

export default async function AboutPage() {
  const pilotStats = [
    { value: "4", label: "ученика попробовали" },
    { value: "3", label: "вернулись" },
    { value: "7", label: "параграфов пройдено" },
  ];

  return (
    <AppFrame active="about">
      <VStack gap={8} padding={5}>
        <VStack gap={2}>
          <Text type="supporting">О проекте</Text>
          <Heading level={1} type="display-2">
            Эхо
          </Heading>
          <div className={styles.offer}>
            <Text type="body" color="secondary">
              За 5 минут без зубрёжки: фотографируешь параграф, слышишь его простое объяснение,
              пересказываешь своими словами — и получаешь честный ответ, готов ли ты отвечать у
              доски.
            </Text>
          </div>
        </VStack>

        <VStack gap={3}>
          <Heading level={2}>Пилот на классе</Heading>
          <div className={styles.statsGrid}>
            {pilotStats.map((stat) => (
              <Card key={stat.label} padding={5} elevation="low">
                <VStack gap={1}>
                  <Text type="display-2" color="accent" hasTabularNumbers>
                    {stat.value}
                  </Text>
                  <Text type="supporting">{stat.label}</Text>
                </VStack>
              </Card>
            ))}
          </div>
          <Text type="supporting" size="xsm">
            "Первые результаты пилота"
          </Text>
        </VStack>

        <Text type="body" color="secondary">
          Эхо работает через нейросеть и помогает понять параграф, пересказать его и проверить себя.
        </Text>

        <VStack gap={1}>
          <Heading level={2}>Исходники</Heading>
          <Text type="supporting">
            Весь код открыт на{" "}
            <Link href="https://github.com/Fermiy100/echo-trainer" isExternalLink>
              GitHub
            </Link>{" "}
            — можно посмотреть, как всё устроено внутри.
          </Text>
        </VStack>
      </VStack>
    </AppFrame>
  );
}
