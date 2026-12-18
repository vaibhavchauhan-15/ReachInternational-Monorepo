import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { getAppVersion } from "@/lib/env/client";
import { AboutSettingsClient } from "@/components/settings/AboutSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AboutSettingsPage() {
  await loadSettingsPageData();
  return <AboutSettingsClient appVersion={getAppVersion()} />;
}
