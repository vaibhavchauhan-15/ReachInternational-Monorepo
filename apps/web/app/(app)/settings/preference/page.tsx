import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { PreferencesSettingsClient } from "@/components/settings/PreferencesSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function PreferenceSettingsPage() {
  await loadSettingsPageData();
  return <PreferencesSettingsClient />;
}
