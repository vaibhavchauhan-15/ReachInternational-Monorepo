"use client";

import { useState, useEffect, useTransition } from "react";
import Link from "next/link";
import {
  Palette,
  ShieldCheck,
  FileText,
  Trash2,
  ChevronRight,
  ShieldAlert,
  KeyRound,
  Bell,
  CheckCircle2,
  XCircle,
  Lock,
  LogOut,
  BookOpen,
  Moon,
} from "lucide-react";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Button, Modal, PasswordInput, Switch, useToast } from "@/components/ui";
import { changePasswordAction, logout } from "@/app/actions/auth";
import type { User as UserType } from "@/lib/types/database";
import { UserProfileHeaderCard } from "@/components/profile/UserProfileHeaderCard";
import {
  subscribeToWebPush,
  unsubscribeFromWebPush,
} from "@/lib/notifications/web-push-client";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const NOTIF_PREFS_KEY = "@reach:notification_preferences_v2";

/**
 * Web Push eligibility (Phase 3 parity):
 * - iOS/iPadOS Web Push works only for an installed Home Screen web app on
 *   iOS/iPadOS 16.4+. Detect and show clear install instructions instead of
 *   failing silently or re-prompting.
 * - Generic unsupported browsers get explicit guidance.
 */
type WebPushEligibility = 'eligible' | 'ios-not-installed' | 'unsupported';

function getWebPushEligibility(): WebPushEligibility {
  if (typeof window === 'undefined') return 'unsupported';
  if (typeof (window as any).ReactNativeWebView !== 'undefined') return 'unsupported';
  const ua = window.navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (isIOS) {
    const isStandalone =
      (window.navigator as any).standalone === true ||
      window.matchMedia('(display-mode: standalone)').matches;
    const iosMajor = Number((ua.match(/OS (\d+)_/) || [])[1] || 0);
    if (!isStandalone || iosMajor < 16) return 'ios-not-installed';
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return 'unsupported';
  }
  return 'eligible';
}

interface NotificationPreferences {
  pushEnabled: boolean;
  shiftReminders: boolean;
  breakdownAlerts: boolean;
  assignmentAlerts: boolean;
  adminAlerts: boolean;
  payrollAlerts: boolean;
  quietHoursEnabled: boolean;
}

const DEFAULT_NOTIFS: NotificationPreferences = {
  pushEnabled: true,
  shiftReminders: true,
  breakdownAlerts: true,
  assignmentAlerts: true,
  adminAlerts: true,
  payrollAlerts: true,
  quietHoursEnabled: false,
};

interface SettingsClientProps {
  user: UserType;
  profileDetail?: UserType | null;
  initialSection?: "all" | "account" | "notifications" | "preferences" | "aboutapp";
}

