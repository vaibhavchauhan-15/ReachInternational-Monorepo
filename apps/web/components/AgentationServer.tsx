import "server-only";

import React from "react";
import { AgentationWrapper } from "@/components/AgentationWrapper";
import { getAgentationEndpoint, isAgentationEnabled } from "@/lib/env/client";

const PROBE_TTL_MS = 5_000;
const PROBE_TIMEOUT_MS = 400;

interface ProbeCacheEntry {
  endpoint: string;
  available: boolean;
  checkedAt: number;
}

interface ProbeInFlightEntry {
  endpoint: string;
  promise: Promise<boolean>;
}

const globalForAgentation = globalThis as typeof globalThis & {
  __reachAgentationProbeCache?: ProbeCacheEntry;
  __reachAgentationProbeInFlight?: ProbeInFlightEntry;
};

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "[::1]"
  );
}

function parseHttpEndpoint(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.origin || parsed.origin === "null") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function isLoopbackAgentationReachable(endpoint: string): Promise<boolean> {
  const now = Date.now();
  const cached = globalForAgentation.__reachAgentationProbeCache;
  if (
    cached &&
    cached.endpoint === endpoint &&
    now - cached.checkedAt < PROBE_TTL_MS
  ) {
    return cached.available;
  }

  const inFlight = globalForAgentation.__reachAgentationProbeInFlight;
  if (inFlight && inFlight.endpoint === endpoint) {
    return inFlight.promise;
  }

  const promise = (async () => {
    try {
      const response = await fetch(`${endpoint}/health`, {
        method: "GET",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      return response.ok;
    } catch {
      return false;
    }
  })()
    .then((available) => {
      globalForAgentation.__reachAgentationProbeCache = {
        endpoint,
        available,
        checkedAt: Date.now(),
      };
      return available;
    })
    .finally(() => {
      if (globalForAgentation.__reachAgentationProbeInFlight?.endpoint === endpoint) {
        globalForAgentation.__reachAgentationProbeInFlight = undefined;
      }
    });

  globalForAgentation.__reachAgentationProbeInFlight = { endpoint, promise };
  return promise;
}

/**
 * Server Component wrapper that checks whether a configured local Agentation
 * sync server is reachable in development before passing `endpoint` to the
 * client toolbar. Prevents CSP violations, ERR_CONNECTION_REFUSED console
 * errors, and failed session/health polling when `pnpm agentation:mcp` is offline.
 */
export async function AgentationServer() {
  if (!isAgentationEnabled()) {
    return null;
  }

  const rawEndpoint = process.env.NEXT_PUBLIC_AGENTATION_ENDPOINT?.trim();
  const candidate = rawEndpoint ? getAgentationEndpoint() : "http://localhost:4747";
  const parsed = parseHttpEndpoint(candidate);

  if (!parsed) {
    return <AgentationWrapper />;
  }

  // Never pass loopback sync endpoints or perform server-side probes outside development.
  // Production CSP intentionally omits localhost origins to preserve strict connect-src.
  if (process.env.NODE_ENV !== "development") {
    if (!rawEndpoint || isLoopbackHost(parsed.hostname) || parsed.protocol !== "https:") {
      return <AgentationWrapper />;
    }
    return <AgentationWrapper endpoint={candidate} />;
  }

  if (!isLoopbackHost(parsed.hostname)) {
    return <AgentationWrapper endpoint={candidate} />;
  }

  const reachable = await isLoopbackAgentationReachable(candidate);
  return <AgentationWrapper endpoint={reachable ? candidate : undefined} />;
}
