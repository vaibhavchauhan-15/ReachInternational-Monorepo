"use client";

import { haptics } from "@/lib/haptics";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  AnimatedSearch,
  AnimatedHome,
  AnimatedClock,
  AnimatedWrench,
  AnimatedClipboardList,
  AnimatedUsers,
  AnimatedSettings,
  AnimatedPlus,
  AnimatedArrowRight,
  AnimatedSparkles,
  AnimatedBuilding2,
  AnimatedGauge,
  AnimatedActivity,
  AnimatedScrollText,
  AnimatedCreditCard,
  AnimatedBriefcase,
  AnimatedFileText,
} from "./animated-icons";
import { motion, AnimatePresence } from "framer-motion";
import { trackEvent, trackSearch } from "@/lib/analytics";
import { markMobileNavIntent } from "@/lib/navigation/mobileTransitionStore";

interface CommandItem {
  id: string;
  title: string;
  subtitle?: string;
  category: "Navigation" | "Quick Actions" | "System";
  icon: React.ComponentType<{ size?: number; className?: string }>;
  href?: string;
  action?: () => void;
  shortcut?: string;
  /** Alternate search terms (synonyms/aliases) so keyword search matches intent. */
  keywords?: string[];
  /** Roles allowed to see this command. Omit = visible to every role. */
  roles?: string[];
}

