import { MetadataRoute } from "next";
import { getAppUrl } from "@/lib/env/client";

export default function robots(): MetadataRoute.Robots {
  let baseUrl = "https://www.reachinternational.co.in";
  try {
    baseUrl = getAppUrl();
  } catch {
    // fallback to production domain
  }

  const disallowedAppRoutes = [
    "/api/",
    "/careers/apply/success",
    "/hiring",
    "/dashboard",
    "/machines",
    "/operations",
    "/running-logs",
    "/clients",
    "/payroll",
    "/users",
    "/approvals",
    "/audit",
    "/marketing",
    "/admin",
    "/rfq",
    "/profile",
    "/notifications",
    "/settings",
    "/attendance",
    "/onboarding",
  ];

  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/about",
          "/about/",
          "/services",
          "/services/",
          "/equipment",
          "/equipment/",
          "/contact",
          "/contact/",
          "/careers",
          "/careers/",
          "/request-a-quote",
          "/download-app",
          "/login",
          "/privacy",
          "/terms",
          "/account-deletion-guide",
          "/delete-account",
        ],
        disallow: disallowedAppRoutes,
      },
      {
        // Dedicated directives for AI Agent crawlers & LLMs (Perplexity, OpenAI, Anthropic, Apple)
        userAgent: [
          "GPTBot",
          "OAI-SearchBot",
          "ChatGPT-User",
          "ClaudeBot",
          "Claude-Web",
          "PerplexityBot",
          "Applebot",
          "Applebot-Extended",
          "Google-Extended",
          "Amazonbot",
        ],
        allow: [
          "/",
          "/about",
          "/about/",
          "/services",
          "/services/",
          "/equipment",
          "/equipment/",
          "/contact",
          "/contact/",
          "/careers",
          "/careers/",
          "/request-a-quote",
          "/download-app",
          "/privacy",
          "/terms",
          "/llms.txt",
        ],
        disallow: disallowedAppRoutes,
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
