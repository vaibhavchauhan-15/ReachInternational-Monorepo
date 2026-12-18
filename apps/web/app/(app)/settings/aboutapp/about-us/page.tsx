import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { AboutUsSettingsClient } from "@/components/settings/AboutUsSettingsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AboutUsSettingsPage() {
  await loadSettingsPageData();
  return <AboutUsSettingsClient />;
}
