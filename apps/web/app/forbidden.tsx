"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isProtectedRoute } from "@reachinternational/permissions";
import { ShieldAlert, Home } from "lucide-react";
import { ReachInternationalLogo } from "@/components/branding";

export default function Forbidden() {
  const pathname = usePathname() || "/";
  const isAppContext = isProtectedRoute(pathname);
  const homeHref = isAppContext ? "/dashboard" : "/";
  const homeLabel = isAppContext ? "Back to Dashboard" : "Back to Home";

  return (
    <div className="flex min-h-screen w-full flex-col bg-[var(--color-canvas)] text-[var(--color-ink)] items-center justify-between p-4 sm:p-6 lg:p-8">
      <header className="w-full max-w-5xl flex items-center justify-center sm:justify-start py-2">
        <Link href={homeHref} className="hover:opacity-90 transition-opacity rounded-lg p-1">
          <ReachInternationalLogo variant="full" size={28} />
        </Link>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center w-full my-auto py-8">
        <div className="w-full max-w-md rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-6 sm:p-8 text-center shadow-[var(--shadow-whisper)]">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/25 bg-amber-500/10 px-3 py-1 font-mono text-[11px] font-medium text-amber-700 dark:text-amber-400 mb-5">
            <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
            <span>403 · Access Denied</span>
          </div>

          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-[var(--color-ink)]">
            Unauthorized Access
          </h1>

          <p className="mt-2 text-xs sm:text-sm text-[var(--color-mute)] leading-relaxed">
            You do not have permission to view this page or resource.
          </p>

          <div className="mt-6 flex justify-center">
            <Link
              href={homeHref}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-5 rounded-sm bg-[var(--color-ink)] text-[var(--color-canvas)] hover:opacity-90 text-xs font-semibold transition-opacity"
            >
              <Home className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{homeLabel}</span>
            </Link>
          </div>
        </div>
      </main>

      <footer className="w-full max-w-5xl text-center py-4 text-xs text-[var(--color-mute)] border-t border-[var(--color-hairline)]">
        REACH INTERNATIONAL &copy; {new Date().getFullYear()} — Reaching All Heights
      </footer>
    </div>
  );
}
