"use client";

import { useState, useMemo, useCallback, useEffect } from "react";
import { useIsMobileViewport } from "@/lib/navigation/menuStore";
import {
  AnimatedHome,
  AnimatedUsers,
  AnimatedWrench,
  AnimatedGauge,
  AnimatedActivity,
  AnimatedBuilding2,
  AnimatedScrollText,
  AnimatedSettings,
  AnimatedCreditCard,
  AnimatedCalendarCheck,
  AnimatedBriefcase,
  AnimatedFileText,
  AnimatedCheckCheck,
} from "@/components/ui/animated-icons";
import {
  Sidebar,
  SidebarFooter,
  SIDEBAR_WIDTH_EXPANDED,
  SIDEBAR_WIDTH_COLLAPSED,
  useSidebar,
} from "@/components/ui/Sidebar";

import type { NavItem, AppSidebarProps } from "./sidebar/types";
import { SidebarHeader } from "./sidebar/SidebarHeader";
import { QuickAccessTrigger } from "./sidebar/QuickAccessTrigger";
import { SidebarNavigation } from "./sidebar/SidebarNavigation";
import { UserProfileDropdown } from "./sidebar/UserProfileDropdown";
import { MobileSidebarDrawer } from "./sidebar/MobileSidebarDrawer";
import { CommandPalette } from "@/components/ui/CommandPalette";

export { SIDEBAR_WIDTH_EXPANDED, SIDEBAR_WIDTH_COLLAPSED };
export type { NavItem, AppSidebarProps };

export const mainNavItems: NavItem[] = [
  {
    href: "/dashboard",
    label: "Home",
    icon: AnimatedHome,
    roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator"],
  },
  {
    href: "/machines",
    label: "Machines",
    icon: AnimatedWrench,
    roles: ["super_admin", "admin", "manager", "supervisor", "operator"],
  },
  {
    href: "/operations",
    label: "Operations",
    icon: AnimatedGauge,
    roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator"],
  },
  {
    href: "/running-logs",
    label: "Running Logs",
    icon: AnimatedActivity,
    roles: ["super_admin", "admin", "manager", "supervisor", "hr"],
  },
  {
    href: "/clients",
    label: "Clients",
    icon: AnimatedBuilding2,
    roles: ["super_admin", "admin", "manager", "supervisor", "sales"],
  },
  {
    href: "/users",
    label: "Users",
    icon: AnimatedUsers,
    roles: ["super_admin", "admin", "manager", "hr", "supervisor"],
  },
  {
    href: "/approvals",
    label: "Approvals",
    icon: AnimatedCheckCheck,
    roles: ["super_admin", "admin"],
  },
  {
    href: "/attendance",
    label: "Attendance",
    icon: AnimatedCalendarCheck,
    roles: ["super_admin", "admin", "hr", "manager", "supervisor", "operator"],
  },
  {
    href: "/payroll",
    label: "Payroll",
    icon: AnimatedCreditCard,
    roles: ["super_admin", "admin", "hr"],
  },
  {
    href: "/admin/sales/rfq",
    label: "Quote Requests",
    icon: AnimatedFileText,
    roles: ["super_admin", "admin", "sales"],
  },
  {
    href: "/marketing/equipment",
    label: "Marketing",
    icon: AnimatedBriefcase,
    roles: ["super_admin", "admin", "hr", "manager", "marketing"],
    subItems: [
      {
        label: "Equipment Fleet",
        tab: "equipment",
        href: "/marketing/equipment",
        roles: ["super_admin", "admin", "manager", "marketing"],
      },
      {
        label: "Enquiries",
        tab: "enquiries",
        href: "/marketing/equipment/enquiries",
        roles: ["super_admin", "admin", "manager", "marketing"],
      },
      {
        label: "Careers",
        tab: "careers",
        href: "/hiring/jobs",
        roles: ["super_admin", "admin", "hr", "manager"],
      },
      {
        label: "Applications",
        tab: "applications",
        href: "/hiring/applications",
        roles: ["super_admin", "admin", "hr"],
      },
    ],
  },
  {
    href: "/audit",
    label: "Audit Logs",
    icon: AnimatedScrollText,
    roles: ["super_admin", "admin", "manager", "supervisor", "hr"],
  },
  {
    href: "/settings",
    label: "Settings",
    icon: AnimatedSettings,
    roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator", "sales", "marketing"],
  },
];

export function AppSidebar({ user, collapsed, onToggleCollapse }: AppSidebarProps) {
  const isMobileViewport = useIsMobileViewport();
  const [cmdOpen, setCmdOpen] = useState(false);
  const { mobileOpen, setMobileOpen } = useSidebar();

  const handleOpenCmd = useCallback(() => setCmdOpen(true), []);
  const handleCloseCmd = useCallback(() => setCmdOpen(false), []);
  const handleCloseMobileDrawer = useCallback(() => setMobileOpen(false), [setMobileOpen]);

  // Global Ctrl+K / Cmd+K Quick Access shortcut for desktop & tablet viewports
  useEffect(() => {
    if (isMobileViewport) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "k"
      ) {
        const target = event.target as HTMLElement | null;
        if (target?.isContentEditable) return;
        event.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isMobileViewport]);

  const visibleMainItems = useMemo(() => {
    const filtered = mainNavItems
      .filter((item) => !item.roles || item.roles.includes(user.role))
      .map((item) => {
        if (!item.subItems) return item;
        const allowedSubs = item.subItems.filter(
          (sub) => !sub.roles || sub.roles.includes(user.role)
        );
        const primaryHref =
          item.href === "/marketing/equipment" && user.role === "hr"
            ? "/hiring/jobs"
            : item.href;
        return {
          ...item,
          href: primaryHref,
          subItems: allowedSubs,
        };
      });

    if (user.role === "operator") {
      filtered.sort((a, b) => {
        if (a.href === "/dashboard") return -1;
        if (b.href === "/dashboard") return 1;
        if (a.href === "/operations") return -1;
        if (b.href === "/operations") return 1;
        if (a.href === "/machines") return -1;
        if (b.href === "/machines") return 1;
        if (a.href === "/attendance") return -1;
        if (b.href === "/attendance") return 1;
        if (a.href === "/settings") return 1;
        if (b.href === "/settings") return -1;
        return 0;
      });
    }

    return filtered;
  }, [user.role]);

  // Skip hidden desktop sidebar tree & animated icon bridges on mobile viewports (< 768px)
  if (isMobileViewport) {
    return null;
  }

  return (
    <>
      {/* Desktop Main Sidebar */}
      <Sidebar>
        {/* BRAND ZONE */}
        <SidebarHeader
          collapsed={collapsed}
          onToggleCollapse={onToggleCollapse}
        />

        {/* QUICK ACCESS ZONE */}
        <QuickAccessTrigger
          collapsed={collapsed}
          onOpenCommandPalette={handleOpenCmd}
        />

        {/* NAVIGATION ZONE */}
        <SidebarNavigation
          items={visibleMainItems}
          collapsed={collapsed}
        />

        {/* FOOTER USER PROFILE */}
        <SidebarFooter>
          <UserProfileDropdown
            user={user}
            collapsed={collapsed}
          />
        </SidebarFooter>
      </Sidebar>

      {/* Mobile Drawer (Visible on Viewport < 768px when toggled) */}
      <MobileSidebarDrawer
        user={user}
        items={visibleMainItems}
        isOpen={mobileOpen}
        onClose={handleCloseMobileDrawer}
      />

      {/* Global Command Palette */}
      <CommandPalette
        isOpen={cmdOpen}
        onClose={handleCloseCmd}
        userRole={user.role}
      />
    </>
  );
}
