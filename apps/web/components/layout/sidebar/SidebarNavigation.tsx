"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
} from "@/components/ui/Sidebar";
import { NavigationItem } from "./NavigationItem";
import type { NavItem } from "./types";

interface SidebarNavigationProps {
  items: NavItem[];
  collapsed: boolean;
}

type NavSectionId = "operations" | "management" | "system";

const SECTION_META: readonly { id: NavSectionId; label: string }[] = [
  { id: "operations", label: "Core Operations" },
  { id: "management", label: "Team & Commercial" },
  { id: "system", label: "System" },
];

const ITEM_SECTION_MAP: Record<string, NavSectionId> = {
  "/dashboard": "operations",
  "/machines": "operations",
  "/operations": "operations",
  "/running-logs": "operations",
  "/clients": "operations",
  "/users": "management",
  "/approvals": "management",
  "/attendance": "management",
  "/payroll": "management",
  "/admin/sales/rfq": "management",
  "/marketing/equipment": "management",
  "/hiring/jobs": "management",
  "/audit": "system",
  "/settings": "system",
};

export function SidebarNavigation({ items, collapsed }: SidebarNavigationProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [flyoutState, setFlyoutState] = useState<{
    href: string;
    collapsed: boolean;
    pathname: string;
  } | null>(null);
  const [openMenus, setOpenMenus] = useState<Record<string, boolean>>({});

  const flyoutHref =
    flyoutState &&
    flyoutState.collapsed === collapsed &&
    flyoutState.pathname === pathname
      ? flyoutState.href
      : null;

  const setFlyoutHref = useCallback(
    (href: string | null) => {
      setFlyoutState(href ? { href, collapsed, pathname } : null);
    },
    [collapsed, pathname]
  );

  // Handle Escape key to close flyout
  useEffect(() => {
    if (!flyoutHref) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFlyoutState(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [flyoutHref]);

  const sections = useMemo(() => {
    if (items.length <= 6) {
      return [{ id: "operations" as const, label: "Core Operations", items }];
    }

    const buckets: Record<NavSectionId, NavItem[]> = {
      operations: [],
      management: [],
      system: [],
    };

    for (const item of items) {
      const baseHref = item.href.split("?")[0];
      const sectionId = ITEM_SECTION_MAP[baseHref] ?? "operations";
      buckets[sectionId].push(item);
    }

    return SECTION_META.filter((section) => buckets[section.id].length > 0).map(
      (section) => ({
        ...section,
        items: buckets[section.id],
      })
    );
  }, [items]);

  return (
    <SidebarContent>
      {sections.map((section, sectionIdx) => (
        <SidebarGroup key={section.id}>
          <SidebarGroupLabel hideDividerWhenCollapsed={sectionIdx === 0}>
            {section.label}
          </SidebarGroupLabel>
          <SidebarMenu>
            {section.items.map((item) => {
              const defaultTab = item.subItems ? item.subItems[0].tab : "";
              const currentTab = searchParams.get("tab") || defaultTab;
              const baseHref = item.href.split("?")[0];
              const isTabMatch = item.href.includes("?")
                ? searchParams.get("tab") ===
                  new URLSearchParams(item.href.split("?")[1]).get("tab")
                : !searchParams.get("tab") || searchParams.get("tab") !== "history";

              const isSubActive = Boolean(
                item.subItems?.some((sub) =>
                  sub.href ? pathname.startsWith(sub.href) : false
                )
              );

              const isActive =
                ((pathname === baseHref ||
                  (baseHref !== "/" && pathname.startsWith(baseHref))) &&
                  isTabMatch) ||
                isSubActive;

              const isMenuOpen =
                openMenus[item.href] !== undefined ? openMenus[item.href] : isActive;

              return (
                <NavigationItem
                  key={item.href}
                  item={item}
                  collapsed={collapsed}
                  pathname={pathname}
                  currentTab={currentTab}
                  isMenuOpen={isMenuOpen}
                  onToggleMenu={(open) =>
                    setOpenMenus((prev) => ({ ...prev, [item.href]: open }))
                  }
                  flyoutHref={flyoutHref}
                  setFlyoutHref={setFlyoutHref}
                />
              );
            })}
          </SidebarMenu>
        </SidebarGroup>
      ))}
    </SidebarContent>
  );
}
