"use client";

import * as React from "react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const SIDEBAR_WIDTH_EXPANDED = 256;
export const SIDEBAR_WIDTH_COLLAPSED = 64;
export const SIDEBAR_KEYBOARD_SHORTCUT = "b";

interface SidebarContextValue {
  collapsed: boolean;
  setCollapsed: (value: boolean | ((prev: boolean) => boolean)) => void;
  toggleCollapse: () => void;
  mobileOpen: boolean;
  setMobileOpen: React.Dispatch<React.SetStateAction<boolean>>;
  toggleMobile: () => void;
  isMobile: boolean;
  isInteractive: boolean;
}

const SidebarContext = React.createContext<SidebarContextValue | null>(null);

export function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a <SidebarProvider />");
  }
  return context;
}

export interface SidebarProviderProps {
  children: React.ReactNode;
  defaultCollapsed?: boolean;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  isInteractive?: boolean;
}

const subscribeMobileQuery = (callback: () => void) => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mq = window.matchMedia("(max-width: 767px)");
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
};

const getMobileSnapshot = () => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(max-width: 767px)").matches;
};

export function SidebarProvider({
  children,
  defaultCollapsed = false,
  collapsed: controlledCollapsed,
  onCollapsedChange,
  isInteractive: controlledIsInteractive,
}: SidebarProviderProps) {
  const [internalCollapsed, setInternalCollapsed] = React.useState(defaultCollapsed);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const isMobile = React.useSyncExternalStore(
    subscribeMobileQuery,
    getMobileSnapshot,
    () => false
  );
  const [internalIsInteractive, setInternalIsInteractive] = React.useState(false);

  const isControlled = controlledCollapsed !== undefined;
  const collapsed = isControlled ? controlledCollapsed : internalCollapsed;
  const isInteractive =
    controlledIsInteractive !== undefined ? controlledIsInteractive : internalIsInteractive;

  const setCollapsed = React.useCallback(
    (value: boolean | ((prev: boolean) => boolean)) => {
      setInternalIsInteractive(true);
      const nextValue = typeof value === "function" ? value(collapsed) : value;
      if (!isControlled) {
        setInternalCollapsed(nextValue);
      }
      onCollapsedChange?.(nextValue);
    },
    [collapsed, isControlled, onCollapsedChange]
  );

  const toggleCollapse = React.useCallback(() => {
    setCollapsed((prev) => !prev);
  }, [setCollapsed]);

  const toggleMobile = React.useCallback(() => {
    setMobileOpen((prev) => !prev);
  }, []);

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === SIDEBAR_KEYBOARD_SHORTCUT
      ) {
        const target = event.target as HTMLElement | null;
        if (target?.isContentEditable) return;
        event.preventDefault();
        toggleCollapse();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleCollapse]);

  const value = React.useMemo<SidebarContextValue>(
    () => ({
      collapsed,
      setCollapsed,
      toggleCollapse,
      mobileOpen,
      setMobileOpen,
      toggleMobile,
      isMobile,
      isInteractive,
    }),
    [collapsed, setCollapsed, toggleCollapse, mobileOpen, setMobileOpen, toggleMobile, isMobile, isInteractive]
  );

  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}

export interface SidebarProps extends React.HTMLAttributes<HTMLElement> {
  children: React.ReactNode;
}

export function Sidebar({ className, style, children, ...props }: SidebarProps) {
  const { collapsed, isInteractive } = useSidebar();

  return (
    <aside
      data-sidebar="desktop"
      data-collapsed={collapsed}
      style={{
        width: collapsed ? `${SIDEBAR_WIDTH_COLLAPSED}px` : `${SIDEBAR_WIDTH_EXPANDED}px`,
        ...style,
      }}
      className={cn(
        "fixed top-0 left-0 bottom-0 z-40 hidden md:flex flex-col bg-[var(--color-canvas-elevated)] border-y border-r border-[var(--color-hairline)] rounded-r-lg select-none overflow-hidden [contain:layout_style] print:hidden",
        isInteractive
          ? "transition-[width] duration-[360ms] ease-[cubic-bezier(0.32,0.72,0,1)] will-change-[width] motion-reduce:transition-none"
          : "transition-none",
        className
      )}
      {...props}
    >
      {children}
    </aside>
  );
}

