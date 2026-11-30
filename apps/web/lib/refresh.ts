/**
 * Client-side utility for purging server cache tags and revalidating routes.
 * Calls the /api/refresh Route Handler instead of importing Server Actions
 * directly into client components, eliminating Turbopack client proxy chunk
 * instantiation issues ("module factory is not available").
 */
export async function triggerClientRefresh(
  path?: string,
  tag?: string
): Promise<{ success: boolean; timestamp?: number; error?: string }> {
  try {
    const res = await fetch("/api/refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ path, tag }),
    });

    if (!res.ok) {
      return { success: false, error: `HTTP ${res.status}` };
    }

    return await res.json();
  } catch (error) {
    console.error("[triggerClientRefresh] Failed to call /api/refresh:", error);
    return { success: false, error: "Network error" };
  }
}
