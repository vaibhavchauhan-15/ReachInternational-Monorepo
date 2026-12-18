import "server-only";
import { Redis, type RedisConfigNodejs } from "@upstash/redis";
import { getUpstashRedisConfig } from "@/lib/env/server";

let cachedRedisClient: Redis | null = null;

function resolveRedisCredentials(): { url: string; token: string } | null {
  const configured = getUpstashRedisConfig();
  if (configured) {
    return configured;
  }

  const kvUrl = process.env.KV_REST_API_URL?.trim();
  const kvToken = process.env.KV_REST_API_TOKEN?.trim();
  if (kvUrl && kvToken) {
    return { url: kvUrl, token: kvToken };
  }

  return null;
}

/**
 * Safe accessor for the singleton Upstash Redis client.
 * Returns `null` when `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`
 * (or `KV_REST_API_URL` / `KV_REST_API_TOKEN`) are not configured.
 */
export function tryGetRedisClient(
  config?: Omit<RedisConfigNodejs, "url" | "token">
): Redis | null {
  if (config) {
    const creds = resolveRedisCredentials();
    if (!creds) {
      return null;
    }
    return new Redis({
      url: creds.url,
      token: creds.token,
      ...config,
    });
  }

  if (cachedRedisClient) {
    return cachedRedisClient;
  }

  const creds = resolveRedisCredentials();
  if (!creds) {
    return null;
  }

  cachedRedisClient = new Redis({
    url: creds.url,
    token: creds.token,
  });
  return cachedRedisClient;
}

/**
 * Returns the singleton Upstash Redis client, throwing if credentials are missing.
 */
export function getRedisClient(): Redis {
  const client = tryGetRedisClient();
  if (!client) {
    throw new Error(
      "[ENV] UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are not configured."
    );
  }
  return client;
}

/**
 * Lazy singleton Upstash Redis client.
 * Defers credential checks until first command access so unconfigured builds
 * and local setups without Redis credentials do not warn or fail on import.
 */
export const redis: Redis = new Proxy(Object.create(Redis.prototype) as Redis, {
  get(_target, prop) {
    const client = getRedisClient();
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

export default redis;
