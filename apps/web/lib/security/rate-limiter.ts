import "server-only";
import { getUpstashRedisConfig } from "../env/server.ts";

/**
 * ReachInternational Edge & Server Rate Limiter (LPDoS & Brute-Force Safeguard)
 * Implements a sliding-window rate limiter protecting Next.js against Low-and-Slow DoS attacks.
 */

interface RateLimitRecord {
  timestamps: number[];
}

// In-memory sliding window store for Edge & Server evaluation
const rateLimitStore = new Map<string, RateLimitRecord>();
let hasWarnedMissingUpstash = false;

// Cleanup stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, record] of rateLimitStore.entries()) {
    record.timestamps = record.timestamps.filter((ts) => now - ts < 3600000);
    if (record.timestamps.length === 0) {
      rateLimitStore.delete(key);
    }
  }
}, 300000);

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
}

export const RATE_LIMIT_PROFILES = {
  AUTH_STRICT: { windowMs: 60000, maxRequests: 10 },    // Login / Signup / Password Reset (10 req/min)
  MUTATION_API: { windowMs: 60000, maxRequests: 60 },   // Server Actions & API POSTs (60 req/min)
  GENERAL_ROUTES: { windowMs: 60000, maxRequests: 300 }, // Standard Page Navigations (300 req/min for shared NAT)
  AUTHENTICATED_USER: { windowMs: 60000, maxRequests: 300 }, // User Session (300 req/min)
  PUBLIC_FORM: { windowMs: 10 * 60 * 1000, maxRequests: 10 }, // Public RFQ / equipment enquiries (10 req / 10 min)
  CAREERS_APPLY: { windowMs: 60 * 60 * 1000, maxRequests: 6 }, // Careers application submissions (6 req / 1 hr)
  SIGNUP_UPLOAD: { windowMs: 10 * 60 * 1000, maxRequests: 30 }, // Document staging uploads (30 req / 10 min)
  SIGNUP_SESSION: { windowMs: 60 * 60 * 1000, maxRequests: 10 }, // Staging session creation cap (10 sessions / 1 hr)
};

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

/**
 * Evaluates whether a client identifier (IP or User ID) exceeds rate limits for a given profile.
 */
export function checkRateLimit(
  identifier: string,
  profile: RateLimitConfig = RATE_LIMIT_PROFILES.GENERAL_ROUTES
): RateLimitResult {
  // In development and test environments, bypass rate limiting unless explicitly enabled for testing
  if (process.env.NODE_ENV !== "production" && process.env.ENABLE_RATE_LIMIT_IN_DEV !== "true") {
    return {
      success: true,
      limit: profile.maxRequests,
      remaining: profile.maxRequests,
      resetSeconds: 0,
    };
  }

  const now = Date.now();
  const key = `${identifier}`;

  let record = rateLimitStore.get(key);
  if (!record) {
    record = { timestamps: [] };
    rateLimitStore.set(key, record);
  }

  // Filter timestamps outside current sliding window
  record.timestamps = record.timestamps.filter((ts) => now - ts < profile.windowMs);

  const requestCount = record.timestamps.length;
  const success = requestCount < profile.maxRequests;

  if (success) {
    record.timestamps.push(now);
  }

  const oldestTimestamp = record.timestamps[0] || now;
  const resetSeconds = Math.max(1, Math.ceil((oldestTimestamp + profile.windowMs - now) / 1000));
  const remaining = Math.max(0, profile.maxRequests - record.timestamps.length);

  return {
    success,
    limit: profile.maxRequests,
    remaining,
    resetSeconds,
  };
}

/**
 * Asynchronously evaluates rate limits using distributed Upstash Redis if configured
 * (via UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN), or falls back to local in-memory store.
 */
