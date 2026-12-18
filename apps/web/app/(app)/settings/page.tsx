import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { getAppVersion } from "@/lib/env/client";
import { SettingsClient } from "@/components/settings/SettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SettingsPage() {
  const { user, profileDetail } = await loadSettingsPageData();
  const appVersion = getAppVersion();
  return (
    <SettingsClient
      user={user}
      profileDetail={profileDetail}
      appVersion={appVersion}
    />
  );
}