export function SettingsClient({
  user,
  profileDetail,
  initialSection = "all",
}: SettingsClientProps) {
  const { toast } = useToast();
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [pushPrimerOpen, setPushPrimerOpen] = useState(false);
  const [pushPendingConfirm, setPushPendingConfirm] = useState(false);

  // Notifications State
  const [notifs, setNotifs] = useState<NotificationPreferences>(DEFAULT_NOTIFS);
  const isAdminRole = user?.role === 'admin' || user?.role === 'hr' || user?.role === 'super_admin';

  // Password Form State
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isPendingPassword, startPasswordTransition] = useTransition();

  // Load notification preferences from Supabase and sync with localStorage
  useEffect(() => {
    let isMounted = true;
    async function loadPrefs() {
      try {
        const supabase = createSupabaseBrowserClient();
        const { data } = await supabase
          .from("user_notification_preferences")
          .select(
            "push_enabled, shift_reminders, breakdown_alerts, assignment_alerts, admin_alerts, payroll_alerts, quiet_hours_enabled"
          )
          .eq("user_id", user.id)
          .maybeSingle();

        if (data && isMounted) {
          const mapped: NotificationPreferences = {
            pushEnabled: Boolean(data.push_enabled),
            shiftReminders: Boolean(data.shift_reminders),
            breakdownAlerts: Boolean(data.breakdown_alerts),
            assignmentAlerts: Boolean(data.assignment_alerts),
            adminAlerts: Boolean(data.admin_alerts),
            payrollAlerts: Boolean(data.payroll_alerts),
            quietHoursEnabled: Boolean(data.quiet_hours_enabled),
          };
          setNotifs(mapped);
          localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(mapped));
          return;
        }

        const stored = localStorage.getItem(NOTIF_PREFS_KEY);
        if (stored && isMounted) {
          const parsed = JSON.parse(stored);
          setNotifs((prev) => ({ ...prev, ...parsed }));
        }
      } catch (err) {
        console.warn("[SettingsClient] Failed to load notification preferences:", err);
      }
    }
    loadPrefs();
    return () => {
      isMounted = false;
    };
  }, [user.id]);

  const handleMasterPushToggle = async (checked: boolean) => {
    if (checked) {
      // Permission is requested ONLY after explicit user action plus the
      // in-app primer below — never on page load.
      const eligibility = getWebPushEligibility();
      if (eligibility === 'ios-not-installed') {
        toast(
          "warning",
          "Install the App First",
          "On iPhone/iPad, web push works only after adding ReachInternational to your Home Screen (Share → Add to Home Screen), then opening it from there."
        );
        return;
      }
      if (eligibility === 'unsupported') {
        toast(
          "warning",
          "Browser Not Supported",
          "This browser cannot receive push notifications. Try the latest Chrome, Edge, Firefox, or Safari, or use the mobile app."
        );
        return;
      }
      if (Notification.permission === 'denied') {
        toast(
          "warning",
          "Notifications Blocked",
          "Notifications are blocked for this site. Open your browser's site settings (lock icon → Notifications → Allow) and reload."
        );
        return;
      }
      setPushPrimerOpen(true);
      return;
    }
    await unsubscribeFromWebPush();
    handleNotifToggle("pushEnabled", false);
  };

  const confirmEnablePush = async () => {
    setPushPrimerOpen(false);
    setPushPendingConfirm(true);
    try {
      const ok = await subscribeToWebPush();
      if (!ok) {
        if (typeof window !== 'undefined' && Notification.permission === 'denied') {
          toast(
            "warning",
            "Notifications Blocked",
            "Notifications are blocked for this site. Open your browser's site settings (lock icon → Notifications → Allow) and reload."
          );
        } else {
          toast("warning", "Permission Required", "Browser notifications could not be enabled.");
        }
        return;
      }
      handleNotifToggle("pushEnabled", true);
    } finally {
      setPushPendingConfirm(false);
    }
  };

  const handleNotifToggle = async (key: keyof NotificationPreferences, val: boolean) => {
    const updated = { ...notifs, [key]: val };
    setNotifs(updated);
    try {
      localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(updated));
      const supabase = createSupabaseBrowserClient();
      await supabase.from("user_notification_preferences").upsert({
        user_id: user.id,
        push_enabled: updated.pushEnabled,
        shift_reminders: updated.shiftReminders,
        breakdown_alerts: updated.breakdownAlerts,
        assignment_alerts: updated.assignmentAlerts,
        admin_alerts: updated.adminAlerts,
        payroll_alerts: updated.payrollAlerts,
        quiet_hours_enabled: updated.quietHoursEnabled,
        updated_at: new Date().toISOString(),
      });
      toast(
        "success",
        "Preferences Saved",
        "Your notification settings have been updated."
      );
    } catch {
      // Ignore errors
    }
  };

  // Password Real-time Complexity & Strength Evaluation
  const hasMinLength = newPassword.length >= 8;
  const hasUpper = /[A-Z]/.test(newPassword);
  const hasLower = /[a-z]/.test(newPassword);
  const hasDigit = /\d/.test(newPassword);
  const hasSymbol = /[!@#$%^&*(),.?":{}|<>\-_+=\[\]]/.test(newPassword);

  const passwordsMatch =
    confirmPassword.length > 0 && newPassword === confirmPassword;

  // Real-time strength calculation (Weak, Medium, Strong)
  const strengthScore = (() => {
    if (!newPassword) return 0;
    if (newPassword.length < 8) return 1;
    let count = 0;
    if (hasUpper) count++;
    if (hasLower) count++;
    if (hasDigit) count++;
    if (hasSymbol) count++;

    if (count >= 4) return 3; // Strong
    if (count >= 2 && hasUpper && hasLower && hasDigit) return 2; // Medium
    return 1; // Weak
  })();

  const strengthMeta = {
    0: { label: "", color: "", bg: "" },
    1: {
      label: "Weak",
      color: "text-rose-600 dark:text-rose-400",
      bg: "bg-rose-500",
    },
    2: {
      label: "Medium",
      color: "text-amber-600 dark:text-amber-400",
      bg: "bg-amber-500",
    },
    3: {
      label: "Strong",
      color: "text-emerald-600 dark:text-emerald-400",
      bg: "bg-emerald-500",
    },
  }[strengthScore];

  const isPasswordFormValid =
    Boolean(currentPassword) &&
    hasMinLength &&
    hasUpper &&
    hasLower &&
    hasDigit &&
    passwordsMatch;

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);

    if (!currentPassword) {
      setPasswordError("Current password is required.");
      return;
    }
    if (!hasMinLength) {
      setPasswordError("New password must be at least 8 characters long.");
      return;
    }
    if (!hasUpper || !hasLower || !hasDigit) {
      setPasswordError(
        "New password must contain at least one uppercase letter, one lowercase letter, and one number."
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("New passwords do not match. Please verify.");
      return;
    }

    startPasswordTransition(async () => {
      const res = await changePasswordAction({ currentPassword, newPassword });
      if (res.success) {
        toast(
          "success",
          "Password Updated",
          "Your password has been changed successfully."
        );
        setPasswordModalOpen(false);
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
      } else {
        const errMsg = res.error || "Failed to update password.";
        if (errMsg.toLowerCase().includes("current password") || errMsg.toLowerCase().includes("incorrect")) {
          setPasswordError("Current password is incorrect. Please check and try again.");
        } else {
          setPasswordError(errMsg);
        }
      }
    });
  };

  const isSuperAdmin = user.role === "super_admin";
  const displayUser = profileDetail || user;

  return (
    <div className="w-full max-w-5xl mx-auto space-y-6 select-none pb-12">
      {/* ─── Page Title Header (Desktop/Tablet only; MobilePageHeader renders on mobile) ─── */}
      <div className="hidden sm:flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 pb-4 border-b border-[var(--color-hairline)]">
        <div className="space-y-1">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.07em] text-[var(--color-mute)]">
            Workspace &amp; Account
          </p>
          <h1 className="text-2xl sm:text-[28px] font-semibold text-[var(--color-ink)] tracking-tight leading-tight">
            Settings
          </h1>
          <p className="text-xs sm:text-sm text-[var(--color-mute)]">
            Manage account preferences, appearance, notifications, security, and system options.
          </p>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 1: PROFILE & ACCOUNT OVERVIEW */}
      {/* ========================================================================= */}
      <UserProfileHeaderCard user={displayUser} />

      {/* ========================================================================= */}
      {/* 2-COLUMN RESPONSIVE GRID (DESKTOP) / STACKED (MOBILE) */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
        {/* LEFT COLUMN: APPEARANCE & NOTIFICATIONS */}
        <div className="space-y-5">
          {/* CARD 2: APPEARANCE & THEME */}
          <div className="border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] rounded-lg p-4 sm:p-5 shadow-[var(--shadow-whisper)] hover:border-[var(--color-faint)]/60 transition-[border-color,box-shadow] duration-200 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-sm bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/15">
                <Palette size={16} />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                  Appearance
                </h3>
                <p className="text-[11px] text-[var(--color-mute)]">
                  Switch between light, dark, or system color themes.
                </p>
              </div>
            </div>

            <div className="pt-2">
              <ThemeToggle variant="segmented" />
            </div>
          </div>

          {/* CARD 3: NOTIFICATION PREFERENCES */}
          <div className="border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] rounded-lg p-4 sm:p-5 shadow-[var(--shadow-whisper)] hover:border-[var(--color-faint)]/60 transition-[border-color,box-shadow] duration-200 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-sm bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/15">
                <Bell size={16} />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                  Notifications
                </h3>
                <p className="text-[11px] text-[var(--color-mute)]">
                  Configure operational alerts and mobile reminders.
                </p>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <Switch
                label="Allow Web Push Notifications"
                description="Master switch for browser alerts, shift reminders, and operational notices"
                checked={notifs.pushEnabled}
                onChange={(e) => handleMasterPushToggle(e.target.checked)}
              />
              <div className="border-t border-[var(--color-hairline)] pt-3">
                <Switch
                  label="Shift & Meter Reminders"
                  description="Alerts when shifts conclude, pending log digests, and midnight lock warnings"
                  checked={notifs.shiftReminders}
                  disabled={!notifs.pushEnabled}
                  onChange={(e) => handleNotifToggle("shiftReminders", e.target.checked)}
                />
              </div>
              <div className="border-t border-[var(--color-hairline)] pt-3">
                <Switch
                  label="Breakdown & Maintenance Alerts"
                  description="Instant notifications when assigned equipment flags an urgent breakdown"
                  checked={notifs.breakdownAlerts}
                  disabled={!notifs.pushEnabled}
                  onChange={(e) => handleNotifToggle("breakdownAlerts", e.target.checked)}
                />
              </div>
              <div className="border-t border-[var(--color-hairline)] pt-3">
                <Switch
                  label="Equipment Fleet Assignments"
                  description="Notifications when machines or operators are updated in your roster"
                  checked={notifs.assignmentAlerts}
                  disabled={!notifs.pushEnabled}
                  onChange={(e) => handleNotifToggle("assignmentAlerts", e.target.checked)}
                />
              </div>
              {isAdminRole && (
                <div className="border-t border-[var(--color-hairline)] pt-3">
                  <Switch
                    label="Administrative & Registration Alerts"
                    description="Notifications for pending user registrations and equipment inquiries"
                    checked={notifs.adminAlerts}
                    disabled={!notifs.pushEnabled}
                    onChange={(e) => handleNotifToggle("adminAlerts", e.target.checked)}
                  />
                </div>
              )}
              <div className="border-t border-[var(--color-hairline)] pt-3">
                <Switch
                  label="Payroll & Salary Dispatches"
                  description="Monthly salary slip generation notices and payout confirmations"
                  checked={notifs.payrollAlerts}
                  disabled={!notifs.pushEnabled}
                  onChange={(e) => handleNotifToggle("payrollAlerts", e.target.checked)}
                />
              </div>
              <div className="border-t border-[var(--color-hairline)] pt-3">
                <Switch
                  label="Quiet Hours (22:00 – 06:00 IST)"
                  description="Defers non-critical alerts until morning. Breakdown alerts always sound."
                  checked={notifs.quietHoursEnabled}
                  disabled={!notifs.pushEnabled}
                  onChange={(e) => handleNotifToggle("quietHoursEnabled", e.target.checked)}
                />
              </div>
              <div className="border border-emerald-500/20 flex items-start gap-2.5 rounded-md bg-emerald-500/[0.06] dark:bg-emerald-500/10 p-3">
                <ShieldCheck size={16} className="text-emerald-700 dark:text-emerald-400 mt-0.5 shrink-0" />
                <div className="space-y-0.5 text-left">
                  <p className="text-xs font-semibold text-[var(--color-ink)]">
                    Security Alerts: Always On
                  </p>
                  <p className="text-[11px] text-[var(--color-mute)] leading-tight">
                    Password updates, session revocations, and login verifications are mandatory security events and cannot be turned off.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: SECURITY & LEGAL */}
        <div className="space-y-5">
          {/* CARD 4: SECURITY & CREDENTIALS */}
          <div className="border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] rounded-lg p-4 sm:p-5 shadow-[var(--shadow-whisper)] hover:border-[var(--color-faint)]/60 transition-[border-color,box-shadow] duration-200 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-sm bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/15">
                <Lock size={16} />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                  Security & Password
                </h3>
                <p className="text-[11px] text-[var(--color-mute)]">
                  Manage authentication credentials and session encryption.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline)]">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[var(--color-ink)]">
                  Account Password
                </p>
                <p className="text-[11px] text-[var(--color-mute)] mt-0.5">
                  Update your authentication password securely.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                icon={<KeyRound className="h-3.5 w-3.5" />}
                onClick={() => {
                  setPasswordError(null);
                  setPasswordModalOpen(true);
                }}
                className="text-xs font-semibold cursor-pointer shrink-0"
              >
                Change
              </Button>
            </div>

            <div className="p-3 rounded-md bg-[var(--color-hairline-soft-surface)]/40 border border-[var(--color-hairline)] space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--color-mute)]">Session Role:</span>
                <span className="font-mono font-semibold text-[var(--color-ink)] uppercase">
                  {user.role}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--color-mute)]">Data Protection:</span>
                <span className="font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 size={12} /> Supabase RLS Active
                </span>
              </div>
            </div>
          </div>

          {/* CARD 5: LEGAL & PLATFORM INFORMATION */}
          <div className="border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] rounded-lg divide-y divide-[var(--color-hairline)] overflow-hidden shadow-[var(--shadow-whisper)] hover:border-[var(--color-faint)]/60 transition-[border-color,box-shadow] duration-200">
            <div className="px-4 sm:px-5 py-3.5">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Legal & Platform
              </h3>
              <p className="text-[11px] text-[var(--color-mute)]">
                Terms of service, privacy compliance, and build telemetry.
              </p>
            </div>

            <Link
              href="/privacy"
              className="flex items-center justify-between px-4 sm:px-5 py-3 text-xs sm:text-sm font-medium text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] active:scale-[0.995] transition-[background-color,transform] duration-150 min-h-[48px] group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]"
            >
              <span className="flex items-center gap-2.5">
                <ShieldCheck size={16} className="text-[var(--color-mute)] group-hover:text-emerald-500 transition-colors duration-150 shrink-0" />
                Privacy Policy
              </span>
              <ChevronRight size={15} className="text-[var(--color-mute)] group-hover:text-[var(--color-ink)] group-hover:translate-x-0.5 transition-[color,transform] duration-150 shrink-0" />
            </Link>

            <Link
              href="/terms"
              className="flex items-center justify-between px-4 sm:px-5 py-3 text-xs sm:text-sm font-medium text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] active:scale-[0.995] transition-[background-color,transform] duration-150 min-h-[48px] group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]"
            >
              <span className="flex items-center gap-2.5">
                <FileText size={16} className="text-[var(--color-mute)] group-hover:text-sky-500 transition-colors duration-150 shrink-0" />
                Terms of Service
              </span>
              <ChevronRight size={15} className="text-[var(--color-mute)] group-hover:text-[var(--color-ink)] group-hover:translate-x-0.5 transition-[color,transform] duration-150 shrink-0" />
            </Link>

            <Link
              href="/account-deletion-guide"
              className="flex items-center justify-between px-4 sm:px-5 py-3 text-xs sm:text-sm font-medium text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] active:scale-[0.995] transition-[background-color,transform] duration-150 min-h-[48px] group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]"
            >
              <span className="flex items-center gap-2.5">
                <BookOpen size={16} className="text-[var(--color-mute)] group-hover:text-amber-500 transition-colors duration-150 shrink-0" />
                Account Deletion Guide
              </span>
              <ChevronRight size={15} className="text-[var(--color-mute)] group-hover:text-[var(--color-ink)] group-hover:translate-x-0.5 transition-[color,transform] duration-150 shrink-0" />
            </Link>

            <div className="px-4 sm:px-5 py-3 bg-[var(--color-canvas)] flex items-center justify-between text-[11px] text-[var(--color-mute)]">
              <span>Reach International App</span>
              <span className="font-mono font-medium text-[var(--color-ink)]">v1.0.0</span>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 6: DANGER ZONE — Delete Account */}
      {/* ========================================================================= */}
      <div className="border border-rose-500/20 bg-rose-500/[0.03] rounded-lg p-4 sm:p-5 shadow-[var(--shadow-whisper)] space-y-3.5">
        <div>
          <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-400">
            Danger Zone
          </h3>
          <p className="text-[11px] text-[var(--color-mute)] mt-0.5">
            Permanent account deletion — this action cannot be undone.
          </p>
        </div>

        <div className="pt-2 border-t border-rose-500/15">
          {isSuperAdmin ? (
            <div className="flex items-center gap-2 text-xs text-[var(--color-mute)]">
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20">
                <ShieldAlert size={12} />
                Protected
              </span>
              <span>Super Administrator accounts cannot be deleted.</span>
            </div>
          ) : (
            <Link
              href="/delete-account"
              className="inline-flex items-center justify-center gap-1.5 w-full sm:w-auto h-11 sm:h-9 px-3.5 rounded-sm border border-rose-500/25 bg-rose-500/5 hover:bg-rose-500/10 active:scale-[0.985] text-xs font-semibold text-rose-700 dark:text-rose-400 transition-[background-color,transform] duration-150 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-500 shrink-0" />
              <span>Delete Account</span>
            </Link>
          )}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 7: SIGN OUT */}
      {/* ========================================================================= */}
      <div className="border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] rounded-lg p-4 sm:p-5 shadow-[var(--shadow-whisper)]">
        <form action={logout} className="w-full">
          <Button
            type="submit"
            variant="outline"
            size="sm"
            icon={<LogOut className="h-4 w-4" />}
            className="w-full h-11 sm:h-9 px-4 text-xs font-semibold cursor-pointer justify-center"
          >
            Sign Out of Session
          </Button>
        </form>
      </div>

      {/* ========================================================================= */}
      {/* MODALS */}
      {/* ========================================================================= */}
      {/* 0. Push Permission Primer (in-app explanation before the browser prompt) */}
      {pushPrimerOpen && (
        <Modal
          open={pushPrimerOpen}
          onClose={() => setPushPrimerOpen(false)}
          title="Enable Push Notifications"
          description="Stay on top of shift reminders, breakdown alerts and approvals — even when this tab is closed."
          size="sm"
        >
          <div className="space-y-4 pt-2">
            <div className="flex items-start gap-2.5 rounded-xl bg-sky-500/5 dark:bg-sky-500/10 p-3">
              <ShieldCheck size={16} className="text-sky-700 dark:text-sky-400 mt-0.5 shrink-0" />
              <p className="text-[11px] text-[var(--color-mute)] leading-tight">
                Your browser will ask for permission next. Notification content never includes
                salary, document or identity details. You can turn this off any time from Settings.
              </p>
            </div>
            <div className="flex gap-2 justify-end">
              <Button type="button" variant="outline" size="sm" onClick={() => setPushPrimerOpen(false)}>
                Not Now
              </Button>
              <Button type="button" size="sm" onClick={confirmEnablePush} disabled={pushPendingConfirm}>
                {pushPendingConfirm ? 'Enabling…' : 'Enable Notifications'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {/* 1. Change Password Modal */}
      {passwordModalOpen && (
        <Modal
          open={passwordModalOpen}
          onClose={() => setPasswordModalOpen(false)}
          title="Change Password"
          description="Enter your current password and choose a strong new password."
          size="md"
        >
          <form onSubmit={handlePasswordSubmit} className="space-y-4 pt-2">
            {passwordError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs font-semibold text-rose-700 dark:text-rose-400 flex items-start gap-2">
                <XCircle size={15} className="shrink-0 mt-0.5 text-rose-500" />
                <span>{passwordError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[var(--color-ink)] mb-1">
                Current Password
              </label>
              <PasswordInput
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  if (passwordError) setPasswordError(null);
                }}
                placeholder="Enter current password"
                required
                error={
                  passwordError?.toLowerCase().includes("current password")
                    ? passwordError
                    : undefined
                }
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--color-ink)] mb-1">
                New Password
              </label>
              <PasswordInput
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (passwordError) setPasswordError(null);
                }}
                placeholder="At least 8 chars (uppercase, lowercase, number, symbol)"
                required
              />

              {/* Real-time Password Strength Meter */}
              {newPassword.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[var(--color-mute)] font-medium">
                      Password strength:
                    </span>
                    <span className={`font-bold ${strengthMeta.color}`}>
                      {strengthMeta.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 h-1.5">
                    <div
                      className={`h-full rounded-full transition-colors ${
                        strengthScore >= 1 ? strengthMeta.bg : "bg-[var(--color-hairline)]"
                      }`}
                    />
                    <div
                      className={`h-full rounded-full transition-colors ${
                        strengthScore >= 2 ? strengthMeta.bg : "bg-[var(--color-hairline)]"
                      }`}
                    />
                    <div
                      className={`h-full rounded-full transition-colors ${
                        strengthScore >= 3 ? strengthMeta.bg : "bg-[var(--color-hairline)]"
                      }`}
                    />
                  </div>
                </div>
              )}

              {/* Real-time Requirements Checklist */}
              <div className="mt-2.5 p-2.5 rounded-xl bg-[var(--color-canvas)] border border-[var(--color-hairline)] grid grid-cols-2 gap-1.5 text-[11px]">
                <div
                  className={`flex items-center gap-1.5 transition-colors ${
                    hasMinLength
                      ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                      : "text-[var(--color-mute)]"
                  }`}
                >
                  <span className="w-3 text-center">{hasMinLength ? "✓" : "•"}</span>
                  <span>8+ characters</span>
                </div>
                <div
                  className={`flex items-center gap-1.5 transition-colors ${
                    hasUpper
                      ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                      : "text-[var(--color-mute)]"
                  }`}
                >
                  <span className="w-3 text-center">{hasUpper ? "✓" : "•"}</span>
                  <span>Uppercase (A-Z)</span>
                </div>
                <div
                  className={`flex items-center gap-1.5 transition-colors ${
                    hasLower
                      ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                      : "text-[var(--color-mute)]"
                  }`}
                >
                  <span className="w-3 text-center">{hasLower ? "✓" : "•"}</span>
                  <span>Lowercase (a-z)</span>
                </div>
                <div
                  className={`flex items-center gap-1.5 transition-colors ${
                    hasDigit
                      ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                      : "text-[var(--color-mute)]"
                  }`}
                >
                  <span className="w-3 text-center">{hasDigit ? "✓" : "•"}</span>
                  <span>Number (0-9)</span>
                </div>
                <div
                  className={`col-span-2 flex items-center gap-1.5 transition-colors ${
                    hasSymbol
                      ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                      : "text-[var(--color-mute)]"
                  }`}
                >
                  <span className="w-3 text-center">{hasSymbol ? "✓" : "•"}</span>
                  <span>Special symbol (!@#$%^&*...)</span>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--color-ink)] mb-1">
                Confirm New Password
              </label>
              <PasswordInput
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (passwordError) setPasswordError(null);
                }}
                placeholder="Re-enter new password"
                required
              />

              {/* Real-time Match Indicator */}
              {confirmPassword.length > 0 && (
                <div className="mt-1.5">
                  {passwordsMatch ? (
                    <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 size={13} className="shrink-0" />
                      Passwords match
                    </div>
                  ) : (
                    <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                      <XCircle size={13} className="shrink-0" />
                      Passwords do not match
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--color-hairline)]">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPasswordModalOpen(false)}
                disabled={isPendingPassword}
                className="cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={isPendingPassword}
                disabled={!isPasswordFormValid || isPendingPassword}
                className="cursor-pointer"
              >
                Update Password
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
