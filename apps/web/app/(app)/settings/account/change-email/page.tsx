import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { ChangeEmailClient } from "@/components/settings/ChangeEmailClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function ChangeEmailSettingsPage() {
  const { user } = await loadSettingsPageData();
  return <ChangeEmailClient currentEmail={user.email || ""} />;
}
