import { Suspense } from "react";
import { Metadata } from "next";
import { cookies } from "next/headers";
import {
  BRAND_NAME,
  BRAND_WEBSITE,
} from "@/lib/brand";
import { getCurrentUserOrNull } from "@/lib/dal";
import { getPendingAccountDeletionForUser } from "@/lib/data/account-deletion";
import {
  DeleteAccountClient,
  type PendingAccountDeletionRecord,
} from "./DeleteAccountClient";
import { LegalPageShell } from "@/components/legal/LegalPageShell";
import type { User as UserType } from "@/lib/types/database";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Delete Account & Personal Data — REACH INTERNATIONAL",
  description:
    "Official Account Deletion Request Page for Reach International mobile application and enterprise platform.",
  alternates: {
    canonical: `${BRAND_WEBSITE}/delete-account`,
  },
  openGraph: {
    title: "Delete Account & Personal Data — REACH INTERNATIONAL",
    description:
      "Submit an official account deletion and personal identity records erasure request.",
    type: "website",
    url: `${BRAND_WEBSITE}/delete-account`,
    siteName: BRAND_NAME,
  },
};

export default async function DeleteAccountPage() {
  const [currentUser, cookieStore] = await Promise.all([
    getCurrentUserOrNull(),
    cookies(),
  ]);
  const sidebarCookie = cookieStore.get("reachinternational_sidebar_collapsed")?.value;
  const defaultCollapsed = sidebarCookie === "true";

  return (
    <LegalPageShell
      user={currentUser}
      defaultCollapsed={defaultCollapsed}
      title="Delete Account"
      lastUpdated="September 21, 2026"
      guestBreadcrumbs={[
        { label: "Account Deletion Guide", href: "/account-deletion-guide" },
        { label: "Delete Account" },
      ]}
    >
      <Suspense fallback={<DeleteAccountFormSkeleton />}>
        <DeleteAccountContent currentUser={currentUser} />
      </Suspense>
    </LegalPageShell>
  );
}

async function DeleteAccountContent({ currentUser }: { currentUser: UserType | null }) {
  let initialPendingRequest: PendingAccountDeletionRecord | null = null;
  if (currentUser) {
    const pending = await getPendingAccountDeletionForUser(currentUser);
    if (pending) {
      initialPendingRequest = pending as PendingAccountDeletionRecord;
    }
  }

  return (
    <DeleteAccountClient
      currentUser={currentUser}
      initialPendingRequest={initialPendingRequest}
    />
  );
}

function DeleteAccountFormSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-24 rounded-2xl bg-[var(--color-hairline)]/60" />
      <div className="h-48 rounded-2xl bg-[var(--color-hairline)]/50" />
    </div>
  );
}
