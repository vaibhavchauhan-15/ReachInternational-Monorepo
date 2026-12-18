import type { User } from "@/lib/types/database";

/**
 * Minimal user projection safe to serialize across the RSC -> Client boundary
 * for AppShellClient, sidebar navigation, profile badge, and notification context.
 * Excludes all sensitive PII, statutory IDs, bank details, and payroll rates.
 */
export type ClientShellUser = Pick<
  User,
  "id" | "full_name" | "email" | "role" | "complete_profile"
>;

export function toClientShellUser(user: User | ClientShellUser): ClientShellUser {
  return {
    id: user.id,
    full_name: user.full_name,
    email: user.email,
    role: user.role,
    complete_profile: user.complete_profile,
  };
}
