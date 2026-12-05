// Upstash Redis — кэш повторных ответов + защита от превышения бесплатных
// лимитов (см. 02-ARCHITECTURE.md). Без KV_REST_API_URL/TOKEN работает как
// no-op: кэш отключён, но дорогие AI-запросы без лимита не пропускаются.
import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";

const isConfigured = Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);

const redis = isConfigured
  ? new Redis({
      url: process.env.KV_REST_API_URL!,
      token: process.env.KV_REST_API_TOKEN!,
    })
  : null;

const ratelimit = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(40, "60 s"), // тот же лимит, что у NIM
      prefix: "echo:ratelimit",
    })
  : null;

export async function getCached<T>(key: string): Promise<T | null> {
  if (!redis) return null;
  try {
    return await redis.get<T>(key);
  } catch (err) {
    console.error("cache: get не удался", err);
    return null;
  }
}

export async function setCached<T>(key: string, value: T, ttlSeconds = 60 * 60 * 24 * 7): Promise<void> {
  if (!redis) return;
  try {
    await redis.set(key, value, { ex: ttlSeconds });
  } catch (err) {
    console.error("cache: set не удался", err);
  }
}

/** true = запрос можно выполнять, false = превышен лимит */
export async function checkRateLimit(identifier: string): Promise<boolean> {
  if (!ratelimit) {
    const localDevelopment = process.env.NODE_ENV !== "production";
    console.error("cache: Redis не настроен", localDevelopment ? "— локальный dev-запрос пропущен" : "— production-запрос заблокирован");
    return localDevelopment;
  }
  try {
    const { success } = await ratelimit.limit(identifier);
    return success;
  } catch (err) {
    const localDevelopment = process.env.NODE_ENV !== "production";
    console.error("cache: rate limit не удался", err);
    return localDevelopment;
  }
}

/** Серверный суточный потолок дорогих операций. Не зависит от localStorage. */
export async function consumeDailyQuota(identifier: string, limit: number): Promise<boolean> {
  if (!redis) return process.env.NODE_ENV !== "production";
  const key = `echo:quota:${identifier}:${new Date().toISOString().slice(0, 10)}`;
  try {
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60 * 60 * 48);
    return count <= limit;
  } catch (err) {
    console.error("cache: quota не удалась, запрос заблокирован", err);
    return false;
  }
}
