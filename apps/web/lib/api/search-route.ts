import "server-only";
import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/dal";
import { noCacheJson, safeApiErrorResponse } from "@/lib/security/http";
import {
  checkRateLimitAsync,
  getClientIp,
  RATE_LIMIT_PROFILES,
} from "@/lib/security/rate-limiter";
import type { User } from "@/lib/types/database";

export interface SearchApiContext {
  request: NextRequest;
  user: User;
}

/**
 * Shared guard for fast abortable GET search endpoints (`/api/search/*`, `/api/operations/monitor`):
 * - Authenticates active SSR session via DAL (`getCurrentUser`)
 * - Enforces domain role / capability authorization predicate
 * - Applies sliding-window rate limiting (`AUTHENTICATED_USER`)
 * - Returns normalized JSON with `no-store` cache headers
 */
export async function withSearchApiGuard(
  request: NextRequest,
  logTag: string,
  authorize: (user: User) => boolean | Promise<boolean>,
  handler: (ctx: SearchApiContext) => Promise<unknown>
) {
  try {
    const user = await getCurrentUser();
    if (!user || user.status !== "active") {
      return noCacheJson({ error: "Unauthorized" }, { status: 401 });
    }

    const allowed = await authorize(user);
    if (!allowed) {
      return noCacheJson({ error: "Forbidden" }, { status: 403 });
    }

    const ip = getClientIp(request);
    const rl = await checkRateLimitAsync(
      `${ip}:search:${user.id}`,
      RATE_LIMIT_PROFILES.AUTHENTICATED_USER
    );
    if (!rl.success) {
      return noCacheJson(
        { error: "Too many search requests. Please pause briefly." },
        { status: 429 }
      );
    }

    const payload = await handler({ request, user });
    return noCacheJson(payload, { status: 200 });
  } catch (err) {
    return safeApiErrorResponse(logTag, err, "Search request failed.");
  }
}
