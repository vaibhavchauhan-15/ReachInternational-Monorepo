import { loadSettingsPageData } from "@/lib/settings/load-settings-page";
import { AccountForgotPasswordClient } from "@/components/settings/AccountForgotPasswordClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AccountForgotPasswordPage() {
  const { user } = await loadSettingsPageData();
  return <AccountForgotPasswordClient defaultEmail={user.email || ""} />;
}
