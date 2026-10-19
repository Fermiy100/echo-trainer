"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/VStack";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { setDisplayName } from "@/lib/client-id";
import { ensureSession } from "@/lib/client-session";
import { pluralizeRu } from "@/lib/pluralize";

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function clearCookie(name: string) {
  document.cookie = `${name}=; Max-Age=0; Path=/`;
}

export default function AuthWelcomePage() {
  const router = useRouter();
  const [name, setName] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    const displayName = readCookie("echo_name_transfer");
    if (displayName) {
      setDisplayName(displayName);
      clearCookie("echo_name_transfer");
      setName(displayName);
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    ensureSession()
      .then(() => fetch("/api/session/merge"))
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data.pendingCount > 0) setPendingCount(data.pendingCount);
        else timer = setTimeout(() => router.replace("/history"), 1400);
      })
      .catch((err) => {
        console.error("welcome: не удалось проверить перенос истории", err);
        if (!cancelled) timer = setTimeout(() => router.replace("/history"), 1400);
      });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [router]);

  const resolveMerge = async (accept: boolean) => {
    setIsBusy(true);
    await fetch("/api/session/merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accept }),
    }).catch((err) => console.error("welcome: перенос истории не удался", err));
    router.replace("/history");
  };

  return (
    <Center axis="both" minHeight="100dvh">
      <VStack gap={3} hAlign="center" padding={5}>
        <Heading level={1} justify="center">
          {name ? `Привет, ${name}!` : "Вход выполнен"}
        </Heading>
        {pendingCount > 0 ? (
          <>
            <Text type="body" color="secondary" justify="center">
              На этом устройстве уже есть история:{" "}
              {pendingCount} {pluralizeRu(pendingCount, "попытка", "попытки", "попыток")}. Перенести её в твой аккаунт?
            </Text>
            <Button label="Перенести" variant="primary" isLoading={isBusy} onClick={() => resolveMerge(true)} />
            <Button label="Не переносить" variant="ghost" isDisabled={isBusy} onClick={() => resolveMerge(false)} />
          </>
        ) : (
          <Text type="body" color="secondary" justify="center">
            Теперь история видна с любого устройства, где ты войдёшь так же
          </Text>
        )}
      </VStack>
    </Center>
  );
}
