"use client";

import React, { useState, useTransition } from "react";
import {
  AnimatedBell,
  AnimatedInfo,
  AnimatedLogOut,
  AnimatedSlidersHorizontal,
  AnimatedUser,
} from "@/components/ui/animated-icons";
import { Button } from "@/components/ui/Button";
import { ConfirmationDialog } from "@/components/ui/ConfirmationDialog";
import { SettingsShell } from "./SettingsShell";
import { SettingsNavCard } from "./SettingsNavCard";
import { logout } from "@/app/actions/auth";
import { haptics } from "@/lib/haptics";
import { getAppVersion } from "@/lib/env/client";
import { unsubscribeFromWebPush } from "@/lib/notifications/web-push-client";
import type { loadSettingsPageData } from "@/lib/settings/load-settings-page";

export type SettingsPageData = Awaited<ReturnType<typeof loadSettingsPageData>>;
export type SettingsUser = SettingsPageData["user"];
export type SettingsProfileDetail = SettingsPageData["profileDetail"];

export interface SettingsClientProps {
  user: SettingsUser;
  profileDetail?: SettingsProfileDetail;
  appVersion?: string;
}

/**
 * Categorized Settings Hub mirroring Native Mobile (apps/mobile/app/(app)/settings/index.tsx):
 * 4 clean navigation cards (Account, Notifications, Preferences, About App) + Sign Out + Version.
 */
export function SettingsClient({ user, appVersion }: SettingsClientProps) {
  const [signOutDialogOpen, setSignOutDialogOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [isUnsubscribing, setIsUnsubscribing] = useState(false);

  const version = appVersion || getAppVersion();
  const isSigningOut = isPending || isUnsubscribing;

  const handleConfirmSignOut = async () => {
    if (isSigningOut) return;
    haptics.tap();
    setIsUnsubscribing(true);
    try {
      await Promise.race([
        unsubscribeFromWebPush().catch(() => false),
        new Promise((resolve) => setTimeout(resolve, 800)),
      ]);
    } finally {
      setIsUnsubscribing(false);
    }

    startTransition(async () => {
      await logout();
    });
  };

  return (
    <SettingsShell title="Settings" breadcrumbs={[{ label: "Settings" }]}>
      <div
        className="flex flex-col gap-3"
        role="navigation"
        aria-label="Settings categories"
      >
        <SettingsNavCard
          href="/settings/account"
          icon={AnimatedUser}
          tone="primary"
          title="Account"
          subtitle="Profile, password & email"
          valueText={user.email || undefined}
          testId="settings-hub-account"
        />

        <SettingsNavCard
          href="/settings/notification"
          icon={AnimatedBell}
          tone="info"
          title="Notifications"
          subtitle="Push alerts & quiet hours"
          testId="settings-hub-notifications"
        />

        <SettingsNavCard
          href="/settings/preference"
          icon={AnimatedSlidersHorizontal}
          tone="violet"
          title="Preferences"
          subtitle="Theme, font size & haptics"
          testId="settings-hub-preferences"
        />

        <SettingsNavCard
          href="/settings/aboutapp"
          icon={AnimatedInfo}
          tone="neutral"
          title="About App"
          subtitle="Updates, app info & support"
          valueText={`v${version}`}
          testId="settings-hub-about"
        />
      </div>

      <div className="pt-2">
        <Button
          type="button"
          variant="danger-outline"
          size="lg"
          fullWidth
          data-testid="settings-signout-button"
          icon={<AnimatedLogOut size={18} />}
          onClick={() => {
            haptics.warning();
            setSignOutDialogOpen(true);
          }}
          className="min-h-[50px] rounded-[var(--radius-md)] text-[15px]"
        >
          Sign Out
        </Button>

        <p className="mt-4 text-center font-mono text-xs text-[var(--color-mute)]">
          Version {version}
        </p>
      </div>

      <ConfirmationDialog
        isOpen={signOutDialogOpen}
        onClose={() => {
          if (!isSigningOut) setSignOutDialogOpen(false);
        }}
        onConfirm={handleConfirmSignOut}
        title="Sign Out"
        description="Are you sure you want to end your current session? You will need to sign in again to access your workspace."
        confirmLabel="Sign Out"
        cancelLabel="Cancel"
        variant="danger"
        loading={isSigningOut}
      />
    </SettingsShell>
  );
}
