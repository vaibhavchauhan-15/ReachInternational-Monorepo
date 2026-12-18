import { type NextRequest } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { getCurrentUserOrNull } from "@/lib/dal";
import { CACHE_TAGS, TAGS } from "@/lib/cache";
import { noCacheJson } from "@/lib/security/http";

export const dynamic = "force-dynamic";

const ALLOWED_STATIC_REFRESH_TAGS = new Set<string>(
  [...(Object.values(CACHE_TAGS) as unknown[]), ...(Object.values(TAGS) as unknown[])].filter(
    (val): val is string => typeof val === "string"
  )
);

const PARAMETERIZED_REFRESH_TAG_REGEX =
  /^(?:machines:branch|machine|clients:branch|client|client-sites|vendors:branch|vendor|inventory:branch|employees:branch|dashboard:(?:user|super_admin|admin|manager|supervisor|hr|operator)|machine-services|machine-complaints|purchase-orders:branch|challans:branch|documents:branch|hour-logs:(?:machine|operator)|assignment:(?:operator|machine)|operations:(?:log-detail|assignment-detail|client|machine|operator)|attendance:(?:summary|detail)|careers:job|hiring:(?:job|application)|approvals):[a-z0-9:_-]+$/i;

function isAllowedRefreshTag(tag: string): boolean {
  return ALLOWED_STATIC_REFRESH_TAGS.has(tag) || PARAMETERIZED_REFRESH_TAG_REGEX.test(tag);
}

const ALLOWED_REFRESH_PATH_PREFIXES = [
  "/",
  "/dashboard",
  "/machines",
  "/clients",
  "/users",
  "/operations",
  "/running-logs",
  "/approvals",
  "/attendance",
  "/payroll",
  "/hiring",
  "/marketing",
  "/admin",
  "/audit",
  "/settings",
  "/profile",
  "/onboarding",
] as const;

function isValidRefreshPath(rawPath: string): boolean {
  if (!rawPath.startsWith("/") || rawPath.startsWith("//") || rawPath.includes("..") || rawPath.includes("\\")) {
    return false;
  }
  const cleanPath = rawPath.toLowerCase().split("?")[0];
  return ALLOWED_REFRESH_PATH_PREFIXES.some((prefix) =>
    prefix === "/"
      ? cleanPath === "/"
      : cleanPath === prefix || cleanPath.startsWith(`${prefix}/`)
  );
}

/**
 * Route Handler to purge server cache tags and revalidate page routes.
 * Replaces direct Server Action imports in client components to eliminate
 * Turbopack client proxy chunk instantiation errors.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUserOrNull();
    if (!user) {
      return noCacheJson({ error: "Unauthorized" }, { status: 401 });
    }
    if (user.status !== "active") {
      return noCacheJson({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const { path, tag } = body as { path?: string; tag?: string };

    if (tag !== undefined) {
      if (typeof tag !== "string" || !isAllowedRefreshTag(tag)) {
        return noCacheJson({ error: "Invalid cache tag" }, { status: 400 });
      }
      try {
        revalidateTag(tag, { expire: 0 });
      } catch {
        // Ignore individual tag error
      }
    }

    if (path !== undefined) {
      if (typeof path !== "string" || !isValidRefreshPath(path)) {
        return noCacheJson({ error: "Invalid refresh path" }, { status: 400 });
      }
      revalidatePath(path.split("?")[0], "page");
    }

    // Revalidate domain cache tags scoped to the current route domain
    if (path) {
      const cleanPath = path.toLowerCase().split("?")[0];
      const tagsToRevalidate: (string | undefined)[] = [];

      if (cleanPath.startsWith("/machines")) {
        tagsToRevalidate.push(
          CACHE_TAGS.machines,
          CACHE_TAGS.machinesList,
          CACHE_TAGS.machinesKpis,
          CACHE_TAGS.machineMeta,
          CACHE_TAGS.dashboard,
          CACHE_TAGS.dashboardKpis
        );
      } else if (cleanPath.startsWith("/clients")) {
        tagsToRevalidate.push(
          TAGS.clients,
          TAGS.clientsList,
          TAGS.clientsKpis,
          TAGS.dashboard,
          TAGS.dashboardKpis
        );
      } else if (cleanPath.startsWith("/users")) {
        tagsToRevalidate.push(
          CACHE_TAGS.users,
          CACHE_TAGS.dashboard,
          CACHE_TAGS.dashboardKpis
        );
      } else if (cleanPath.startsWith("/operations") || cleanPath.startsWith("/running-logs")) {
        tagsToRevalidate.push(
          CACHE_TAGS.hourLogs,
          CACHE_TAGS.assignments,
          CACHE_TAGS.operationsLogs,
          CACHE_TAGS.operations,
          TAGS.todayShiftMonitor,
          CACHE_TAGS.dashboard,
          CACHE_TAGS.dashboardKpis
        );
      } else if (cleanPath.startsWith("/payroll") || cleanPath.startsWith("/attendance")) {
        tagsToRevalidate.push(
          CACHE_TAGS.users,
          CACHE_TAGS.attendance,
          CACHE_TAGS.dashboard,
          CACHE_TAGS.dashboardKpis
        );
      } else if (cleanPath.startsWith("/hiring")) {
        tagsToRevalidate.push(
          TAGS.hiringList,
          TAGS.hiringKpis,
          TAGS.hiringApplications,
          TAGS.dashboard,
          TAGS.dashboardCharts
        );
      } else if (cleanPath.startsWith("/approvals")) {
        tagsToRevalidate.push(
          TAGS.approvals,
          TAGS.approvalsList,
          TAGS.approvalsCounts,
          TAGS.dashboard,
          TAGS.dashboardKpis
        );
      } else if (cleanPath === "/" || cleanPath.startsWith("/dashboard")) {
        tagsToRevalidate.push(
          CACHE_TAGS.dashboard,
          CACHE_TAGS.dashboardKpis,
          CACHE_TAGS.dashboardCharts,
          CACHE_TAGS.dashboardDueLists,
          CACHE_TAGS.dashboardActivity
        );
      }

      for (const t of tagsToRevalidate) {
        if (t) {
          try {
            revalidateTag(t, { expire: 0 });
          } catch {
            // Ignore tag revalidation issues if individual tag is missing
          }
        }
      }
    }

    return noCacheJson({ success: true, timestamp: Date.now() });
  } catch (error) {
    console.error("Failed to revalidate cache:", error);
    return noCacheJson(
      { success: false, error: "Failed to revalidate cache" },
      { status: 500 }
    );
  }
}
