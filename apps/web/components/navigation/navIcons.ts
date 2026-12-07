import type { ComponentType } from "react";
import {
  Activity,
  Banknote,
  Briefcase,
  Building2,
  CalendarCheck,
  CheckCheck,
  FileText,
  Gauge,
  Globe,
  Home,
  Menu,
  Settings,
  Shield,
  User,
  Users,
  Wrench,
} from "lucide-react";

export type NavIconComponent = ComponentType<{
  size?: number;
  strokeWidth?: number;
  className?: string;
  "aria-hidden"?: boolean;
}>;

export const NAV_ICONS: Record<string, NavIconComponent> = {
  home: Home,
  gauge: Gauge,
  wrench: Wrench,
  building: Building2,
  users: Users,
  shield: Shield,
  menu: Menu,
  user: User,
  settings: Settings,
  banknote: Banknote,
  "calendar-check": CalendarCheck,
  activity: Activity,
  briefcase: Briefcase,
  "check-check": CheckCheck,
  "file-text": FileText,
  globe: Globe,
};

export function getNavIcon(name: string): NavIconComponent {
  return NAV_ICONS[name] ?? Menu;
}
