"use client";

import React, { useActionState, useEffect, useState } from "react";
import { AnimatedMail, AnimatedSend } from "@/components/ui/animated-icons";
import { SettingsCard } from "./SettingsCard";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Alert } from "@/components/ui/Alert";
import { useToast } from "@/components/ui/Toast";
import { SettingsShell } from "./SettingsShell";
import { forgotPassword, type AuthFormState } from "@/app/actions/auth";
import { haptics } from "@/lib/haptics";

export interface AccountForgotPasswordClientProps {
  defaultEmail: string;
}

const INITIAL_STATE: AuthFormState = {};

/**
 * Authenticated Forgot Password helper matching Mobile (apps/mobile/app/(app)/settings/account/forgot-password.tsx).
 */
export function AccountForgotPasswordClient({
  defaultEmail,
}: AccountForgotPasswordClientProps) {
  const { toast } = useToast();
  const [email, setEmail] = useState(defaultEmail);
  const [state, formAction, isPending] = useActionState(
    forgotPassword,
    INITIAL_STATE
  );

  useEffect(() => {
    if (state.message) {
      haptics.success();
      toast("success", "Reset Link Dispatched", state.message);
    } else if (state.error) {
      haptics.error();
      toast("error", "Reset Failed", state.error);
    }
  }, [state.message, state.error, toast]);

  return (
    <SettingsShell
      title="Forgot Password"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "Account", href: "/settings/account" },
        { label: "Forgot Password" },
      ]}
    >
      <SettingsCard padding="panel">
        <form action={formAction} className="flex flex-col gap-5" noValidate>
          {state.message && (
            <Alert variant="success" title="Instructions Sent">
              {state.message}
            </Alert>
          )}
          {state.error && (
            <Alert variant="error" title="Unable to Send Link">
              {state.error}
            </Alert>
          )}

          <Input
            id="forgot-password-email"
            name="email"
            type="email"
            label="Account Email Address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@company.com"
            icon={<AnimatedMail size={16} />}
            hint="We'll email a recovery link to this address if active."
            error={state.fieldErrors?.email}
            required
          />

          <div className="pt-1">
            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={isPending}
              disabled={!email.trim() || isPending}
              icon={<AnimatedSend size={16} />}
              data-testid="submit-forgot-password"
            >
              Send Reset Link
            </Button>
          </div>
        </form>
      </SettingsCard>
    </SettingsShell>
  );
}
