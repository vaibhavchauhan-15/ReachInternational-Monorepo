import {
  loadNotificationPreferences,
  loadSettingsPageData,
} from "@/lib/settings/load-settings-page";
import { NotificationSettingsClient } from "@/components/settings/NotificationSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function NotificationSettingsPage() {
  const { user } = await loadSettingsPageData();
  const initialPreferences = await loadNotificationPreferences(user.id);

  return (
    <NotificationSettingsClient
      initialPreferences={initialPreferences}
      userRole={user.role}
    />
  );
}
