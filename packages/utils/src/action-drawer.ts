/**
 * ReachInternational Universal Action Drawer Contract
 *
 * Single declarative, platform-independent schema for mobile bottom sheets and
 * tablet anchored popovers across BOTH Web (`apps/web`) and Native Mobile
 * (`apps/mobile`).
 *
 * Any page (Operations, Machines, Users, Clients, Attendance, Approvals, etc.)
 * formats its actions into an `ActionDrawerConfig` via a pure adapter function
 * and passes it directly into the single reusable `<ActionDrawer />` component.
 *
 * Zero React, Supabase, DOM, or React Native dependencies (RSC & Hermes safe).
 */

export type ActionDrawerTone =
  | 'neutral'
  | 'info'
  | 'success'
  | 'warning'
  | 'error'
  | 'spare'
  | 'purple'
  | 'teal';

export type ActionDrawerIconName =
  | 'alert-circle'
  | 'building2'
  | 'check-circle2'
  | 'edit2'
  | 'external-link'
  | 'history'
  | 'phone'
  | 'shield'
  | 'square-pen'
  | 'timer'
  | 'trash2'
  | 'user-plus'
  | 'users'
  | 'whatsapp'
  | 'wrench';

export type ActionDrawerHapticKind = 'tap' | 'select' | 'warning';

export interface ActionDrawerAvatar {
  kind: 'initials' | 'icon';
  initials?: string | null;
  icon?: ActionDrawerIconName;
  tone: ActionDrawerTone;
}

export interface ActionDrawerBadge {
  label: string;
  tone: ActionDrawerTone;
  dot?: boolean;
  /** Optional explicit mobile status override for canonical `<Badge status="..." />`. */
  status?: string;
}

export interface ActionDrawerBanner {
  tone: 'error' | 'warning' | 'info';
  icon?: ActionDrawerIconName;
  text: string;
}

export interface ActionDrawerMetaField {
  label: string;
  value: string;
  /** Optional vertical list of entries (one per row). Expands/shrinks card height dynamically with item count. */
  values?: string[];
  /** Optional non-wrapping secondary text appended inline (e.g. `· HIT200-2022-005`). */
  secondaryValue?: string | null;
  mono?: boolean;
  tone?: ActionDrawerTone;
}

export interface ActionDrawerMetadata {
  topRow?: [ActionDrawerMetaField, ActionDrawerMetaField];
  bottomRow?: ActionDrawerMetaField;
}

export interface ActionDrawerItem {
  id: string;
  label: string;
  icon: ActionDrawerIconName;
  tone?: ActionDrawerTone;
  /** `solid` renders a vivid filled icon circle (Contact/Records); `soft` renders a tinted wash (Manage/Danger). */
  iconVariant?: 'solid' | 'soft';
  disabled?: boolean;
  disabledReason?: string;
  haptic?: ActionDrawerHapticKind;
}

export interface ActionDrawerSection {
  id: string;
  title?: string;
  /** `grid`: 2-column hairline tiles (odd last item spans full width). `stack`: full-width compact rows. */
  layout: 'grid' | 'stack';
  items: ActionDrawerItem[];
}

export interface ActionDrawerConfig {
  ariaLabel: string;
  /** Optional header avatar; omit/null for clean text-only headers (e.g. Machines). */
  avatar?: ActionDrawerAvatar | null;
  /** Optional mono ID chip rendered on header Row 2 (left) below the title/serial row (e.g. `M/C-0001`). */
  eyebrow?: string | null;
  title: string;
  /** Non-wrapping subtitle tokens rendered cleanly without orphan leading middots on wrap. */
  subtitleParts?: string[];
  /** When true, renders `title` and `subtitleParts` inline in one horizontal row on header Row 1 beside the close button. */
  titleInlineSubtitle?: boolean;
  /** Single top-right status badge (Operations & general pages). */
  badge?: ActionDrawerBadge | null;
  /** Multiple status badges rendered right-aligned on header Row 2 opposite `eyebrow` (below model/serial). */
  badges?: ActionDrawerBadge[];
  banner?: ActionDrawerBanner | null;
  metadata?: ActionDrawerMetadata | null;
  sections: ActionDrawerSection[];
  primaryAction?: ActionDrawerItem | null;
  /** Optional full-width bottom action row rendered directly above Cancel (e.g. Delete Machine). */
  secondaryAction?: ActionDrawerItem | null;
  cancelLabel?: string;
}

/** Splits a ` · `-joined subtitle string into clean non-empty tokens. */
export function splitDrawerSubtitle(subtitle?: string | null): string[] | undefined {
  if (typeof subtitle !== 'string') return undefined;
  const parts = subtitle
    .split(/\s*·\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : undefined;
}
