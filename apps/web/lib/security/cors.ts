/**
 * Strict CORS origin allowlist shared across API routes and tests.
 * Intentionally free of `server-only` so unit test scripts can import it directly.
 */

const BASE_ALLOWED_ORIGIN_PATTERNS: readonly RegExp[] = [
  /^https:\/\/([a-z0-9-]+\.)?reachinternational\.co\.in$/i,
  /^https:\/\/(?:dashboard-)?reachinternational(?:-[a-z0-9-]+)?\.vercel\.app$/i,
];

const LOCAL_DEV_ORIGIN_PATTERNS: readonly RegExp[] = [
  /^https?:\/\/localhost(:\d+)?$/i,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/i,
];

export interface CorsOriginOptions {
  appUrl?: string | null;
  extraAllowedOrigins?: string | null;
  nodeEnv?: string | null;
}

function tryNormalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

export function isAllowedCorsOrigin(
  origin: string | null | undefined,
  options?: CorsOriginOptions
): boolean {
  const normalizedOrigin = tryNormalizeOrigin(origin);
  if (!normalizedOrigin) return false;

  const configuredAppUrl = tryNormalizeOrigin(
    options?.appUrl !== undefined ? options.appUrl : process.env.NEXT_PUBLIC_APP_URL
  );
  if (configuredAppUrl && normalizedOrigin === configuredAppUrl) {
    return true;
  }

  const rawExtra =
    options?.extraAllowedOrigins !== undefined
      ? options.extraAllowedOrigins
      : process.env.CORS_ALLOWED_ORIGINS;
  if (rawExtra) {
    const extras = rawExtra
      .split(",")
      .map((entry) => tryNormalizeOrigin(entry))
      .filter((entry): entry is string => Boolean(entry));
    if (extras.includes(normalizedOrigin)) {
      return true;
    }
  }

  if (BASE_ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(normalizedOrigin))) {
    return true;
  }

  const nodeEnv = options?.nodeEnv !== undefined ? options.nodeEnv : process.env.NODE_ENV;
  if (nodeEnv !== "production") {
    return LOCAL_DEV_ORIGIN_PATTERNS.some((pattern) => pattern.test(normalizedOrigin));
  }

  return false;
}

export interface BuildCorsHeadersOptions {
  methods?: string;
  headers?: string;
  exposeHeaders?: string;
}

export function buildCorsHeaders(
  request?: Request | null,
  options: BuildCorsHeadersOptions = {}
): Record<string, string> {
  const origin = request?.headers?.get("origin") || null;

  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": options.methods ?? "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      options.headers ?? "Content-Type, Authorization, X-Requested-With",
    Vary: "Origin",
  };

  if (options.exposeHeaders) {
    headers["Access-Control-Expose-Headers"] = options.exposeHeaders;
  }

  if (origin && isAllowedCorsOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
  }

  return headers;
}
