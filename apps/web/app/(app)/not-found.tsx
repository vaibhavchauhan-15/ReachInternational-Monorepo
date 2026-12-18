"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { SearchX, ArrowLeft, Home } from "lucide-react";

export default function AppNotFound() {
  const router = useRouter();

  return (
    <div className="min-h-[65vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-6 sm:p-8 text-center shadow-[var(--shadow-whisper)]">
        <div className="inline-flex items-center gap-2 rounded-full border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-3 py-1 font-mono text-[11px] font-medium text-[var(--color-mute)] mb-5">
          <SearchX className="size-3.5 text-rose-500" aria-hidden="true" />
          <span>404 · Not Found</span>
        </div>

        <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-[var(--color-ink)]">
          Record or Page Not Found
        </h1>

        <p className="mt-2 text-xs sm:text-sm text-[var(--color-mute)] leading-relaxed">
          The requested record or workspace page does not exist, has been archived, or its link has changed.
        </p>

        <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => router.back()}
            className="inline-flex items-center justify-center gap-1.5 w-full sm:w-auto min-h-[44px] px-4 rounded-sm border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-xs font-semibold text-[var(--color-ink)] transition-colors cursor-pointer"
          >
            <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Go Back</span>
          </button>

          <Link
            href="/dashboard"
            className="inline-flex items-center justify-center gap-1.5 w-full sm:w-auto min-h-[44px] px-4 rounded-sm bg-[var(--color-ink)] text-[var(--color-canvas)] hover:opacity-90 text-xs font-semibold transition-opacity"
          >
            <Home className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Back to Home</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
