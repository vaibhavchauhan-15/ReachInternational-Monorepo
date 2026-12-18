"use client";

import { haptics } from "@/lib/haptics";

import { useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { SidebarTooltip } from "@/components/ui";
import { cn } from "@/lib/utils";
import {
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuSub,
  SidebarMenuSubItem,
  SidebarMenuSubButton,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  useSidebar,
} from "@/components/ui/Sidebar";
import { CollapsedSidebarFlyout } from "./CollapsedSidebarFlyout";
import type { NavItem } from "./types";

interface NavigationItemProps {
  item: NavItem;
  collapsed: boolean;
  pathname: string;
  currentTab: string;
  isMenuOpen: boolean;
  onToggleMenu: (open: boolean) => void;
  flyoutHref: string | null;
  setFlyoutHref: (href: string | null) => void;
}

const prefetchedSidebarRoutes = new Map<string, number>();
const SIDEBAR_PREFETCH_TTL_MS = 30_000;

export function NavigationItem({
  item,
  collapsed,
  pathname,
  currentTab,
  isMenuOpen,
  onToggleMenu,
  flyoutHref,
  setFlyoutHref,
}: NavigationItemProps) {
  const router = useRouter();
  const { isInteractive } = useSidebar();
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const Icon = item.icon;

  const prefetchRouteOnce = useCallback(
    (href: string) => {
      const now = Date.now();
      const prev = prefetchedSidebarRoutes.get(href);
      if (prev && now - prev < SIDEBAR_PREFETCH_TTL_MS) return;
      prefetchedSidebarRoutes.set(href, now);
      router.prefetch(href);
    },
    [router]
  );

  let isActive = false;
  if (item.href.includes("?")) {
    const [itemPath, itemQuery] = item.href.split("?");
    const itemParams = new URLSearchParams(itemQuery);
    const itemTab = itemParams.get("tab");
    isActive = pathname === itemPath && currentTab === itemTab;
  } else if (item.href === "/dashboard") {
    isActive = pathname === "/dashboard" && (!currentTab || currentTab !== "history");
  } else {
    isActive =
      pathname === item.href ||
      (item.href !== "/" && pathname.startsWith(item.href)) ||
      Boolean(item.subItems?.some((sub) => (sub.href ? pathname.startsWith(sub.href) : false)));
  }

  const hasSubItems = Boolean(item.subItems && item.subItems.length > 0);
  const isFlyoutOpen = flyoutHref === item.href;
  const isHighlighted = isActive || isFlyoutOpen;

  const handleSubItemTriggerClick = (e: React.MouseEvent) => {
    haptics.tap();
    if (collapsed) {
      e.preventDefault();
      setFlyoutHref(isFlyoutOpen ? null : item.href);
    } else {
      onToggleMenu(!isMenuOpen);
    }
  };

  const labelMotionClass = cn(
    "flex-1 min-w-0 truncate pr-1 whitespace-nowrap text-left",
    isInteractive
      ? "transition-[opacity,translate] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
      : "transition-none",
    collapsed
      ? "opacity-0 -translate-x-2 duration-[180ms] delay-0 pointer-events-none"
      : "opacity-100 translate-x-0 duration-[260ms] delay-[80ms]"
  );

  return (
    <SidebarMenuItem key={item.href}>
      <SidebarTooltip content={item.label} enabled={collapsed && !isFlyoutOpen}>
        <div className="relative w-full">
          {hasSubItems ? (
            <Collapsible open={!collapsed && isMenuOpen} onOpenChange={onToggleMenu}>
              <SidebarMenuButton
                as="div"
                ref={setAnchorEl}
                active={isHighlighted}
              >
                <button
                  type="button"
                  onClick={handleSubItemTriggerClick}
                  aria-label={item.label}
                  aria-expanded={collapsed ? isFlyoutOpen : isMenuOpen}
                  className="flex flex-1 min-w-0 items-center h-full cursor-pointer text-left rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
                >
                  <span className="flex h-9 w-10 shrink-0 items-center justify-center">
                    <Icon
                      size={16}
                      className={cn(
                        "h-4 w-4 shrink-0 transition-[color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                        isHighlighted
                          ? "text-[var(--color-primary)] scale-[1.04]"
                          : "text-[var(--color-mute)] group-hover/nav:text-[var(--color-ink)] group-hover/nav:scale-110"
                      )}
                    />
                  </span>

                  <span className={labelMotionClass}>{item.label}</span>
                </button>

                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    tabIndex={collapsed ? -1 : 0}
                    aria-hidden={collapsed}
                    aria-label={`Toggle ${item.label} sub-menu`}
                    className={cn(
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]",
                      isInteractive
                        ? "transition-[opacity,scale,color,background-color] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
                        : "transition-none",
                      collapsed ? "opacity-0 scale-75 pointer-events-none" : "opacity-100 scale-100 delay-[80ms]"
                    )}
                  >
                    <ChevronDown
                      size={14}
                      className={cn(
                        "transition-transform duration-[240ms] ease-[cubic-bezier(0.32,0.72,0,1)]",
                        isMenuOpen ? "rotate-180" : "rotate-0"
                      )}
                    />
                  </button>
                </CollapsibleTrigger>
              </SidebarMenuButton>

              <CollapsibleContent>
                <SidebarMenuSub>
                  {item.subItems?.map((sub) => {
                    const subUrl = sub.href || `${item.href}?tab=${sub.tab}`;
                    const isSubActive = sub.href
                      ? pathname === sub.href || pathname.startsWith(sub.href + "/")
                      : isActive && currentTab === sub.tab;
                    return (
                      <SidebarMenuSubItem key={sub.tab}>
                        <Link
                          href={subUrl}
                          aria-current={isSubActive ? "page" : undefined}
                          onClick={() => haptics.tap()}
                          onMouseEnter={() => prefetchRouteOnce(subUrl)}
                          onFocus={() => prefetchRouteOnce(subUrl)}
                          className="block rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
                        >
                          <SidebarMenuSubButton as="div" active={isSubActive}>
                            <span className="truncate">{sub.label}</span>
                          </SidebarMenuSubButton>
                        </Link>
                      </SidebarMenuSubItem>
                    );
                  })}
                </SidebarMenuSub>
              </CollapsibleContent>
            </Collapsible>
          ) : (
            <Link
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              onClick={() => haptics.tap()}
              onMouseEnter={() => prefetchRouteOnce(item.href)}
              onFocus={() => prefetchRouteOnce(item.href)}
              className="w-full block rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
            >
              <SidebarMenuButton
                as="div"
                ref={setAnchorEl}
                active={isActive}
                aria-label={item.label}
              >
                <span className="flex h-9 w-10 shrink-0 items-center justify-center">
                  <Icon
                    size={16}
                    className={cn(
                      "h-4 w-4 shrink-0 transition-[color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                      isActive
                        ? "text-[var(--color-primary)] scale-[1.04]"
                        : "text-[var(--color-mute)] group-hover/nav:text-[var(--color-ink)] group-hover/nav:scale-110"
                    )}
                  />
                </span>

                <span className={labelMotionClass}>{item.label}</span>
              </SidebarMenuButton>
            </Link>
          )}

          {/* Floating Flyout Submenu when collapsed (kept mounted for smooth exit when expanding) */}
          {hasSubItems && (
            <CollapsedSidebarFlyout
              item={item}
              anchorEl={anchorEl}
              isOpen={collapsed && isFlyoutOpen}
              onClose={() => setFlyoutHref(null)}
              currentTab={currentTab}
              isActiveParent={isActive}
            />
          )}
        </div>
      </SidebarTooltip>
    </SidebarMenuItem>
  );
}
