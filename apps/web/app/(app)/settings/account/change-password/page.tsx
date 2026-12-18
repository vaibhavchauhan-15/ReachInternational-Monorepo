import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { ChangePasswordClient } from "@/components/settings/ChangePasswordClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function ChangePasswordSettingsPage() {
  await loadSettingsPageData();
  return <ChangePasswordClient />;
}
