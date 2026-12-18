"use client";

import React, { useRef, useState, useSyncExternalStore } from "react";
import {
  AnimatedAlertTriangle,
  AnimatedBell,
  AnimatedBellOff,
  AnimatedClipboardList,
  AnimatedClock,
  AnimatedMoon,
  AnimatedTruck,
  AnimatedWallet,
} from "@/components/ui/animated-icons";
import { Alert } from "@/components/ui/Alert";
import { useToast } from "@/components/ui/Toast";
import { SettingsShell } from "./SettingsShell";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { SettingsToggleCard } from "./SettingsToggleCard";
import { updateNotificationPreferencesAction } from "@/app/actions/notifications";
import {
  subscribeToWebPush,
  unsubscribeFromWebPush,
} from "@/lib/notifications/web-push-client";
import { haptics } from "@/lib/haptics";
import type { NotificationPreferencesInput } from "@reachinternational/validation";

export type NotificationPreferenceKey = keyof NotificationPreferencesInput;

interface WebPushEligibility {
  supported: boolean;
  permission: NotificationPermission | "unsupported";
  needsInstall: boolean;
  reason?: string;
}

function getWebPushEligibility(): WebPushEligibility {
  if (typeof window === "undefined") {
    return { supported: false, permission: "unsupported", needsInstall: false };
  }

  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    (typeof navigator !== "undefined" &&
      (navigator as unknown as { standalone?: boolean }).standalone === true);

  if (isIos && !isStandalone) {
    return {
      supported: false,
      permission: "default",
      needsInstall: true,
      reason: "On iPhone or iPad, add this app to your Home Screen to enable Web Push alerts.",
    };
  }

  if (
    !window.isSecureContext ||
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  ) {
    return {
      supported: false,
      permission: "unsupported",
      needsInstall: false,
      reason: "Web Push requires a supported HTTPS browser context.",
    };
  }

  return {
    supported: true,
    permission: window.Notification.permission,
    needsInstall: false,
  };
}

const DEFAULT_ELIGIBILITY_SNAPSHOT: WebPushEligibility = {
  supported: true,
  permission: "default",
  needsInstall: false,
};

let cachedEligibilitySnapshot: WebPushEligibility = DEFAULT_ELIGIBILITY_SNAPSHOT;
const eligibilitySubscribers = new Set<() => void>();

function refreshEligibilitySnapshot(): WebPushEligibility {
  const next = getWebPushEligibility();
  if (
    next.supported !== cachedEligibilitySnapshot.supported ||
    next.permission !== cachedEligibilitySnapshot.permission ||
    next.needsInstall !== cachedEligibilitySnapshot.needsInstall ||
    next.reason !== cachedEligibilitySnapshot.reason
  ) {
    cachedEligibilitySnapshot = next;
  }
  return cachedEligibilitySnapshot;
}

function notifyEligibilitySubscribers() {
  refreshEligibilitySnapshot();
  for (const listener of eligibilitySubscribers) {
    listener();
  }
}

function subscribeWebPushEligibility(listener: () => void): () => void {
  eligibilitySubscribers.add(listener);
  const onFocus = () => {
    const prev = cachedEligibilitySnapshot;
    const next = refreshEligibilitySnapshot();
    if (next !== prev) {
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("focus", onFocus);
  }
  return () => {
    eligibilitySubscribers.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", onFocus);
    }
  };
}

function getWebPushEligibilitySnapshot(): WebPushEligibility {
  return refreshEligibilitySnapshot();
}

function getWebPushEligibilityServerSnapshot(): WebPushEligibility {
  return DEFAULT_ELIGIBILITY_SNAPSHOT;
}

export interface NotificationSettingsClientProps {
  initialPreferences: NotificationPreferencesInput;
  userRole: string;
}

/**
 * Categorized Notification Settings matching Native Mobile (apps/mobile/app/(app)/settings/notifications.tsx):
 * Server-hydrated initialPreferences, optimistic toggle persistence with sequence-safe rollback,
 * browser push eligibility & primer modal, role-aware operational alert channels, and quiet hours.
 */
