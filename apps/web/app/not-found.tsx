"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { isProtectedRoute } from "@reachinternational/permissions";
import { SearchX, ArrowLeft, Home, PackageSearch } from "lucide-react";
import { ReachInternationalLogo } from "@/components/branding";

export default function NotFound() {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const isAppContext = isProtectedRoute(pathname);
  const homeHref = isAppContext ? "/dashboard" : "/";
  const homeLabel = isAppContext ? "Back to Dashboard" : "Back to Home";

  return (
    <div className="flex min-h-screen w-full flex-col bg-[var(--color-canvas)] text-[var(--color-ink)] items-center justify-between p-4 sm:p-6 lg:p-8">
      {/* Top Header Branding */}
      <header className="w-full max-w-5xl flex items-center justify-center sm:justify-start py-2">
        <Link
          href={homeHref}
          className="hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284c7] rounded-lg p-1"
        >
          <ReachInternationalLogo variant="full" size={28} />
        </Link>
      </header>

      {/* Main Content Area */}
      <main className="flex flex-1 flex-col items-center justify-center w-full my-auto py-6 sm:py-10">
        <div className="w-full max-w-sm sm:max-w-md md:max-w-lg lg:max-w-xl rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-6 sm:p-8 md:p-12 shadow-[var(--shadow-whisper)] flex flex-col items-center text-[var(--color-ink)] transition-all duration-200">
          {/* Badge */}
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-3.5 py-1.5 font-mono text-xs font-medium text-[var(--color-mute)] mb-4 sm:mb-6">
            <SearchX className="size-4 text-rose-500" aria-hidden="true" />
            <span>404 — Page Not Found</span>
          </div>

          {/* Animated SVG Face Component (Preserved Motion Polish) */}
          <div className="my-custom-face-container text-[var(--color-ink)] w-full max-w-[140px] sm:max-w-[180px] md:max-w-[210px] mx-auto mb-4 sm:mb-6">
            <svg className="face text-[var(--color-ink)] w-full h-auto" viewBox="0 0 320 380" aria-hidden="true">
              <g
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={25}
              >
                <g className="face__eyes" transform="translate(0,112.5)">
                  <g transform="translate(15,0)">
                    <polyline className="face__eye-lid" points="37,0 0,120 75,120" />
                    <polyline
                      className="face__pupil"
                      points="55,120 55,155"
                      strokeDasharray="35 35"
                    />
                  </g>
                  <g transform="translate(230,0)">
                    <polyline className="face__eye-lid" points="37,0 0,120 75,120" />
                    <polyline
                      className="face__pupil"
                      points="55,120 55,155"
                      strokeDasharray="35 35"
                    />
                  </g>
                </g>
                <rect
                  className="face__nose"
                  x="132.5"
                  y="112.5"
                  width={55}
                  height={155}
                  rx={4}
                  ry={4}
                />
                <g transform="translate(65,334)" strokeDasharray="102 102">
                  <path className="face__mouth-left" d="M 0 30 C 0 30 40 0 95 0" />
                  <path className="face__mouth-right" d="M 95 0 C 150 0 190 30 190 30" />
                </g>
              </g>
            </svg>
          </div>

          {/* Title and Explanation */}
          <h1 className="text-xl sm:text-2xl md:text-3xl font-semibold tracking-tight text-[var(--color-ink)] mb-2 sm:mb-3 text-center">
            Looks like you&apos;re lost
          </h1>

          <p className="text-xs sm:text-sm text-[var(--color-mute)] leading-relaxed max-w-xs sm:max-w-sm md:max-w-md text-center mb-6 sm:mb-8">
            {isAppContext
              ? "The workspace route or record you requested could not be found, has been archived, or was moved."
              : "The page or equipment listing you are looking for may have been removed, renamed, or is temporarily unavailable."}
          </p>

          {/* Action Buttons (44px min touch targets) */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 w-full sm:w-auto">
            {isAppContext ? (
              <button
                type="button"
                onClick={() => router.back()}
                className="inline-flex items-center justify-center gap-1.5 w-full sm:w-auto min-w-[140px] min-h-[44px] px-4 rounded-sm border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-xs font-semibold text-[var(--color-ink)] transition-colors cursor-pointer"
              >
                <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
                <span>Go Back</span>
              </button>
            ) : (
              <Link
                href="/equipment"
                className="inline-flex items-center justify-center gap-1.5 w-full sm:w-auto min-w-[150px] min-h-[44px] px-4 rounded-sm border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-xs font-semibold text-[var(--color-ink)] transition-colors"
              >
                <PackageSearch className="size-4 shrink-0" aria-hidden="true" />
                <span>Browse Equipment</span>
              </Link>
            )}

            <Link
              href={homeHref}
              className="inline-flex items-center justify-center gap-1.5 w-full sm:w-auto min-w-[150px] min-h-[44px] px-5 rounded-sm bg-[var(--color-ink)] text-[var(--color-canvas)] hover:opacity-90 text-xs font-semibold transition-opacity"
            >
              <Home className="size-4 shrink-0" aria-hidden="true" />
              <span>{homeLabel}</span>
            </Link>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="w-full max-w-5xl text-center py-4 text-xs text-[var(--color-mute)] border-t border-[var(--color-hairline)]">
        REACH INTERNATIONAL &copy; {new Date().getFullYear()} — Reaching All Heights
      </footer>
    </div>
  );
}
