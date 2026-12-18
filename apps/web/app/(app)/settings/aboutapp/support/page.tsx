import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { SupportSettingsClient } from "@/components/settings/SupportSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SupportSettingsPage() {
  await loadSettingsPageData();
  return <SupportSettingsClient />;
}
