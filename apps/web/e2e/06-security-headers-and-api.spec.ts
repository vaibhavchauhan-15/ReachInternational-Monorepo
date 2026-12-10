import { test, expect } from "@playwright/test";

const PROTECTED_API_ENDPOINTS: ReadonlyArray<{
  method: "GET" | "POST";
  path: string;
}> = [
  { method: "POST", path: "/api/users" },
  { method: "POST", path: "/api/notify/dispatch" },
  { method: "GET", path: "/api/approvals" },
  { method: "GET", path: "/api/approvals/counts" },
  { method: "GET", path: "/api/documents/my-documents" },
  { method: "GET", path: "/api/operations/export" },
];

test.describe("06 — Security Headers, Auth Boundaries & Zero Secret Exposure", () => {
  test("public pages enforce strict CSP, HSTS, X-Frame-Options, and nosniff headers", async ({
    request,
  }) => {
    for (const path of ["/", "/login"]) {
      const res = await request.get(path);
      expect(res.status()).toBe(200);
      const headers = res.headers();

      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(headers["strict-transport-security"]).toContain("max-age=");
      expect(headers["permissions-policy"]).toContain("camera=()");

      const csp = headers["content-security-policy"] || "";
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'self'");
    }
  });

  test("unauthenticated API endpoints deny access (401/403) and reject spoofed internal headers", async ({
    request,
  }) => {
    for (const endpoint of PROTECTED_API_ENDPOINTS) {
      const res = await request.fetch(endpoint.path, {
        method: endpoint.method,
        maxRedirects: 0,
        headers: {
          "content-type": "application/json",
          "x-internal-user-id": "00000000-0000-0000-0000-000000000001",
          "x-internal-user-role": "super_admin",
        },
        data: endpoint.method === "POST" ? {} : undefined,
      });
      expect(
        [302, 307, 401, 403].includes(res.status()),
        `Endpoint ${endpoint.method} ${endpoint.path} returned unexpected status ${res.status()} with spoofed headers`
      ).toBe(true);
    }
  });

  test("API CORS rejects untrusted external origins", async ({ request }) => {
    const res = await request.fetch("/api/users", {
      method: "OPTIONS",
      headers: {
        Origin: "https://attacker.evil.example",
        "Access-Control-Request-Method": "POST",
      },
    });
    const allowOrigin = res.headers()["access-control-allow-origin"];
    expect(allowOrigin).not.toBe("https://attacker.evil.example");
    expect(allowOrigin).not.toBe("*");
  });

  test("public HTML and health JSON contain zero server secret patterns", async ({
    request,
  }) => {
    for (const path of ["/", "/login", "/api/health"]) {
      const res = await request.get(path);
      const body = await res.text();
      expect(body).not.toContain("SUPABASE_SECRET_KEY");
      expect(body).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(body).not.toMatch(/\bsbp_[a-f0-9]{20,}\b/);
    }
  });
});
