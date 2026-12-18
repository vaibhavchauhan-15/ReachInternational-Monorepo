"use server";

import { revalidateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { verifySession } from "@/lib/dal";
import { TAGS } from "@/lib/cache/tags";
import {
  NotificationListQuerySchema,
  NotificationMarkReadSchema,
  NotificationMarkAllReadSchema,
  NotificationPreferencesSchema,
  type NotificationListQueryInput,
  type NotificationMarkReadInput,
  type NotificationMarkAllReadInput,
  type NotificationPreferencesInput,
} from "@reachinternational/validation";
import type { NotificationListResult, NotificationItem } from "@reachinternational/types";
import { sanitizeUserErrorMessage } from "@reachinternational/utils";

export interface NotificationActionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

/**
 * Fetch next page of notifications via Server Action for client infinite scroll.
 */
export async function getNotificationsAction(
  input?: NotificationListQueryInput
): Promise<NotificationActionResult<NotificationListResult>> {
  try {
    const session = await verifySession();
    if (!session?.isAuth || !session.userId) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = NotificationListQuerySchema.parse(input || {});
    const supabase = await createSupabaseServerClient();

    // 1. Fetch items via RPC (returns exact unread_count and total_count in a single round-trip)
    const { data: rpcData, error: rpcError } = await supabase.rpc("notification_list", {
      p_cursor_created_at: parsed.cursor_created_at ?? null,
      p_cursor_id: parsed.cursor_id ?? null,
      p_limit: parsed.limit,
      p_filter: parsed.filter,
    });

    if (rpcError) {
      return { success: false, error: rpcError.message };
    }

    const rawResult = (rpcData as any) ?? {};
    let items = (rawResult.items as NotificationItem[]) ?? [];
    let nextCursor = rawResult.next_cursor ?? null;
    let hasMore = Boolean(rawResult.has_more);
    let unreadCount = typeof rawResult.unread_count === "number" ? rawResult.unread_count : 0;
    let totalCount = typeof rawResult.total_count === "number" ? rawResult.total_count : items.length;

    // 2. Resilient fallback: in case RPC returned 0 items but table has data
    if (items.length === 0 && !parsed.cursor_created_at && (parsed.filter === "unread" ? unreadCount : totalCount) > 0) {
      let query = supabase
        .from("notifications")
        .select(
          "id, title, message, body, category, priority, severity, is_read, read_at, created_at, route_key, route_params, deep_link, metadata"
        )
        .eq("user_id", session.userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(parsed.limit + 1);

      if (parsed.filter === "unread") {
        query = query.is("read_at", null);
      }

      const { data: directItems, error: directErr } = await query;

      if (!directErr && directItems && directItems.length > 0) {
        hasMore = directItems.length > parsed.limit;
        const sliced = hasMore ? directItems.slice(0, parsed.limit) : directItems;
        items = sliced.map((item: any) => ({
          id: item.id,
          title: item.title,
          body: item.body || item.message || "",
          category: item.category,
          priority: item.priority || "normal",
          severity: item.severity || "info",
          is_read: Boolean(item.read_at) || Boolean(item.is_read),
          read_at: item.read_at,
          created_at: item.created_at,
          route_key: item.route_key,
          route_params: item.route_params || {},
          deep_link: item.deep_link,
          metadata: item.metadata || {},
        }));

        if (hasMore && sliced.length > 0) {
          const lastItem = sliced[sliced.length - 1];
          nextCursor = {
            created_at: lastItem.created_at,
            id: lastItem.id,
          };
        } else {
          nextCursor = null;
        }
      }
    }

    const result: NotificationListResult = {
      items,
      next_cursor: nextCursor,
      has_more: hasMore,
      unread_count: unreadCount,
      total_count: totalCount,
    };

    return { success: true, data: result };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to load notifications";
    return { success: false, error: sanitizeUserErrorMessage(message) };
  }
}

/**
 * Mark specified notification IDs as read.
 * Enforces recipient ownership in SQL and caps array size to 100.
 */
export async function markNotificationsReadAction(
  input: NotificationMarkReadInput
): Promise<NotificationActionResult<{ updated_count: number }>> {
  try {
    const session = await verifySession();
    if (!session?.isAuth) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = NotificationMarkReadSchema.parse(input);
    const supabase = await createSupabaseServerClient();

    const { data, error } = await supabase.rpc("notification_mark_read", {
      p_ids: parsed.notification_ids,
    });

    if (error) {
      return { success: false, error: sanitizeUserErrorMessage(error.message) };
    }

    // Revalidate notification cache tags
    try {
      revalidateTag(TAGS.notifications, "max");
      if (session.userId) {
        revalidateTag(TAGS.notificationList(session.userId), "max");
        revalidateTag(TAGS.notificationUnreadCount(session.userId), "max");
      }
    } catch {
      // ignore revalidation error outside request context
    }

    const count = (data as { updated_count?: number })?.updated_count ?? 0;
    return { success: true, data: { updated_count: count } };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to mark notifications read";
    return { success: false, error: sanitizeUserErrorMessage(message) };
  }
}

/**
 * Mark all notifications as read up to an optional cursor cutoff.
 */
export async function markAllNotificationsReadAction(
  input?: NotificationMarkAllReadInput
): Promise<NotificationActionResult<{ updated_count: number }>> {
  try {
    const session = await verifySession();
    if (!session?.isAuth) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = NotificationMarkAllReadSchema.parse(input || {});
    const supabase = await createSupabaseServerClient();

    const { data, error } = await supabase.rpc("notification_mark_all_read", {
      p_before_cursor: parsed.before_cursor ?? null,
    });

    if (error) {
      return { success: false, error: sanitizeUserErrorMessage(error.message) };
    }

    try {
      revalidateTag(TAGS.notifications, "max");
      if (session.userId) {
        revalidateTag(TAGS.notificationList(session.userId), "max");
        revalidateTag(TAGS.notificationUnreadCount(session.userId), "max");
      }
    } catch {
      // ignore revalidation error outside request context
    }

    const count = (data as { updated_count?: number })?.updated_count ?? 0;
    return { success: true, data: { updated_count: count } };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to mark all read";
    return { success: false, error: sanitizeUserErrorMessage(message) };
  }
}

/**
 * Delete specified notification IDs.
 * Enforces recipient ownership in SQL and caps array size to 100.
 */
export async function deleteNotificationAction(
  input: { notification_ids: string[] }
): Promise<NotificationActionResult<{ deleted_count: number }>> {
  try {
    const session = await verifySession();
    if (!session?.isAuth) {
      return { success: false, error: "Unauthorized" };
    }

    if (!Array.isArray(input.notification_ids) || input.notification_ids.length === 0) {
      return { success: false, error: "At least one notification ID is required" };
    }

    const supabase = await createSupabaseServerClient();

    const { data, error } = await supabase.rpc("notification_delete", {
      p_notification_ids: input.notification_ids,
    });

    if (error) {
      return { success: false, error: sanitizeUserErrorMessage(error.message) };
    }

    // Revalidate notification cache tags
    try {
      revalidateTag(TAGS.notifications, "max");
      if (session.userId) {
        revalidateTag(TAGS.notificationList(session.userId), "max");
        revalidateTag(TAGS.notificationUnreadCount(session.userId), "max");
      }
    } catch {
      // ignore revalidation error outside request context
    }

    const count = typeof data === "number" ? data : 0;
    return { success: true, data: { deleted_count: count } };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to delete notification";
    return { success: false, error: sanitizeUserErrorMessage(message) };
  }
}

/**
 * Persist notification preference toggles for the signed-in user.
 * Security alerts remain critical & un-suppressible at the SQL enqueue layer.
 */
export async function updateNotificationPreferencesAction(
  input: NotificationPreferencesInput
): Promise<NotificationActionResult<NotificationPreferencesInput>> {
  try {
    const session = await verifySession();
    if (!session?.isAuth || !session.userId) {
      return { success: false, error: "Unauthorized" };
    }

    const parsed = NotificationPreferencesSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid notification preferences payload",
      };
    }

    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from("user_notification_preferences").upsert(
      {
        user_id: session.userId,
        push_enabled: parsed.data.pushEnabled,
        shift_reminders: parsed.data.shiftReminders,
        breakdown_alerts: parsed.data.breakdownAlerts,
        assignment_alerts: parsed.data.assignmentAlerts,
        admin_alerts: parsed.data.adminAlerts,
        payroll_alerts: parsed.data.payrollAlerts,
        quiet_hours_enabled: parsed.data.quietHoursEnabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );

    if (error) {
      return { success: false, error: sanitizeUserErrorMessage(error.message) };
    }

    try {
      revalidateTag(TAGS.settings, "max");
    } catch {
      // ignore revalidation error outside request context
    }

    return { success: true, data: parsed.data };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to update notification preferences";
    return { success: false, error: sanitizeUserErrorMessage(message) };
  }
}
