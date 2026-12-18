import { z } from 'zod';
import { assertBearer } from '@/lib/notifications/auth';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { noCacheJson, safeApiErrorResponse } from '@/lib/security/http';

export const runtime = 'nodejs';

const testSendSchema = z.object({
  userId: z.string().uuid(),
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().trim().min(1).max(1000).optional(),
  priority: z.enum(['low', 'normal', 'high', 'critical']).optional(),
  category: z.string().trim().min(1).max(64).optional(),
});

export async function POST(req: Request) {
  try {
    const notifySecret = process.env.NOTIFY_SECRET;
    if (!notifySecret) {
      return noCacheJson(
        { error: 'Server misconfigured: missing NOTIFY_SECRET' },
        { status: 500 }
      );
    }

    assertBearer(req, notifySecret);
  } catch (authError: unknown) {
    console.warn('[NotifyTestSend] Auth rejected:', authError);
    return noCacheJson(
      { error: 'Unauthorized' },
      { status: 401 }
    );
  }

  const rawBody = await req.json().catch(() => null);
  const parsed = testSendSchema.safeParse(rawBody);
  if (!parsed.success) {
    return noCacheJson(
      { error: parsed.error.issues[0]?.message || 'Invalid test-send payload' },
      { status: 400 }
    );
  }

  const { userId, title, body, priority, category } = parsed.data;
  const admin = createSupabaseAdminClient();

  const { data: notifId, error: enqErr } = await admin.rpc('enqueue_notification', {
    p_user_id: userId,
    p_category: category || 'general_updates',
    p_priority: priority || 'normal',
    p_title: title || 'Test Notification',
    p_body: body || 'ReachInternational notification pipeline test successful.',
    p_deep_link: '/dashboard',
    p_dedupe_key: `test_manual_${userId}_${Date.now()}`,
    p_push: true,
  });

  if (enqErr) {
    return safeApiErrorResponse(
      'NotifyTestSend:enqueue_notification',
      enqErr,
      'Failed to queue test notification.'
    );
  }

  return noCacheJson({
    success: true,
    notificationId: notifId,
    message: 'Test notification queued successfully.',
  });
}