export function SidebarHeader({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "shrink-0 flex items-center rounded-tr-lg border-b border-[var(--color-hairline)]",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function SidebarContent({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  const { isInteractive } = useSidebar();

  return (
    <div
      className={cn(
        "flex-1 flex flex-col overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden px-3 py-3 gap-2 min-w-0",
        isInteractive
          ? "transition-[padding,gap] duration-[360ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
          : "transition-none",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function SidebarFooter({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  const { isInteractive } = useSidebar();

  return (
    <div
      className={cn(
        "px-3 py-2 rounded-br-lg border-t border-[var(--color-hairline)] shrink-0 overflow-hidden bg-[var(--color-canvas-elevated)]",
        isInteractive
          ? "transition-[padding] duration-[360ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
          : "transition-none",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function SidebarGroup({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("space-y-0.5 shrink-0", className)} {...props}>
      {children}
    </div>
  );
}

export function SidebarGroupLabel({
  className,
  children,
  hideDividerWhenCollapsed = false,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { hideDividerWhenCollapsed?: boolean }) {
  const { collapsed, isInteractive } = useSidebar();

  return (
    <div
      className={cn(
        "relative flex items-center select-none overflow-hidden",
        isInteractive
          ? "transition-[height,margin,padding,opacity] duration-[320ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
          : "transition-none",
        collapsed
          ? hideDividerWhenCollapsed
            ? "h-0 my-0 px-0 opacity-0 pointer-events-none"
            : "h-3 my-0.5 px-0"
          : "min-h-5 mb-0.5 px-3",
        className
      )}
      {...props}
    >
      <span
        className={cn(
          "font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] text-[var(--color-mute)] truncate whitespace-nowrap",
          isInteractive
            ? "transition-[opacity,translate] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
            : "transition-none",
          collapsed
            ? "opacity-0 -translate-x-2 duration-[180ms] delay-0 pointer-events-none"
            : "opacity-100 translate-x-0 duration-[260ms] delay-[80ms]"
        )}
      >
        {children}
      </span>
      {!hideDividerWhenCollapsed ? (
        <span
          aria-hidden
          className={cn(
            "absolute left-1/2 -translate-x-1/2 w-5 h-px rounded-full bg-[var(--color-hairline)] pointer-events-none",
            isInteractive
              ? "transition-[opacity,scale] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
              : "transition-none",
            collapsed ? "opacity-100 scale-x-100 delay-[90ms]" : "opacity-0 scale-x-50 delay-0"
          )}
        />
      ) : null}
    </div>
  );
}

export function SidebarGroupContent({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("space-y-0.5", className)} {...props}>
      {children}
    </div>
  );
}

export function SidebarMenu({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <nav className={cn("space-y-0.5", className)} {...props}>
      {children}
    </nav>
  );
}

export function SidebarMenuItem({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("relative", className)} {...props}>
      {children}
    </div>
  );
}

export interface SidebarMenuButtonProps extends React.HTMLAttributes<HTMLElement> {
  active?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
  asChild?: boolean;
  as?: "button" | "div";
  type?: "button" | "submit" | "reset";
}

export const SidebarMenuButton = React.forwardRef<HTMLElement, SidebarMenuButtonProps>(
  ({ className, active, as: Component = "button", children, type, ...props }, ref) => {
    const { collapsed, isInteractive } = useSidebar();
    const Comp = (Component === "div" ? "div" : "button") as React.ElementType;

    return (
      <Comp
        ref={ref}
        type={Component === "button" ? (type || "button") : undefined}
        data-active={active ? "true" : undefined}
        data-collapsed={collapsed ? "true" : undefined}
        className={cn(
          "group group/nav interactive-parent relative flex items-center w-full min-h-9 h-9 rounded-lg cursor-pointer select-none text-sm leading-snug overflow-hidden touch-manipulation [-webkit-tap-highlight-color:transparent] active:scale-[0.98] active:duration-[85ms] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]",
          isInteractive
            ? "transition-[background-color,color,box-shadow,scale,padding] duration-[240ms] ease-[cubic-bezier(0.32,0.72,0,1)]"
            : "transition-[background-color,color,box-shadow,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
          collapsed ? "pr-0" : "pr-3",
          active
            ? "bg-[#0284c7]/[0.09] dark:bg-[#0ea5e9]/[0.15] text-[#0369a1] dark:text-[#38bdf8] font-semibold ring-1 ring-inset ring-[#0284c7]/20 dark:ring-[#0ea5e9]/25 active:bg-[#0284c7]/[0.14] dark:active:bg-[#0ea5e9]/[0.22]"
            : "font-medium text-[var(--color-body)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] hover:shadow-[inset_0_0_0_1px_var(--color-hairline)] active:bg-[var(--color-hairline)]/70",
          className
        )}
        {...props}
      >
        {children}
      </Comp>
    );
  }
);
SidebarMenuButton.displayName = "SidebarMenuButton";

export function SidebarMenuSub({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "ml-[19px] pl-3 space-y-1 border-l border-[var(--color-hairline)]",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function SidebarMenuSubItem({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("relative", className)} {...props}>
      {children}
    </div>
  );
}

export interface SidebarMenuSubButtonProps extends React.HTMLAttributes<HTMLElement> {
  active?: boolean;
  as?: "button" | "div";
  type?: "button" | "submit" | "reset";
}

export const SidebarMenuSubButton = React.forwardRef<HTMLElement, SidebarMenuSubButtonProps>(
  ({ className, active, as: Component = "button", children, type, ...props }, ref) => {
    const Comp = (Component === "div" ? "div" : "button") as React.ElementType;
    return (
      <Comp
        ref={ref}
        type={Component === "button" ? (type || "button") : undefined}
        className={cn(
          "group group/nav interactive-parent relative flex items-center gap-2 w-full min-h-8.5 h-8.5 px-3 rounded-lg text-[length:calc(12.5px*var(--font-scale,1))] leading-snug transition-[background-color,color,box-shadow,translate,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] active:duration-[85ms] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer select-none touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]",
          active
            ? "text-[#0369a1] dark:text-[#38bdf8] font-semibold bg-[#0284c7]/[0.08] dark:bg-[#0ea5e9]/[0.14] ring-1 ring-inset ring-[#0284c7]/20 dark:ring-[#0ea5e9]/25 active:bg-[#0284c7]/[0.14] dark:active:bg-[#0ea5e9]/[0.22]"
            : "font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] hover:shadow-[inset_0_0_0_1px_var(--color-hairline)] hover:translate-x-0.5 active:bg-[var(--color-hairline)]/70",
          className
        )}
        {...props}
      >
        {children}
      </Comp>
    );
  }
);
SidebarMenuSubButton.displayName = "SidebarMenuSubButton";

// Lightweight Zero-JS-Measurement CSS Grid Collapsible Primitives
interface CollapsibleContextValue {
  open: boolean;
  toggleOpen: () => void;
}
const CollapsibleContext = React.createContext<CollapsibleContextValue>({
  open: false,
  toggleOpen: () => {},
});

export function Collapsible({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  children,
  className,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
  className?: string;
}) {
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;

  const toggleOpen = React.useCallback(() => {
    const next = !open;
    if (!isControlled) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  }, [open, isControlled, onOpenChange]);

  return (
    <CollapsibleContext.Provider value={{ open, toggleOpen }}>
      <div className={cn("group/collapsible", className)} data-state={open ? "open" : "closed"}>
        {children}
      </div>
    </CollapsibleContext.Provider>
  );
}

export interface CollapsibleTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
}

export function CollapsibleTrigger({
  children,
  className,
  onClick,
  asChild,
  ...props
}: CollapsibleTriggerProps) {
  const { toggleOpen } = React.useContext(CollapsibleContext);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    toggleOpen();
    onClick?.(e);
  };

  if (asChild && React.isValidElement(children)) {
    return React.cloneElement(children as React.ReactElement<{ onClick?: (e: React.MouseEvent) => void }>, {
      onClick: (e: React.MouseEvent) => {
        toggleOpen();
        (children.props as { onClick?: (e: React.MouseEvent) => void }).onClick?.(e);
      },
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn("w-full cursor-pointer", className)}
      {...props}
    >
      {children}
    </button>
  );
}

export function CollapsibleContent({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { open } = React.useContext(CollapsibleContext);

  return (
    <div
      aria-hidden={!open}
      inert={!open ? true : undefined}
      className={cn(
        "grid will-change-[grid-template-rows] motion-reduce:transition-none",
        open
          ? "grid-rows-[1fr] transition-[grid-template-rows] duration-[320ms] ease-[cubic-bezier(0.32,0.72,0,1)]"
          : "grid-rows-[0fr] pointer-events-none transition-[grid-template-rows] duration-[260ms] ease-[cubic-bezier(0.32,0.72,0,1)] delay-[30ms]",
        className
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div
          className={cn(
            "pt-1.5 pb-0.5 origin-top will-change-[opacity,transform] motion-reduce:transition-none motion-reduce:transform-none",
            open
              ? "opacity-100 translate-y-0 scale-100 transition-[opacity,transform] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] delay-[40ms]"
              : "opacity-0 -translate-y-1.5 scale-[0.985] transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.4,0,1,1)] delay-0"
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
