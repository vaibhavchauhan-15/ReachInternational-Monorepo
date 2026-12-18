import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { AccountSettingsClient } from "@/components/settings/AccountSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AccountSettingsPage() {
  const { user, profileDetail } = await loadSettingsPageData();
  return <AccountSettingsClient user={user} profileDetail={profileDetail} />;
}