export async function checkRateLimitAsync(
  identifier: string,
  profile: RateLimitConfig = RATE_LIMIT_PROFILES.GENERAL_ROUTES
): Promise<RateLimitResult> {
  // In development and test environments, bypass rate limiting unless explicitly enabled for testing
  if (process.env.NODE_ENV !== "production" && process.env.ENABLE_RATE_LIMIT_IN_DEV !== "true") {
    return {
      success: true,
      limit: profile.maxRequests,
      remaining: profile.maxRequests,
      resetSeconds: 0,
    };
  }

  const upstash = getUpstashRedisConfig();

  // SECURITY (F-05): Warn if distributed rate limiter is not configured in production.
  // In-memory Map resets on serverless cold starts and is not shared across instances.
  if (!upstash) {
    if (process.env.NODE_ENV === "production" && !hasWarnedMissingUpstash) {
      hasWarnedMissingUpstash = true;
      console.warn(
        "[RateLimiter] CRITICAL: UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are not configured. " +
        "Rate limiting is using in-memory store which is NOT effective in serverless/multi-instance deployments. " +
        "Configure Upstash Redis for production-grade distributed rate limiting."
      );
    }
    return checkRateLimit(identifier, profile);
  }

  try {
    const key = `ratelimit:${identifier}`;
    const now = Date.now();
    const windowStart = now - profile.windowMs;

    // Upstash REST Pipeline: prune expired, add current timestamp, count active, set TTL
    const response = await fetch(`${upstash.url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${upstash.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["ZREMRANGEBYSCORE", key, 0, windowStart],
        ["ZADD", key, now, `${now}-${Math.random()}`],
        ["ZCARD", key],
        ["EXPIRE", key, Math.ceil(profile.windowMs / 1000)],
      ]),
    });

    if (response.ok) {
      const results = (await response.json()) as Array<{ result?: unknown }>;
      const count = typeof results[2]?.result === "number" ? results[2].result : 1;
      const success = count <= profile.maxRequests;
      return {
        success,
        limit: profile.maxRequests,
        remaining: Math.max(0, profile.maxRequests - count),
        resetSeconds: Math.ceil(profile.windowMs / 1000),
      };
    }
  } catch (err) {
    console.warn("[RateLimiter] Distributed Upstash check failed, using in-memory store:", err);
  }

  return checkRateLimit(identifier, profile);
}

/**
 * Utility to extract client IP address from a ReadonlyHeaders object (Server Actions / RSC).
 * Prioritizes canonical proxy headers over client-controllable headers.
 */
export function getClientIpFromHeaders(headerList: { get(name: string): string | null }): string {
  const cfConnectingIp = headerList.get("cf-connecting-ip");
  if (cfConnectingIp && cfConnectingIp.trim().length > 0) {
    return cfConnectingIp.trim();
  }

  const realIp = headerList.get("x-real-ip");
  if (realIp && realIp.trim().length > 0) {
    return realIp.trim();
  }

  const trueClientIp = headerList.get("true-client-ip");
  if (trueClientIp && trueClientIp.trim().length > 0) {
    return trueClientIp.trim();
  }

  const xForwardedFor = requestForwardedFor(headerList);
  if (xForwardedFor) return xForwardedFor;

  return "127.0.0.1";
}

function requestForwardedFor(headerList: { get(name: string): string | null }): string | null {
  const xForwardedFor = headerList.get("x-forwarded-for");
  if (xForwardedFor) {
    const rawIps = xForwardedFor.split(",").map((ip) => ip.trim()).filter(Boolean);
    if (rawIps.length > 0) {
      const selectedIp = rawIps[rawIps.length - 1] || rawIps[0];
      if (selectedIp) return selectedIp;
    }
  }
  return null;
}

/**
 * Utility to extract client IP address from incoming request headers securely.
 * Prioritizes canonical proxy headers (Cloudflare cf-connecting-ip, x-real-ip)
 * over client-controllable headers to prevent header-rotation rate limit bypasses.
 */
export function getClientIp(request: Request): string {
  // 1. Next.js / Vercel Edge Runtime platform IP property
  const nextReqIp = (request as { ip?: string }).ip;
  if (nextReqIp && typeof nextReqIp === "string" && nextReqIp.trim().length > 0) {
    return nextReqIp.trim();
  }

  return getClientIpFromHeaders(request.headers);
}