export function NotificationSettingsClient({
  initialPreferences,
  userRole,
}: NotificationSettingsClientProps) {
  const { toast } = useToast();
  const [prefs, setPrefs] = useState<NotificationPreferencesInput>(initialPreferences);
  const eligibility = useSyncExternalStore(
    subscribeWebPushEligibility,
    getWebPushEligibilitySnapshot,
    getWebPushEligibilityServerSnapshot
  );
  const [isEnrollingPush, setIsEnrollingPush] = useState(false);

  const mutationSeqRef = useRef(0);

  const persistPreferences = async (
    nextPrefs: NotificationPreferencesInput,
    previousPrefs: NotificationPreferencesInput,
    label: string
  ) => {
    const seq = ++mutationSeqRef.current;

    try {
      const result = await updateNotificationPreferencesAction(nextPrefs);
      if (!result.success) {
        if (mutationSeqRef.current === seq) {
          setPrefs(previousPrefs);
          haptics.error();
          toast(
            "error",
            "Failed to Update Preference",
            result.error || `Could not save ${label}. Changes were reverted.`
          );
        }
        return false;
      }

      if (mutationSeqRef.current === seq && result.data) {
        setPrefs(result.data);
      }
      return true;
    } catch {
      if (mutationSeqRef.current === seq) {
        setPrefs(previousPrefs);
        haptics.error();
        toast(
          "error",
          "Connection Error",
          `Could not save ${label}. Reverted to previous state.`
        );
      }
      return false;
    }
  };

  const handleChannelToggle = async (
    key: Exclude<NotificationPreferenceKey, "pushEnabled">,
    nextValue: boolean,
    label: string
  ) => {
    const previous = prefs;
    const nextPrefs: NotificationPreferencesInput = {
      ...prefs,
      [key]: nextValue,
    };

    // Optimistic UI update before async Server Action
    setPrefs(nextPrefs);
    await persistPreferences(nextPrefs, previous, label);
  };

  const handleMasterPushToggle = async (nextEnabled: boolean) => {
    const currentElig = refreshEligibilitySnapshot();
    notifyEligibilitySubscribers();

    if (nextEnabled) {
      if (!currentElig.supported) {
        haptics.warning();
        toast(
          "warning",
          currentElig.needsInstall ? "Add to Home Screen First" : "Push Not Supported",
          currentElig.reason || "Web Push requires a supported HTTPS browser."
        );
        return;
      }

      if (currentElig.permission === "denied") {
        haptics.warning();
        toast(
          "warning",
          "Browser Notifications Blocked",
          "Allow notifications in your browser site settings to receive alerts."
        );
        return;
      }

      setIsEnrollingPush(true);
      const previous = prefs;
      try {
        let permissionResult: NotificationPermission =
          currentElig.permission === "granted" ? "granted" : "default";

        if (permissionResult === "default" && "Notification" in window) {
          permissionResult = await window.Notification.requestPermission();
        }

        const updatedElig = refreshEligibilitySnapshot();
        notifyEligibilitySubscribers();

        if (permissionResult !== "granted" || updatedElig.permission !== "granted") {
          haptics.warning();
          toast(
            "warning",
            permissionResult === "denied"
              ? "Browser Notifications Blocked"
              : "Permission Needed",
            permissionResult === "denied"
              ? "Allow notifications in your browser site settings to enable push alerts."
              : "Allow browser notifications when prompted to enable push alerts."
          );
          return;
        }

        const nextPrefs: NotificationPreferencesInput = {
          ...prefs,
          pushEnabled: true,
        };
        setPrefs(nextPrefs);

        const subscribed = await subscribeToWebPush().catch(() => false);
        const ok = await persistPreferences(
          nextPrefs,
          previous,
          "Enable Push Notifications"
        );
        if (ok) {
          haptics.success();
          toast(
            "success",
            "Push Notifications Enabled",
            subscribed
              ? "This browser is ready to receive fleet alerts."
              : "Browser notification permission granted."
          );
        }
      } catch {
        setPrefs(previous);
        haptics.error();
        toast(
          "error",
          "Push Registration Failed",
          "Unable to enable browser push notifications."
        );
      } finally {
        setIsEnrollingPush(false);
      }
      return;
    }

    const previous = prefs;
    const nextPrefs: NotificationPreferencesInput = {
      ...prefs,
      pushEnabled: false,
    };
    setPrefs(nextPrefs);
    unsubscribeFromWebPush().catch(() => false);
    await persistPreferences(nextPrefs, previous, "Enable Push Notifications");
  };

  const isPermissionBlocked =
    eligibility.supported && eligibility.permission === "denied";
  const isPushEffectivelyEnabled =
    Boolean(prefs.pushEnabled) &&
    eligibility.supported &&
    eligibility.permission === "granted";
  const channelsDisabled = !prefs.pushEnabled;

  const pushDescription = isPushEffectivelyEnabled
    ? "Browser alerts enabled"
    : isPermissionBlocked
      ? "Blocked in browser settings"
      : eligibility.needsInstall
        ? "Add app to Home Screen"
        : !eligibility.supported
          ? "Requires HTTPS browser support"
          : "Allow browser fleet alerts";

  const normalizedRole = userRole.toLowerCase();
  const isOperator = normalizedRole === "operator";
  const isSalesOrMarketing =
    normalizedRole === "sales" || normalizedRole === "marketing";
  const canSeeManagementAlerts = [
    "super_admin",
    "admin",
    "manager",
    "supervisor",
    "hr",
  ].includes(normalizedRole);
  const canSeePayrollAlerts = !isSalesOrMarketing;

  return (
    <SettingsShell
      title="Notifications"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "Notifications" },
      ]}
    >
      {eligibility.needsInstall && eligibility.reason && (
        <Alert variant="info" title="Install Web App for Mobile Safari Alerts">
          {eligibility.reason}
        </Alert>
      )}

      {isPermissionBlocked && (
        <Alert variant="warning" title="Browser Permission Denied">
          Notifications are currently blocked for this site in your browser settings. Enable notification permissions in the address bar lock menu, then toggle alerts back on.
        </Alert>
      )}

      <section aria-label="Enable push notifications">
        <SettingsToggleCard
          id="push-master-toggle"
          testId="notification-toggle-pushEnabled"
          icon={isPushEffectivelyEnabled ? AnimatedBell : AnimatedBellOff}
          tone={isPushEffectivelyEnabled ? "info" : "neutral"}
          highlighted={isPushEffectivelyEnabled}
          title="Enable Push Notifications"
          description={pushDescription}
          checked={isPushEffectivelyEnabled}
          disabled={isEnrollingPush}
          onChange={handleMasterPushToggle}
          switchAriaLabel="Enable Push Notifications"
        />
      </section>

      <section aria-labelledby="notifications-channels-heading">
        <SettingsSectionHeader
          headingId="notifications-channels-heading"
          title="Operational Alert Channels"
        />

        <div className="flex flex-col gap-3">
          {!isSalesOrMarketing && (
            <SettingsToggleCard
              id="shift-reminders-toggle"
              testId="notification-toggle-shiftReminders"
              icon={AnimatedClock}
              tone="primary"
              title="Shift & Log Reminders"
              description={
                isOperator
                  ? "Shift start & hour-log reminders"
                  : "Shift schedule & log reminders"
              }
              checked={prefs.shiftReminders}
              disabled={channelsDisabled}
              onChange={(checked) =>
                handleChannelToggle(
                  "shiftReminders",
                  checked,
                  "Shift & Log Reminders"
                )
              }
              switchAriaLabel="Toggle Shift & Log Reminders"
            />
          )}

          <SettingsToggleCard
            id="breakdown-alerts-toggle"
            testId="notification-toggle-breakdownAlerts"
            icon={AnimatedAlertTriangle}
            tone="warning"
            title="Equipment Breakdowns & Alerts"
            description="Urgent machine breakdown alerts"
            checked={prefs.breakdownAlerts}
            disabled={channelsDisabled}
            onChange={(checked) =>
              handleChannelToggle(
                "breakdownAlerts",
                checked,
                "Equipment Breakdowns & Alerts"
              )
            }
            switchAriaLabel="Toggle Equipment Breakdowns & Alerts"
          />

          <SettingsToggleCard
            id="assignment-alerts-toggle"
            testId="notification-toggle-assignmentAlerts"
            icon={AnimatedTruck}
            tone="success"
            title="Machine & Site Assignments"
            description="Dispatches & site relocations"
            checked={prefs.assignmentAlerts}
            disabled={channelsDisabled}
            onChange={(checked) =>
              handleChannelToggle(
                "assignmentAlerts",
                checked,
                "Machine & Site Assignments"
              )
            }
            switchAriaLabel="Toggle Machine & Site Assignments"
          />

          {canSeeManagementAlerts && (
            <SettingsToggleCard
              id="admin-alerts-toggle"
              testId="notification-toggle-adminAlerts"
              icon={AnimatedClipboardList}
              tone="violet"
              title="Management & Approvals"
              description="Approvals, documents & tasks"
              checked={prefs.adminAlerts}
              disabled={channelsDisabled}
              onChange={(checked) =>
                handleChannelToggle(
                  "adminAlerts",
                  checked,
                  "Management & Approvals"
                )
              }
              switchAriaLabel="Toggle Management & Approvals"
            />
          )}

          {canSeePayrollAlerts && (
            <SettingsToggleCard
              id="payroll-alerts-toggle"
              testId="notification-toggle-payrollAlerts"
              icon={AnimatedWallet}
              tone="info"
              title="Payroll & Financial Updates"
              description="Salary & payout updates"
              checked={prefs.payrollAlerts}
              disabled={channelsDisabled}
              onChange={(checked) =>
                handleChannelToggle(
                  "payrollAlerts",
                  checked,
                  "Payroll & Financial Updates"
                )
              }
              switchAriaLabel="Toggle Payroll & Financial Updates"
            />
          )}
        </div>
      </section>

      <section aria-labelledby="notifications-quiet-heading">
        <SettingsSectionHeader
          headingId="notifications-quiet-heading"
          title="Quiet Hours & Downtime"
        />

        <SettingsToggleCard
          id="quiet-hours-toggle"
          testId="notification-toggle-quietHoursEnabled"
          icon={AnimatedMoon}
          tone="neutral"
          title="Quiet Hours (22:00 – 06:00)"
          description="Mute non-urgent alerts overnight"
          checked={prefs.quietHoursEnabled}
          disabled={channelsDisabled}
          onChange={(checked) =>
            handleChannelToggle(
              "quietHoursEnabled",
              checked,
              "Quiet Hours"
            )
          }
          switchAriaLabel="Toggle Quiet Hours"
        />
      </section>
    </SettingsShell>
  );
}
