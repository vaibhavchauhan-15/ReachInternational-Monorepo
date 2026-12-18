import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { getAppVersion } from "@/lib/env/client";
import { AppInfoSettingsClient } from "@/components/settings/AppInfoSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AppInfoSettingsPage() {
  await loadSettingsPageData();
  return <AppInfoSettingsClient appVersion={getAppVersion()} />;
}
