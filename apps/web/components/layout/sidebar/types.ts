import type { UserRole } from "@/lib/types/database";
import type { ClientShellUser } from "@/lib/auth/client-shell-user";

export interface SubNavItem {
  label: string;
  tab: string;
  href?: string;
  icon?: React.ComponentType<any>;
  roles?: UserRole[];
}

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<any>;
  roles?: UserRole[];
  badge?: string | number;
  subItems?: SubNavItem[];
}

export interface AppSidebarProps {
  user: ClientShellUser;
  collapsed: boolean;
  onToggleCollapse: () => void;
}
