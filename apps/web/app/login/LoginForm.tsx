"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import {
  AnimatedMail,
  AnimatedLock,
} from "@/components/ui/animated-icons";
import { login, type AuthFormState } from "@/app/actions/auth";
import {
  Button,
  Input,
  Alert,
  ReachInternationalLogo,
} from "@/components/ui";
import { trackLogin, trackEvent } from "@/lib/analytics";

const REMEMBERED_EMAIL_STORAGE_KEY = "reach_remembered_email";

function readRememberedEmail(): string | null {
  try {
    const savedEmail = window.localStorage.getItem(REMEMBERED_EMAIL_STORAGE_KEY);
    return savedEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(savedEmail) ? savedEmail : null;
  } catch {
    return null;
  }
}

function syncRememberedEmail(shouldRemember: boolean, value?: string): void {
  try {
    if (shouldRemember && value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      window.localStorage.setItem(REMEMBERED_EMAIL_STORAGE_KEY, value);
    } else {
      window.localStorage.removeItem(REMEMBERED_EMAIL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
}

const EMAIL_HIGHLIGHT_ERRORS = new Set([
  "Invalid email or password.",
  "Account deactivated. Contact administrator.",
  "Account pending administrator approval.",
  "Profile not found. Contact administrator.",
  "Account is not active. Contact administrator.",
]);

const ALLOWED_URL_ERROR_MESSAGES: Record<string, string> = {
  account_pending: "Account pending administrator approval.",
  account_inactive: "Account deactivated. Contact administrator.",
  profile_not_found: "Profile not found. Contact administrator.",
  session_expired: "Your session has expired. Please sign in again.",
  unauthorized: "Authentication required. Please sign in.",
  missing_code: "No authorization code or recovery token found.",
  invalid_code: "Invalid or expired verification link.",
};

const ALLOWED_URL_INFO_MESSAGES: Record<string, string> = {
  password_reset: "Password reset successful! Please sign in with your new password.",
  registration_submitted:
    "Registration request submitted successfully! Your account is pending administrator approval. After approval from the administrator, you can log in.",
  signed_out: "You have been signed out cleanly.",
  account_created: "Account created successfully. You can now sign in.",
  email_confirmed: "Email verified successfully. Please sign in.",
};

export function LoginFormClient() {
  const searchParams = useSearchParams();
  const urlError = searchParams.get("error");
  const urlMessage = searchParams.get("message");

  // Forward any recovery parameters arriving at /login to dedicated /reset-password route
  useEffect(() => {
    if (typeof window !== "undefined") {
      const hash = window.location.hash;
      const search = window.location.search;
      if (
        hash.includes("type=recovery") ||
        hash.includes("access_token=") ||
        searchParams.get("type") === "recovery" ||
        searchParams.has("code") ||
        searchParams.has("token_hash") ||
        searchParams.get("reset") === "true"
      ) {
        window.location.replace(`/reset-password${search}${hash}`);
      }
    }
  }, [searchParams]);

  const resolvedUrlError = urlError && urlError in ALLOWED_URL_ERROR_MESSAGES
    ? ALLOWED_URL_ERROR_MESSAGES[urlError]
    : null;

  const resolvedUrlMessage = urlMessage && urlMessage in ALLOWED_URL_INFO_MESSAGES
    ? ALLOWED_URL_INFO_MESSAGES[urlMessage]
    : null;

  const [state, setState] = useState<AuthFormState>({});
  const [pending, setPending] = useState(false);
  const isSubmittingRef = useRef(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const savedEmail = readRememberedEmail();
    if (savedEmail) {
      setEmail((prev) => prev || savedEmail);
      setRememberMe(true);
    }
  }, []);

  const handleEmailChange = (val: string) => {
    setEmail(val);
    if (state.error) {
      setState((prev) => ({ ...prev, error: undefined }));
    }
    if (fieldErrors.email) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy.email;
        return copy;
      });
    }
  };

  const handlePasswordChange = (val: string) => {
    setPassword(val);
    if (state.error) {
      setState((prev) => ({ ...prev, error: undefined }));
    }
    if (fieldErrors.password) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy.password;
        return copy;
      });
    }
  };

  function isRedirectError(error: unknown): boolean {
    if (typeof error !== "object" || error === null) return false;
    const err = error as Record<string, unknown>;
    if (typeof err.digest === "string" && err.digest.startsWith("NEXT_REDIRECT")) {
      return true;
    }
    if (err.message === "NEXT_REDIRECT") {
      return true;
    }
    return false;
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isSubmittingRef.current || pending) return;
    isSubmittingRef.current = true;
    setPending(true);
    setState({});
    setFieldErrors({});

    const formData = new FormData(e.currentTarget);
    const submittedEmail = ((formData.get("email") as string) || "").trim().toLowerCase();
    const wantsRemember = formData.get("remember") === "on" || rememberMe;
    const previousRememberedEmail = readRememberedEmail();

    // Persist email prior to Server Action redirect so navigation unmount cannot drop it; restored on failure
    syncRememberedEmail(wantsRemember, submittedEmail);

    try {
      const result = await login({}, formData);
      if (!result) {
        trackLogin("credentials");
        return;
      }
      setState(result);

      if (result.fieldErrors) {
        setFieldErrors(result.fieldErrors);
      } else {
        setFieldErrors({});
      }

      if (result.fieldValues) {
        if (result.fieldValues.email !== undefined) setEmail(result.fieldValues.email);
        if (result.fieldValues.password !== undefined) setPassword(result.fieldValues.password);
      }

      if (result.error) {
        syncRememberedEmail(Boolean(previousRememberedEmail), previousRememberedEmail || undefined);
        trackEvent("login_failed", { reason: result.error });
      }

      isSubmittingRef.current = false;
      setPending(false);
    } catch (err: unknown) {
      if (isRedirectError(err)) {
        trackLogin("credentials");
        // Next.js server-action transport handles the redirect; avoid rethrowing an unhandled rejection from DOM submit
        return;
      }
      syncRememberedEmail(Boolean(previousRememberedEmail), previousRememberedEmail || undefined);
      trackEvent("login_failed", { reason: "unexpected_exception" });
      isSubmittingRef.current = false;
      setPending(false);
      setState({ error: "An unexpected error occurred. Please try again." });
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      className="w-full max-w-md sm:max-w-[480px] lg:max-w-[500px] bg-[var(--color-canvas-elevated)] rounded-2xl border border-[var(--color-hairline)] p-5 sm:p-7 md:p-8 shadow-2xl text-[var(--color-ink)] relative overflow-hidden"
    >
      {/* Mobile Only: Top Header Logo */}
      <div className="flex lg:hidden flex-col items-center justify-center mb-4 sm:mb-6">
        <Link href="/" className="flex items-center group focus:outline-none" aria-label="Reach International">
          <ReachInternationalLogo variant="full" size={28} />
        </Link>
      </div>

      {/* Card Header */}
      <div className="mb-4 sm:mb-6">
            <h2 className="text-xl sm:text-2xl md:text-[26px] font-bold tracking-tight text-[var(--color-ink)]">
              Welcome back
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[var(--color-mute)]">
              Sign in to access fleet operations &amp; shift logs
            </p>
          </div>

          {/* Global Error Banner */}
          {(state.error || resolvedUrlError) && Object.keys(fieldErrors).length === 0 && (
            <div className="mb-4 sm:mb-5">
              <Alert variant="error">
                {state.error || resolvedUrlError}
              </Alert>
            </div>
          )}

          {/* Global Success Banner */}
          {resolvedUrlMessage && !state.error && !resolvedUrlError && (
            <div className="mb-4 sm:mb-5">
              <Alert variant="success">
                {resolvedUrlMessage}
              </Alert>
            </div>
          )}

          {/* Login Form */}
          <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 sm:gap-4">
            {/* Email Address Input */}
            <Input
              id="login-email"
              name="email"
              label="Email address"
              type="email"
              value={email}
              onChange={(e) => handleEmailChange(e.target.value)}
              placeholder="user@reachinternational.co.in"
              required
              autoComplete="email"
              error={
                fieldErrors.email ||
                (Object.keys(fieldErrors).length === 0 &&
                state.error &&
                EMAIL_HIGHLIGHT_ERRORS.has(state.error)
                  ? true
                  : undefined)
              }
              icon={<AnimatedMail size={15} />}
            />

            {/* Password Input */}
            <Input
              id="login-password"
              name="password"
              label="Password"
              type="password"
              value={password}
              onChange={(e) => handlePasswordChange(e.target.value)}
              placeholder="••••••••••••"
              required
              autoComplete="current-password"
              error={
                fieldErrors.password ||
                (Object.keys(fieldErrors).length === 0 && state.error === "Invalid email or password."
                  ? true
                  : undefined)
              }
              icon={<AnimatedLock size={15} />}
            />

            {/* Remember Me & Forgot Password Row */}
            <div className="flex items-center justify-between pt-0.5">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  name="remember"
                  checked={rememberMe}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setRememberMe(next);
                    if (!next) {
                      syncRememberedEmail(false);
                    }
                  }}
                  className="h-4 w-4 rounded-[4px] border border-[var(--color-hairline)] bg-[var(--color-canvas)] accent-sky-600 cursor-pointer focus:ring-0"
                />
                <span className="text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)] transition-colors">
                  Remember me
                </span>
              </label>
              <Link
                href="/forgot-password"
                className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline transition-colors"
              >
                Forgot password?
              </Link>
            </div>

            {/* Sign In Button */}
            <div className="pt-1.5 sm:pt-2">
              <Button
                type="submit"
                variant="primary"
                size="lg"
                fullWidth
                loading={pending}
                className="h-11 sm:h-11.5 text-xs sm:text-sm font-semibold rounded-lg sm:rounded-[9px]"
              >
                Sign in
              </Button>
            </div>
          </form>

          {/* Card Footer: Request Access */}
          <div className="mt-5 sm:mt-6 pt-4 sm:pt-5 border-t border-[var(--color-hairline)] flex items-center justify-center gap-1.5 text-xs sm:text-[13px]">
            <span className="text-[var(--color-mute)]">
              Don&apos;t have access?
            </span>
            <Link
              href="/signup"
              className="font-semibold text-sky-700 dark:text-sky-400 hover:underline transition-colors"
            >
              Request access
            </Link>
          </div>
    </motion.div>
  );
}
