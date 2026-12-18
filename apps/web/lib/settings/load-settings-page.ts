import "server-only";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/dal";
import { getUserDetail } from "@/lib/data/users";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface NotificationPreferencesData {
  pushEnabled: boolean;
  shiftReminders: boolean;
  breakdownAlerts: boolean;
  assignmentAlerts: boolean;
  adminAlerts: boolean;
  payrollAlerts: boolean;
  quietHoursEnabled: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferencesData = {
  pushEnabled: true,
  shiftReminders: true,
  breakdownAlerts: true,
  assignmentAlerts: true,
  adminAlerts: true,
  payrollAlerts: true,
  quietHoursEnabled: false,
};

/**
 * Shared server-side loader for /settings and all /settings/* deep-link routes.
 * Avoids redundant sequential verifySession() + getCurrentUser() roundtrips.
 */
export async function loadSettingsPageData() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  const profileDetail = await getUserDetail(user.id);
  return { user, profileDetail };
}

/**
 * Loads notification preferences server-side for instant hydration on /settings/notification.
 */
export async function loadNotificationPreferences(
  userId: string
): Promise<NotificationPreferencesData> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("user_notification_preferences")
      .select(
        "push_enabled, shift_reminders, breakdown_alerts, assignment_alerts, admin_alerts, payroll_alerts, quiet_hours_enabled"
      )
      .eq("user_id", userId)
      .maybeSingle();

    if (error || !data) {
      return DEFAULT_NOTIFICATION_PREFERENCES;
    }

    return {
      pushEnabled: data.push_enabled ?? true,
      shiftReminders: data.shift_reminders ?? true,
      breakdownAlerts: data.breakdown_alerts ?? true,
      assignmentAlerts: data.assignment_alerts ?? true,
      adminAlerts: data.admin_alerts ?? true,
      payrollAlerts: data.payroll_alerts ?? true,
      quietHoursEnabled: data.quiet_hours_enabled ?? false,
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}
