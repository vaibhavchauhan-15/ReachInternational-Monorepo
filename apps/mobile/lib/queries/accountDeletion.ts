import type { SupabaseClient } from '@supabase/supabase-js';

export interface CancelAccountDeletionResult {
  success: boolean;
  error?: string;
}

/**
 * Cancels a user's own pending account deletion request across direct and fallback tables.
 * Refuses to transition non-pending (approved/rejected/cancelled) rows.
 */
export async function cancelPendingAccountDeletionRequest(
  client: Pick<SupabaseClient, 'from'>,
  requestId: string,
  userId?: string | null
): Promise<CancelAccountDeletionResult> {
  if (!requestId) {
    return { success: false, error: 'Missing account deletion request ID.' };
  }

  const now = new Date().toISOString();

  let directQuery = client
    .from('account_deletion_requests')
    .update({ status: 'cancelled', updated_at: now })
    .eq('id', requestId)
    .eq('status', 'pending');
  if (userId) {
    directQuery = directQuery.eq('user_id', userId);
  }
  const { data: directRows, error: directErr } = await directQuery.select('id');
  if (directErr) {
    return { success: false, error: directErr.message || 'Failed to withdraw deletion request.' };
  }

  let fallbackQuery = client
    .from('profile_change_requests')
    .update({ status: 'cancelled', updated_at: now })
    .eq('id', requestId)
    .eq('status', 'pending');
  if (userId) {
    fallbackQuery = fallbackQuery.eq('user_id', userId);
  }
  const { data: fallbackRows, error: fallbackErr } = await fallbackQuery.select('id');
  if (fallbackErr) {
    return { success: false, error: fallbackErr.message || 'Failed to withdraw deletion request.' };
  }

  const updatedCount = (directRows?.length ?? 0) + (fallbackRows?.length ?? 0);
  if (updatedCount === 0) {
    return {
      success: false,
      error: 'Only pending account deletion requests can be withdrawn.',
    };
  }

  return { success: true };
}
