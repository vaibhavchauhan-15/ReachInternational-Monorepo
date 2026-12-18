import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { CookiesSettingsClient } from "@/components/settings/CookiesSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function CookiesSettingsPage() {
  await loadSettingsPageData();
  return <CookiesSettingsClient />;
}
