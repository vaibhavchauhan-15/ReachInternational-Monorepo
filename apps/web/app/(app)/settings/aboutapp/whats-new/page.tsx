import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { getAppVersion } from "@/lib/env/client";
import { WhatsNewSettingsClient } from "@/components/settings/WhatsNewSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function WhatsNewSettingsPage() {
  await loadSettingsPageData();
  return <WhatsNewSettingsClient appVersion={getAppVersion()} />;
}
