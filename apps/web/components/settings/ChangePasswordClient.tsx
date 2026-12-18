"use client";

import React, { useMemo, useState } from "react";
import {
  AnimatedCheckCircle2,
  AnimatedKeyRound,
} from "@/components/ui/animated-icons";
import { SettingsCard } from "./SettingsCard";
import { Button } from "@/components/ui/Button";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Alert } from "@/components/ui/Alert";
import { useToast } from "@/components/ui/Toast";
import { SettingsShell } from "./SettingsShell";
import { changePasswordAction } from "@/app/actions/auth";
import { haptics } from "@/lib/haptics";

function evaluatePasswordStrength(password: string) {
  const checks = {
    minLength: password.length >= 8,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasNumber: /\d/.test(password),
  };

  const passedCount = Object.values(checks).filter(Boolean).length;
  const label =
    passedCount <= 1
      ? "Very Weak"
      : passedCount === 2
        ? "Fair"
        : passedCount === 3
          ? "Good"
          : "Strong";

  const barColor =
    passedCount <= 1
      ? "bg-rose-500"
      : passedCount === 2
        ? "bg-amber-500"
        : passedCount === 3
          ? "bg-sky-500"
          : "bg-emerald-500";

  return {
    checks,
    passedCount,
    isStrong: passedCount === 4,
    label,
    barColor,
  };
}

/**
 * Dedicated Password Update screen matching Mobile (apps/mobile/app/(app)/settings/account/change-password.tsx).
 */
export function ChangePasswordClient() {
  const { toast } = useToast();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const strength = useMemo(
    () => evaluatePasswordStrength(newPassword),
    [newPassword]
  );

  const passwordsMatch =
    confirmPassword.length > 0 && newPassword === confirmPassword;
  const confirmMismatch =
    confirmPassword.length > 0 && newPassword !== confirmPassword;

  const canSubmit =
    Boolean(currentPassword) &&
    strength.isStrong &&
    passwordsMatch &&
    !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await changePasswordAction({
        currentPassword,
        newPassword,
      });

      if (!res.success) {
        haptics.error();
        const msg = res.error || "Unable to update password.";
        setFeedback({ type: "error", text: msg });
        toast("error", "Password Update Failed", msg);
        return;
      }

      haptics.success();
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setFeedback({
        type: "success",
        text: "Your password has been updated and a security confirmation has been recorded.",
      });
      toast("success", "Password Updated", "Your new password is active immediately.");
    } catch {
      haptics.error();
      setFeedback({
        type: "error",
        text: "Network error while updating your password. Please try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SettingsShell
      title="Change Password"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "Account", href: "/settings/account" },
        { label: "Change Password" },
      ]}
    >
      <SettingsCard padding="panel">
        <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
          {feedback && (
            <Alert
              variant={feedback.type}
              title={feedback.type === "success" ? "Password Updated" : "Update Error"}
              onDismiss={() => setFeedback(null)}
            >
              {feedback.text}
            </Alert>
          )}

          <PasswordInput
            id="current-password"
            name="currentPassword"
            label="Current Password"
            placeholder="Enter your existing password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            showLockIcon
            autoComplete="current-password"
            required
          />

          <div className="flex flex-col gap-3">
            <PasswordInput
              id="new-password"
              name="newPassword"
              label="New Password"
              placeholder="Minimum 8 characters with mixed case & digits"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              showLockIcon
              autoComplete="new-password"
              required
            />

            {newPassword.length > 0 && (
              <div
                className="rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas)] p-3.5 flex flex-col gap-2.5"
                aria-live="polite"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--color-mute)]">
                    Password Strength
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[var(--color-ink)]">
                    {strength.label}
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                  {[1, 2, 3, 4].map((step) => (
                    <span
                      key={step}
                      className={`h-1.5 rounded-full transition-colors ${
                        step <= strength.passedCount
                          ? strength.barColor
                          : "bg-[var(--color-hairline)]"
                      }`}
                    />
                  ))}
                </div>

                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5 text-xs">
                  {[
                    { ok: strength.checks.minLength, label: "At least 8 characters" },
                    { ok: strength.checks.hasUpper, label: "One uppercase letter (A-Z)" },
                    { ok: strength.checks.hasLower, label: "One lowercase letter (a-z)" },
                    { ok: strength.checks.hasNumber, label: "One numeric digit (0-9)" },
                  ].map((rule) => (
                    <li
                      key={rule.label}
                      className={`flex items-center gap-1.5 ${
                        rule.ok
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-[var(--color-mute)]"
                      }`}
                    >
                      {rule.ok ? (
                        <AnimatedCheckCircle2 size={14} className="shrink-0" aria-hidden="true" />
                      ) : (
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-current opacity-50 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>{rule.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <PasswordInput
            id="confirm-password"
            name="confirmPassword"
            label="Confirm New Password"
            placeholder="Re-enter your new password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            showLockIcon
            autoComplete="new-password"
            error={confirmMismatch ? "Passwords do not match" : undefined}
            hint={passwordsMatch ? "Passwords match cleanly." : undefined}
            required
          />

          <div className="pt-1">
            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={isSubmitting}
              disabled={!canSubmit}
              icon={<AnimatedKeyRound size={16} />}
              data-testid="submit-change-password"
            >
              Update Password
            </Button>
          </div>
        </form>
      </SettingsCard>
    </SettingsShell>
  );
}
