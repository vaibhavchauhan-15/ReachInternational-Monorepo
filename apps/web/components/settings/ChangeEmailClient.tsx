"use client";

import React, { useState } from "react";
import {
  AnimatedMail,
  AnimatedMailCheck,
  AnimatedShieldCheck,
} from "@/components/ui/animated-icons";
import { SettingsCard, SettingsIconBadge } from "./SettingsCard";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Badge } from "@/components/ui/Badge";
import { Alert } from "@/components/ui/Alert";
import { useToast } from "@/components/ui/Toast";
import { SettingsShell } from "./SettingsShell";
import { changeEmailAction } from "@/app/actions/auth";
import { haptics } from "@/lib/haptics";

export interface ChangeEmailClientProps {
  currentEmail: string;
}

/**
 * Authenticated Email Transfer flow mirroring Mobile (apps/mobile/app/(app)/settings/account/change-email.tsx).
 */
export function ChangeEmailClient({ currentEmail }: ChangeEmailClientProps) {
  const { toast } = useToast();
  const [newEmail, setNewEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const normalizedNew = newEmail.trim().toLowerCase();
  const isSameAsCurrent =
    Boolean(currentEmail) &&
    normalizedNew === currentEmail.trim().toLowerCase();
  const canSubmit =
    Boolean(normalizedNew) &&
    Boolean(currentPassword) &&
    !isSameAsCurrent &&
    !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await changeEmailAction({
        newEmail: normalizedNew,
        currentPassword,
      });

      if (!res.success) {
        haptics.error();
        const errText = res.error || "Unable to initiate email update.";
        setFeedback({ type: "error", text: errText });
        toast("error", "Email Update Failed", errText);
        return;
      }

      haptics.success();
      const okMsg =
        res.message ||
        "Confirmation email dispatched. Check your inbox to complete the change.";
      setFeedback({ type: "success", text: okMsg });
      setCurrentPassword("");
      toast("success", "Verification Sent", "Check your inbox to confirm the new email.");
    } catch {
      haptics.error();
      setFeedback({
        type: "error",
        text: "Network error while requesting email transfer. Please try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SettingsShell
      title="Change Email"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "Account", href: "/settings/account" },
        { label: "Change Email" },
      ]}
    >
      <SettingsCard hoverParent padding="row" className="flex items-center justify-between gap-3.5">
        <div className="flex items-center gap-3.5 min-w-0">
          <SettingsIconBadge icon={AnimatedMailCheck} tone="success" />
          <div className="min-w-0">
            <span className="block font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--color-mute)]">
              Current Verified Email
            </span>
            <span className="block text-sm font-medium text-[var(--color-ink)] truncate mt-0.5">
              {currentEmail || "No email linked"}
            </span>
          </div>
        </div>
        <Badge variant="active" dot className="shrink-0">
          ACTIVE
        </Badge>
      </SettingsCard>

      <SettingsCard padding="panel">
        <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
          {feedback && (
            <Alert
              variant={feedback.type}
              title={
                feedback.type === "success"
                  ? "Confirmation Email Sent"
                  : "Email Update Error"
              }
              onDismiss={() => setFeedback(null)}
            >
              {feedback.text}
            </Alert>
          )}

          <Input
            id="new-email"
            name="newEmail"
            type="email"
            label="New Email Address"
            placeholder="new.email@company.com"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            icon={<AnimatedMail size={16} />}
            error={
              isSameAsCurrent
                ? "New email must differ from your current verified email"
                : undefined
            }
            autoComplete="email"
            required
          />

          <PasswordInput
            id="confirm-email-password"
            name="currentPassword"
            label="Current Password"
            placeholder="Confirm your password to authorize this change"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            showLockIcon
            autoComplete="current-password"
            required
          />

          <div
            data-hover-parent
            className="flex items-start gap-2.5 rounded-[var(--radius-sm)] bg-[var(--color-canvas)] border border-[var(--color-hairline)] px-3.5 py-3 text-xs text-[var(--color-mute)] leading-relaxed"
          >
            <AnimatedShieldCheck
              size={16}
              className="text-[var(--color-primary)] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>
              Your existing email remains active until verified via the confirmation link.
            </span>
          </div>

          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={isSubmitting}
            disabled={!canSubmit}
            icon={<AnimatedMail size={16} />}
            data-testid="submit-change-email"
          >
            Update Email Address
          </Button>
        </form>
      </SettingsCard>
    </SettingsShell>
  );
}
