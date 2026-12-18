import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { FontSizeSettingsClient } from "@/components/settings/FontSizeSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function FontSizeSettingsPage() {
  await loadSettingsPageData();
  return <FontSizeSettingsClient />;
}