export function CommandPalette({
  isOpen,
  onClose,
  userRole = "admin",
}: {
  isOpen: boolean;
  onClose: () => void;
  userRole?: string;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Reset search input, selection index, and focus input upon reopening
  useEffect(() => {
    if (isOpen) {
      const raf = requestAnimationFrame(() => {
        setSearch("");
        setSelectedIndex(0);
        inputRef.current?.focus();
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [isOpen]);

  const commandItems: CommandItem[] = useMemo(() => {
    const items: CommandItem[] = [
      {
        id: "nav-dashboard",
        title: "Go to Home",
        subtitle: "Role-specific operational overview, telemetry, and fleet KPIs",
        category: "Navigation",
        icon: AnimatedHome,
        href: "/dashboard",
        shortcut: "⌘H",
        keywords: ["home", "dashboard", "overview", "kpis", "telemetry", "metrics", "stats"],
        roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator", "sales", "marketing"],
      },
      {
        id: "nav-machines",
        title: "Go to Machines",
        subtitle: "Browse and manage tracked equipment fleet (add, edit, delete)",
        category: "Navigation",
        icon: AnimatedWrench,
        href: "/machines",
        shortcut: "⌘M",
        keywords: ["machines", "machine", "equipment", "devices", "inventory", "assets", "fleet"],
        roles: ["super_admin", "admin", "manager", "supervisor"],
      },
      {
        id: "nav-machines-operator",
        title: "My Assigned Machine",
        subtitle: "View specifications and worksite details for your assigned machine",
        category: "Navigation",
        icon: AnimatedWrench,
        href: "/machines",
        shortcut: "⌘M",
        keywords: ["equipment", "machine", "machines", "assigned machine", "specs", "details"],
        roles: ["operator"],
      },
      {
        id: "nav-operations-entry",
        title: "Daily Log Entry",
        subtitle: "Submit daily machine running hour log entries",
        category: "Navigation",
        icon: AnimatedGauge,
        href: "/operations",
        keywords: ["running hours", "meter log", "log entry", "duty", "work log", "operations", "operation"],
        roles: ["operator"],
      },
      {
        id: "nav-operations-history",
        title: "Log History & Export",
        subtitle: "View past machine logs and export printable PDF reports",
        category: "Navigation",
        icon: AnimatedClock,
        href: "/operations?tab=history",
        keywords: ["log history", "reports", "export pdf", "print logbook", "operations"],
        roles: ["operator"],
      },
      {
        id: "nav-operations-today",
        title: "Go to Operations (Today's Shifts)",
        subtitle: "Real-time shift monitor, pending/entered logs, and assisted operator entry",
        category: "Navigation",
        icon: AnimatedGauge,
        href: "/operations",
        shortcut: "⌘O",
        keywords: ["operations", "today", "today shift", "shifts", "coverage", "assisted log"],
        roles: ["super_admin", "admin", "manager", "supervisor"],
      },
      {
        id: "nav-running-logs",
        title: "Go to Daily Running Logs",
        subtitle: "Monthly machinery running hours, client site summaries, and meter logs",
        category: "Navigation",
        icon: AnimatedActivity,
        href: "/running-logs",
        shortcut: "⌘R",
        keywords: ["running hours", "running logs", "meter log", "log history", "daily log", "summary"],
        roles: ["super_admin", "admin", "manager", "supervisor", "hr"],
      },
      {
        id: "nav-payroll",
        title: "Go to Payroll",
        subtitle: "Calculate monthly operator compensation and client-lagged overtime wages",
        category: "Navigation",
        icon: AnimatedCreditCard,
        href: "/payroll",
        shortcut: "⌘P",
        keywords: ["payroll", "salary", "wages", "rates", "hr", "operator pay", "overtime pay", "compensation"],
        roles: ["super_admin", "admin", "hr"],
      },
      {
        id: "nav-audit-logs",
        title: "Go to Audit Logs",
        subtitle: "Centralized audit trail of machines, assignments, employees, sign-ins, and security",
        category: "Navigation",
        icon: AnimatedScrollText,
        href: "/audit",
        shortcut: "⌘A",
        keywords: ["audit", "logs", "security", "history", "compliance", "activities", "assignment audit", "employee logs", "machine logs"],
        roles: ["super_admin", "admin", "manager"],
      },
      {
        id: "nav-approvals",
        title: "Go to Approvals & Verifications",
        subtitle: "Universal queue for document verification, registrations, and profile changes",
        category: "Navigation",
        icon: AnimatedClipboardList,
        href: "/approvals",
        shortcut: "⌘V",
        keywords: ["approvals", "approval", "verify", "verification", "queue", "documents", "registrations", "profile changes", "kyc", "review"],
        roles: ["super_admin", "admin"],
      },
      {
        id: "nav-clients",
        title: "Go to Clients",
        subtitle: "Browse and manage registered client and customer accounts",
        category: "Navigation",
        icon: AnimatedBuilding2,
        href: "/clients",
        shortcut: "⌘C",
        keywords: ["clients", "client", "customers", "accounts", "directory", "companies"],
        roles: ["super_admin", "admin", "manager", "supervisor", "sales"],
      },
      {
        id: "nav-rfq",
        title: "Go to Quote Requests (RFQ)",
        subtitle: "Inbound equipment rental & sales quote requests and quotations",
        category: "Navigation",
        icon: AnimatedFileText,
        href: "/admin/sales/rfq",
        keywords: ["rfq", "quote", "quote request", "quotation", "sales", "leads"],
        roles: ["super_admin", "admin", "sales"],
      },
      {
        id: "nav-hiring",
        title: "Go to Hiring & Careers",
        subtitle: "Manage job postings and screen candidate applications",
        category: "Navigation",
        icon: AnimatedBriefcase,
        href: "/hiring/jobs",
        keywords: ["hiring", "careers", "jobs", "recruitment", "applications", "candidates"],
        roles: ["super_admin", "admin", "hr", "manager"],
      },
      {
        id: "nav-marketing",
        title: "Go to Marketing Equipment Catalog",
        subtitle: "Manage public equipment fleet models, specs, and enquiries",
        category: "Navigation",
        icon: AnimatedWrench,
        href: "/marketing/equipment",
        keywords: ["marketing", "equipment", "catalog", "enquiries", "models", "website"],
        roles: ["super_admin", "admin", "manager", "marketing"],
      },
      {
        id: "nav-marketing-enquiries",
        title: "Go to Equipment Enquiries",
        subtitle: "Track website equipment hire & purchase enquiries",
        category: "Navigation",
        icon: AnimatedSparkles,
        href: "/marketing/equipment/enquiries",
        keywords: ["enquiries", "marketing leads", "equipment enquiries"],
        roles: ["super_admin", "admin", "manager", "marketing"],
      },
      {
        id: "nav-users",
        title: "Go to Users",
        subtitle: "Manage employee accounts, staff roles, and access credentials",
        category: "Navigation",
        icon: AnimatedUsers,
        href: "/users",
        shortcut: "⌘U",
        keywords: ["users", "user", "employees", "staff", "team", "admins", "operators", "supervisors", "accounts", "roles"],
        roles: ["super_admin", "admin", "manager", "hr", "supervisor"],
      },
      {
        id: "nav-settings",
        title: "Platform Settings & Preferences",
        subtitle: "Manage account, notifications, preferences, and app information",
        category: "Navigation",
        icon: AnimatedSettings,
        href: "/settings",
        shortcut: "⌘S",
        keywords: ["settings", "preferences", "appearance", "theme", "dark mode", "light mode", "privacy", "terms", "delete account"],
        roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator", "sales", "marketing"],
      },
      {
        id: "nav-settings-account",
        title: "Settings: Account & Credentials",
        subtitle: "Manage password, email verification, and account controls",
        category: "Navigation",
        icon: AnimatedSettings,
        href: "/settings/account",
        keywords: ["account", "password", "change password", "change email", "forgot password", "delete account"],
        roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator", "sales", "marketing"],
      },
      {
        id: "nav-settings-notifications",
        title: "Settings: Notification Channels",
        subtitle: "Push alerts, shift reminders, breakdown alerts, and quiet hours",
        category: "Navigation",
        icon: AnimatedSettings,
        href: "/settings/notification",
        keywords: ["notifications", "push", "alerts", "quiet hours", "reminders"],
        roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator", "sales", "marketing"],
      },
      {
        id: "nav-settings-preferences",
        title: "Settings: Display & Preferences",
        subtitle: "Theme appearance, font scaling presets, and haptic feedback",
        category: "Navigation",
        icon: AnimatedSettings,
        href: "/settings/preference",
        keywords: ["preferences", "theme", "dark mode", "light mode", "font size", "haptics"],
        roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator", "sales", "marketing"],
      },
      {
        id: "nav-settings-font-size",
        title: "Settings: Typography Font Size",
        subtitle: "Adjust text scale (92%, 100%, 120%) with live preview",
        category: "Navigation",
        icon: AnimatedSettings,
        href: "/settings/preference/font-size",
        keywords: ["font size", "typography", "zoom", "text scale", "accessibility"],
        roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator", "sales", "marketing"],
      },
      {
        id: "nav-settings-aboutapp",
        title: "Settings: About App & Support",
        subtitle: "What's new changelog, legal governance, cookies, and support desks",
        category: "Navigation",
        icon: AnimatedSettings,
        href: "/settings/aboutapp",
        keywords: ["about", "whats new", "release notes", "support", "cookies", "app info", "privacy", "terms"],
        roles: ["super_admin", "admin", "manager", "supervisor", "hr", "operator", "sales", "marketing"],
      },
      {
        id: "action-add-machine",
        title: "Create New Machine",
        subtitle: "Register a new machine into fleet",
        category: "Quick Actions",
        icon: AnimatedPlus,
        href: "/machines?action=create",
        keywords: ["add equipment", "new device", "register", "add asset"],
        roles: ["super_admin", "admin", "manager"],
      },
      {
        id: "action-add-client",
        title: "Add New Client",
        subtitle: "Register a new client account into directory",
        category: "Quick Actions",
        icon: AnimatedPlus,
        href: "/clients",
        keywords: ["add client", "new customer", "register client", "add account"],
        roles: ["super_admin", "admin", "manager"],
      },
      {
        id: "action-add-user",
        title: "Invite New User / Employee",
        subtitle: "Create new employee or admin user account",
        category: "Quick Actions",
        icon: AnimatedPlus,
        href: "/users?action=create",
        keywords: ["add user", "invite", "create account", "new staff"],
        roles: ["super_admin", "admin", "manager", "hr"],
      },
    ];

    return items.filter(item => !item.roles || item.roles.includes(userRole));
  }, [userRole]);

  const filteredItems = useMemo(() => {
    const raw = search.trim().toLowerCase();
    if (!raw) return commandItems;
    const tokens = raw.split(/\s+/).filter(Boolean);

    // Score each item so the strongest keyword matches surface first & fast.
    const scored = commandItems
      .map((item) => {
        const title = item.title.toLowerCase();
        const subtitle = (item.subtitle || "").toLowerCase();
        const keywords = (item.keywords || []).join(" ").toLowerCase();
        const haystack = `${title} ${subtitle} ${item.category.toLowerCase()} ${keywords}`;

        let score = 0;
        for (const token of tokens) {
          if (!haystack.includes(token)) return null; // every token must match somewhere
          if (title.startsWith(token)) score += 100;
          else if (title.includes(` ${token}`)) score += 60; // word-boundary hit in title
          else if (title.includes(token)) score += 40;
          else if (keywords.includes(token)) score += 25;
          else if (subtitle.includes(token)) score += 10;
          else score += 5;
        }
        // Whole-query exact prefix on the title is the strongest signal.
        if (title.startsWith(raw)) score += 200;
        return { item, score };
      })
      .filter((entry): entry is { item: CommandItem; score: number } => entry !== null)
      .sort((a, b) => b.score - a.score);

    return scored.map((entry) => entry.item);
  }, [commandItems, search]);

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value);
    setSelectedIndex(0);
  };

  const executeItem = useCallback(
    (item: CommandItem) => {
      haptics.select();
      if (search.trim().length > 0) {
        trackSearch(search.trim(), "command_palette");
      }
      trackEvent("command_palette_execute", {
        item_id: item.id,
        item_title: item.title,
        item_category: item.category,
      });
      onClose();
      if (item.action) {
        item.action();
      } else if (item.href) {
        markMobileNavIntent(item.href);
        router.push(item.href);
      }
    },
    [onClose, router, search]
  );

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => {
          const next = (prev + 1) % Math.max(1, filteredItems.length);
          itemRefs.current[next]?.scrollIntoView({ block: "nearest" });
          return next;
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) => {
          const next = prev - 1 < 0 ? Math.max(0, filteredItems.length - 1) : prev - 1;
          itemRefs.current[next]?.scrollIntoView({ block: "nearest" });
          return next;
        });
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (filteredItems[selectedIndex]) {
          executeItem(filteredItems[selectedIndex]);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, filteredItems, selectedIndex, executeItem]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-20 px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Quick Access Command Palette"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
            onClick={onClose}
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-50 w-full max-w-xl bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded-lg shadow-[var(--shadow-floating)] overflow-hidden flex flex-col max-h-[80vh]"
          >
            {/* Search Input Bar */}
            <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] group">
              <AnimatedSearch
                size={18}
                className="text-[var(--color-mute)] group-focus-within:text-[var(--color-primary)] transition-colors duration-150 shrink-0"
              />
              <input
                ref={inputRef}
                type="text"
                autoFocus
                value={search}
                onChange={handleSearchChange}
                placeholder="Type a command or search pages..."
                className="w-full bg-transparent text-sm text-[var(--color-ink)] placeholder:text-[var(--color-faint)] focus:outline-none"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => {
                    haptics.tap();
                    setSearch("");
                    setSelectedIndex(0);
                    inputRef.current?.focus();
                  }}
                  className="px-2 py-0.5 rounded-sm border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[11px] font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:border-[var(--color-faint)] active:scale-95 transition-[color,border-color,transform] duration-150 cursor-pointer shrink-0"
                >
                  Clear
                </button>
              ) : (
                <kbd className="hidden sm:inline-flex items-center rounded-[4px] border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-1.5 py-0.5 text-[10px] font-mono font-medium text-[var(--color-mute)] shrink-0">
                  ESC
                </kbd>
              )}
            </div>

            {/* Command Results */}
            <div className="overflow-y-auto overscroll-contain p-2 space-y-1 max-h-96 bg-[var(--color-canvas-elevated)]">
              {filteredItems.length === 0 ? (
                <div className="py-10 text-center text-sm text-[var(--color-mute)] flex flex-col items-center gap-2">
                  <AnimatedSparkles size={22} className="text-[var(--color-faint)]" />
                  <span>No commands or pages found for &ldquo;{search}&rdquo;</span>
                </div>
              ) : (
                filteredItems.map((item, idx) => {
                  const Icon = item.icon;
                  const isSelected = idx === selectedIndex;

                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      type="button"
                      onClick={() => executeItem(item)}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      className={`group interactive-parent w-full flex items-center justify-between px-3 py-2 rounded-sm text-left cursor-pointer touch-manipulation transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.99] ${
                        isSelected
                          ? "bg-[#0284c7]/[0.08] dark:bg-[#0ea5e9]/[0.14] text-[var(--color-ink)] ring-1 ring-inset ring-[#0284c7]/20 dark:ring-[#0ea5e9]/25"
                          : "text-[var(--color-body)] hover:bg-[var(--color-hairline-soft-surface)] hover:text-[var(--color-ink)]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 pr-2">
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border transition-[background-color,border-color,color,transform] duration-150 ${
                            isSelected
                              ? "bg-[var(--color-primary)] border-[var(--color-primary)] text-[var(--color-on-primary)] scale-[1.03]"
                              : "bg-[var(--color-canvas)] border-[var(--color-hairline)] text-[var(--color-mute)] group-hover:text-[var(--color-ink)] group-hover:border-[var(--color-faint)]"
                          }`}
                        >
                          <span className="flex items-center justify-center">
                            <Icon size={15} />
                          </span>
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-[13px] font-semibold text-[var(--color-ink)] truncate">
                            {item.title}
                          </span>
                          {item.subtitle && (
                            <span className="text-[11px] text-[var(--color-mute)] truncate">
                              {item.subtitle}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="hidden sm:inline-flex items-center rounded-[4px] border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--color-mute)]">
                          {item.category}
                        </span>
                        <AnimatedArrowRight
                          size={14}
                          trigger="parent-hover"
                          className={`transition-[opacity,transform,color] duration-150 ${
                            isSelected
                              ? "text-[var(--color-primary)] opacity-100 translate-x-0"
                              : "text-[var(--color-mute)] opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0"
                          }`}
                        />
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="px-4 py-2 border-t border-[var(--color-hairline)] bg-[var(--color-canvas)] flex items-center justify-between text-[11px] text-[var(--color-mute)]">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-[4px] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] px-1 py-0.5 font-mono text-[10px] leading-none">
                    ↑↓
                  </kbd>
                  <span>Navigate</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded-[4px] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] px-1 py-0.5 font-mono text-[10px] leading-none">
                    ↵
                  </kbd>
                  <span>Open</span>
                </span>
              </div>
              <span className="font-mono text-[10px] uppercase tracking-[0.06em]">
                Quick Access
              </span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
