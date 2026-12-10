"use client";

import { useState, useEffect, useCallback } from "react";
import type { User } from "@/lib/types/database";
import { AppSidebar, SIDEBAR_WIDTH_EXPANDED, SIDEBAR_WIDTH_COLLAPSED } from "@/components/layout/AppSidebar";
import { BottomNav } from "@/components/navigation/BottomNav";
import { MobileRouteTransitionShell } from "@/components/navigation/MobileRouteTransitionShell";
import { MobilePageHeader } from "@/components/layout/MobilePageHeader";
import { SidebarProvider } from "@/components/ui/Sidebar";
import { CurrentUserProvider } from "@/components/auth/CurrentUserContext";
import { NotificationProvider } from "@/components/notifications/NotificationContext";
import { PageActionProvider } from "@/components/layout/PageActionContext";
import { cn } from "@/lib/utils";

export function AppShellClient({
  user,
  defaultCollapsed = false,
  children,
}: {
  user: User;
  defaultCollapsed?: boolean;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [isInteractive, setIsInteractive] = useState(false);

  const saveSidebarState = useCallback((next: boolean) => {
    try {
      localStorage.setItem("reachinternational_sidebar_collapsed", String(next));
      document.cookie = `reachinternational_sidebar_collapsed=${next}; path=/; max-age=31536000; SameSite=Lax`;
      if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.classList.toggle("sidebar-collapsed", next);
        document.documentElement.style.setProperty(
          "--sidebar-width",
          next ? `${SIDEBAR_WIDTH_COLLAPSED}px` : `${SIDEBAR_WIDTH_EXPANDED}px`
        );
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("reachinternational_sidebar_collapsed");
      if (saved !== null) {
        const isSavedCollapsed = saved === "true";
        document.cookie = `reachinternational_sidebar_collapsed=${isSavedCollapsed}; path=/; max-age=31536000; SameSite=Lax`;
        if (isSavedCollapsed !== collapsed) {
          // eslint-disable-next-line react-hooks/set-state-in-effect
          setCollapsed(isSavedCollapsed);
        }
      } else {
        localStorage.setItem("reachinternational_sidebar_collapsed", String(defaultCollapsed));
        document.cookie = `reachinternational_sidebar_collapsed=${defaultCollapsed}; path=/; max-age=31536000; SameSite=Lax`;
      }
    } catch {
      // ignore
    }

    // Enable smooth animations for user-initiated clicks only after initial hydration & paint
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setIsInteractive(true);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [defaultCollapsed]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSidebar = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      saveSidebarState(next);
      return next;
    });
  }, [saveSidebarState]);

  const setCollapsedState = useCallback((collapsedValue: boolean) => {
    setCollapsed(collapsedValue);
    saveSidebarState(collapsedValue);
  }, [saveSidebarState]);

  return (
    <CurrentUserProvider user={user}>
      <NotificationProvider>
        <PageActionProvider>
          <SidebarProvider
          defaultCollapsed={defaultCollapsed}
          collapsed={collapsed}
          onCollapsedChange={setCollapsedState}
          isInteractive={isInteractive}
        >
      <div
        className="min-h-screen flex flex-col bg-[var(--color-canvas)]"
        style={
          {
            "--sidebar-width": collapsed
              ? `${SIDEBAR_WIDTH_COLLAPSED}px`
              : `${SIDEBAR_WIDTH_EXPANDED}px`,
          } as React.CSSProperties
        }
      >
        {/* Desktop Left Sidebar */}
        <AppSidebar
          user={user}
          collapsed={collapsed}
          onToggleCollapse={toggleSidebar}
        />

        {/* Mobile Bottom Navigation Bar */}
        <BottomNav role={user.role} user={{ full_name: user.full_name, email: user.email || '' }} />

        {/* Main Workspace Column */}
        <div
          className={cn(
            "flex-1 flex flex-col min-w-0 max-w-full",
            collapsed ? "md:pl-[64px]" : "md:pl-[256px]",
            isInteractive
              ? "transition-[padding-left] duration-[360ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
              : "transition-none"
          )}
        >
          <MobilePageHeader userRole={user.role} />

        {/* Main Content Viewport */}
          <main
            id="main-content"
            data-primary-scroll="true"
            className="flex-1 w-full max-w-full px-3 sm:px-6 pt-2 md:pt-5 pb-28 md:pb-20"
          >
            <MobileRouteTransitionShell>
              {children}
            </MobileRouteTransitionShell>
          </main>
        </div>
      </div>
          </SidebarProvider>
        </PageActionProvider>
      </NotificationProvider>
    </CurrentUserProvider>
  );
}
