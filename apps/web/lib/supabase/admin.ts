import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createResilientSupabaseFetch } from "@reachinternational/utils";
import { getSupabaseUrl } from "../env/client.ts";
import { getSupabaseSecretKey, hasSupabaseSecretKey } from "../env/server.ts";

const adminResilientFetch = createResilientSupabaseFetch({
  timeoutMs: 15_000,
  maxRetries: 2,
  logPrefix: "[SupabaseAdmin]",
});

/**
 * Admin Supabase client using the service role key.
 * Bypasses Row Level Security — use ONLY on the server for
 * privileged operations (cron, queue workers, system tasks).
 * NEVER import this in client components.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  const supabaseUrl = getSupabaseUrl();
  const secretKey = getSupabaseSecretKey();

  return createClient(supabaseUrl, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      fetch: adminResilientFetch,
    },
  });
}

/**
 * Safe accessor for admin client. Returns null if SUPABASE_SECRET_KEY is missing.
 */
export function tryCreateSupabaseAdminClient(): SupabaseClient | null {
  if (!hasSupabaseSecretKey()) return null;
  try {
    return createSupabaseAdminClient();
  } catch {
    return null;
  }
}