import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { getCurrentUserOrNull } from "@/lib/dal";
import { CACHE_TAGS, TAGS } from "@/lib/cache";

export const dynamic = "force-dynamic";

/**
 * Route Handler to purge server cache tags and revalidate page routes.
 * Replaces direct Server Action imports in client components to eliminate
 * Turbopack client proxy chunk instantiation errors.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUserOrNull();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const { path, tag } = body as { path?: string; tag?: string };

    if (tag) {
      try {
        revalidateTag(tag, "max");
      } catch {
        // Ignore individual tag error
      }
    }

    if (path) {
      revalidatePath(path, "page");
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
          CACHE_TAGS.machineMeta
        );
      } else if (cleanPath.startsWith("/clients")) {
        tagsToRevalidate.push(
          TAGS.clients,
          TAGS.clientsList,
          TAGS.clientsKpis
        );
      } else if (cleanPath.startsWith("/users")) {
        tagsToRevalidate.push(
          CACHE_TAGS.users
        );
      } else if (cleanPath.startsWith("/operations")) {
        tagsToRevalidate.push(
          CACHE_TAGS.hourLogs,
          CACHE_TAGS.assignments,
          CACHE_TAGS.operationsLogs,
          CACHE_TAGS.operations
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
            revalidateTag(t, "max");
          } catch {
            // Ignore tag revalidation issues if individual tag is missing
          }
        }
      }
    }

    return NextResponse.json({ success: true, timestamp: Date.now() });
  } catch (error) {
    console.error("Failed to revalidate cache:", error);
    return NextResponse.json(
      { success: false, error: "Failed to revalidate cache" },
      { status: 500 }
    );
  }
}
