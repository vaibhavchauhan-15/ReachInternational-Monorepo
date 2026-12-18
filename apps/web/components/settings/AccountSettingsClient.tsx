"use client";

import React from "react";
import {
  AnimatedKeyRound,
  AnimatedLock,
  AnimatedMail,
  AnimatedShieldAlert,
  AnimatedTrash2,
  AnimatedUserCheck,
} from "@/components/ui/animated-icons";
import { Badge } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import { SettingsShell } from "./SettingsShell";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { SettingsNavCard } from "./SettingsNavCard";
import type { SettingsUser, SettingsProfileDetail } from "./SettingsClient";

export interface AccountSettingsClientProps {
  user: SettingsUser;
  profileDetail?: SettingsProfileDetail;
}

/**
 * Categorized Account hub mirroring Native Mobile (apps/mobile/app/(app)/settings/account/index.tsx):
 * Profile summary header, PROFILE & CREDENTIALS section, and DANGER ZONE section.
 */
export function AccountSettingsClient({
  user,
  profileDetail,
}: AccountSettingsClientProps) {
  const { toast } = useToast();

  const displayUser: SettingsUser = {
    ...user,
    ...(profileDetail
      ? {
          full_name: profileDetail.full_name || user.full_name,
          phone: profileDetail.phone || user.phone,
          email: profileDetail.email || user.email,
        }
      : {}),
  };

  const isSuperAdmin = displayUser.role === "super_admin";

  return (
    <SettingsShell
      title="Account"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "Account" },
      ]}
    >
      <section aria-label="Profile and credentials">
        <div className="flex flex-col gap-3">
          <SettingsNavCard
            href="/profile"
            icon={AnimatedUserCheck}
            tone="primary"
            title="Personal Info"
            subtitle="Profile, contact & KYC info"
            testId="account-personal-info"
          />

          <SettingsNavCard
            href="/settings/account/change-password"
            icon={AnimatedKeyRound}
            tone="warning"
            title="Change Password"
            subtitle="Update your sign-in password"
            testId="account-change-password"
          />

          <SettingsNavCard
            href="/settings/account/forgot-password"
            icon={AnimatedLock}
            tone="info"
            title="Forgot Password"
            subtitle="Email a password reset link"
            testId="account-forgot-password"
          />

          <SettingsNavCard
            href="/settings/account/change-email"
            icon={AnimatedMail}
            tone="success"
            title="Change Email"
            subtitle="Update your sign-in email"
            valueText={displayUser.email || undefined}
            testId="account-change-email"
          />
        </div>
      </section>

      <section aria-labelledby="account-danger-heading">
        <SettingsSectionHeader
          headingId="account-danger-heading"
          title="Danger Zone"
        />
        <div className="flex flex-col gap-3">
          {isSuperAdmin ? (
            <SettingsNavCard
              href="/delete-account"
              icon={AnimatedShieldAlert}
              tone="danger"
              title="Protected System Account"
              subtitle="Protected Super Admin account"
              badge={<Badge variant="warning">PROTECTED</Badge>}
              disabled
              onPressDisabled={() =>
                toast(
                  "info",
                  "Protected Account",
                  "Super Admin accounts cannot be deleted from self-service settings."
                )
              }
              testId="account-protected-notice"
            />
          ) : (
            <SettingsNavCard
              href="/delete-account"
              icon={AnimatedTrash2}
              tone="danger"
              title="Delete Account"
              subtitle="Permanently delete your account"
              testId="account-delete"
            />
          )}
        </div>
      </section>
    </SettingsShell>
  );
}
