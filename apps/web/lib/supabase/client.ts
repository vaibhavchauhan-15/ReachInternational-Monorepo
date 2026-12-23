import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseUrl, getSupabasePublishableKey } from "@/lib/env/client";
import { createResilientSupabaseFetch } from "@reachinternational/utils";

const browserResilientFetch = createResilientSupabaseFetch({
  timeoutMs: 15_000,
  maxRetries: 2,
  logPrefix: "[SupabaseBrowser]",
});

let browserClient: ReturnType<typeof createBrowserClient> | null = null;

export function createSupabaseBrowserClient() {
  if (browserClient) return browserClient;

  browserClient = createBrowserClient(
    getSupabaseUrl(),
    getSupabasePublishableKey(),
    {
      global: {
        fetch: browserResilientFetch,
      },
    }
  );

  return browserClient;
}
