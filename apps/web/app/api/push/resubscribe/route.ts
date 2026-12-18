import { NextRequest } from 'next/server';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { noCacheJson, safeApiErrorResponse } from '@/lib/security/http';

export const dynamic = 'force-dynamic';

/**
 * Re-registers a changed/expired Web Push subscription for the authenticated
 * user. Called by the service worker on `pushsubscriptionchange` (which can
 * fire with no tab open) and by the page after re-subscribing. Endpoint
 * validation is enforced server-side inside `register_push_device` (SSRF
 * guard); this route adds schema validation and session binding on top.
 */

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(4096),
  keys: z.object({
    p256dh: z.string().min(10).max(512),
    auth: z.string().min(10).max(512),
  }),
  installationId: z.guid().optional(),
  vapidVersion: z.string().max(32).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return noCacheJson({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsed = subscriptionSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return noCacheJson({ error: 'Invalid subscription payload' }, { status: 400 });
    }

    const { endpoint, keys, installationId, vapidVersion } = parsed.data;

    const { error } = await supabase.rpc('register_push_device', {
      p_platform: 'web',
      p_token: endpoint,
      p_provider: 'webpush',
      p_web_keys: { p256dh: keys.p256dh, auth: keys.auth },
      p_installation_id: installationId ?? null,
      p_vapid_version: vapidVersion ?? null,
    });

    if (error) {
      const isClientData =
        error.message.includes('invalid_endpoint_host') ||
        error.message.includes('invalid_token_format');
      if (isClientData) {
        return noCacheJson(
          { error: 'Invalid push subscription endpoint or key format.' },
          { status: 400 }
        );
      }
      return safeApiErrorResponse(
        'PushResubscribe:register_push_device',
        error,
        'Failed to register push subscription.'
      );
    }

    return noCacheJson({ success: true });
  } catch (err) {
    return safeApiErrorResponse('PushResubscribe', err, 'Internal error');
  }
}
