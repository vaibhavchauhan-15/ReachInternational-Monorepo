"use client";

import { useState, useCallback, useMemo, useEffect, useRef, useTransition } from "react";
import { highlightText } from "./user-search";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Button,
  useToast,
  ConfirmationDialog,
} from "@/components/ui";
import { AnimatedTrash2 } from "@/components/ui/animated-icons";
import { FileSpreadsheet, Download, FileText, ShieldAlert } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import dynamic from "next/dynamic";
import { useRegisterPageActions } from "@/components/layout/PageActionContext";
import type { User, UserRole } from "@/lib/types/database";

import {
  createUser,
  resetUserPassword,
  toggleUserStatus,
  updateUserRole,
  updateUserSupervisor,
  deleteUser,
  bulkDeleteUsers,
  editUser,
  getPaginatedUsersAction,
  exportUsersFilteredAction,
} from "@/app/actions/users";
import { DEFAULT_SEARCH_DEBOUNCE_MS, isAbortError, mergeHybridSearchDisplay, normalizeSearchQuery } from "@reachinternational/utils";
import { getSupervisorsAction } from "@/app/actions/auth";

import type { UserListAggregates, FilterOption } from "./users-helpers";
import {
  ROLE_OPTIONS,
  SUPERVISOR_ROLE_OPTIONS,
} from "./users-helpers";
import { UsersHeader } from "./UsersHeader";
import { UsersFilters } from "./UsersFilters";
import { UsersTable } from "./UsersTable";
import { PasswordResetModal } from "./PasswordResetModal";

// Re-export helper functions and types for backwards compatibility
export {
  getPendingRoleBadge,
  getInitials,
  getRoleAvatarStyle,
  ROLE_OPTIONS,
  SUPERVISOR_ROLE_OPTIONS,
  STATUS_OPTIONS,
  KYC_OPTIONS,
  DATE_RANGE_OPTIONS,
  SORT_OPTIONS,
} from "./users-helpers";
export type { UserListAggregates, FilterOption } from "./users-helpers";

function extractUserSearchFields(u: User) {
  return [
    u.full_name,
    u.email,
    u.phone,
    u.employee_id,
    u.city,
    u.district,
    u.state,
    u.role,
    u.status,
  ];
}

// Dynamic Imports for Modals
const UserCreateModal = dynamic(
  () => import("./UserCreateModal").then((mod) => mod.UserCreateModal),
  { ssr: false }
);
const UserEditModal = dynamic(
  () => import("./UserEditModal").then((mod) => mod.UserEditModal),
  { ssr: false }
);

export interface UsersPageClientProps {
  users: User[];
  currentUser: User;
  isSuperAdmin: boolean;
  totalPages: number;
  totalCount: number;
  currentPage: number;
  aggregates?: UserListAggregates;
  readOnly?: boolean;
  pendingApprovalCounts?: { total: number; by_type: Record<string, number> };
  initialSupervisors?: Array<{ id: string; full_name: string; email?: string | null; phone?: string | null; role?: string }>;
}

export function UsersPageClient({
  users,
  currentUser,
  isSuperAdmin,
  totalPages,
  totalCount,
  currentPage,
  aggregates,
  readOnly = false,
  pendingApprovalCounts,
  initialSupervisors,
}: UsersPageClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const [isPending, startTransition] = useTransition();

  // Optimistic local state synchronized with server props
  const [usersList, setUsersList] = useState<User[]>(users);

  useEffect(() => { setUsersList(users); }, [users]);

  // ── Pure High-Scale Server-Side Search Engine (Engineered for 100,000+ Users)
  // Queries PostgreSQL via GIN Trigram indexes on (name, phone, email, etc.)
  // Never downloads 100,000 rows to client RAM. Ultra-lean ~15KB network responses.
  const initialUrlSearch = searchParams?.get("search") || "";
  const [localSearchTerm, setLocalSearchTerm] = useState(initialUrlSearch);
  const [committedSearchTerm, setCommittedSearchTerm] = useState(initialUrlSearch);
  const [searchResults, setSearchResults] = useState<User[] | null>(() => {
    return initialUrlSearch ? users : null;
  });
  const [searchResultsQuery, setSearchResultsQuery] = useState<string | null>(() => {
    return initialUrlSearch.trim() ? initialUrlSearch.trim() : null;
  });
  const [searchTotalCount, setSearchTotalCount] = useState<number>(() => {
    return initialUrlSearch ? totalCount : 0;
  });
  const [searchTotalPages, setSearchTotalPages] = useState<number>(() => {
    return initialUrlSearch ? totalPages : 0;
  });
  const [searchPage, setSearchPage] = useState<number>(currentPage);
  const [isSearchLoading, setIsSearchLoading] = useState(false);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const searchSeqRef = useRef(0);
  const lastSyncedUrlSearchRef = useRef(initialUrlSearch);
  const [seenUsersPool, setSeenUsersPool] = useState<User[]>(users);

  useEffect(() => {
    const incoming = [...usersList, ...(searchResults ?? [])];
    if (incoming.length === 0) return;
    setSeenUsersPool((prev) => {
      const map = new Map<string, User>();
      for (const item of incoming) map.set(item.id, item);
      for (const item of prev) {
        if (map.size >= 1000) break;
        if (!map.has(item.id)) map.set(item.id, item);
      }
      return Array.from(map.values());
    });
  }, [usersList, searchResults]);

  const [loading, setLoading] = useState<{
    type: "approve" | "reject" | "create" | "reset" | "toggle" | "role" | "supervisor" | "delete" | "edit";
    id: string;
  } | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [userToDelete, setUserToDelete] = useState<User | null>(null);
  const [userToToggleStatus, setUserToToggleStatus] = useState<User | null>(null);

  const currentRoleOptions = readOnly ? SUPERVISOR_ROLE_OPTIONS : ROLE_OPTIONS;

  useEffect(() => {
    if (!readOnly && searchParams?.get("action") === "create") {
      setShowCreateModal(true);
    }
  }, [searchParams, readOnly]);

  // Strip legacy tab parameter (e.g. ?tab=all) to normalize URL to clean /users
  useEffect(() => {
    if (searchParams?.has("tab")) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("tab");
      const newQuery = params.toString();
      router.replace(newQuery ? `/users?${newQuery}` : "/users", { scroll: false });
    }
  }, [searchParams, router]);

  useEffect(() => {
    if (readOnly) return;
    const handleQuickAddUser = () => {
      setShowCreateModal(true);
    };
    window.addEventListener("reach:quick-add-user", handleQuickAddUser);
    return () => window.removeEventListener("reach:quick-add-user", handleQuickAddUser);
  }, [readOnly]);

  const [showEditModal, setShowEditModal] = useState<User | null>(null);
  const [resetConfirmUser, setResetConfirmUser] = useState<{ id: string; name: string; email: string } | null>(null);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState<{ userId: string; userName: string; password: string } | null>(null);

  // Supervisor state for assignment and filtering
  const [availableSupervisors, setAvailableSupervisors] = useState<Array<{ value: string; label: string; description?: string }>>(() => {
    return (
      initialSupervisors?.map((s) => ({
        value: s.id,
        label: s.full_name,
        description: s.email || undefined,
      })) || []
    );
  });

  useEffect(() => {
    if (readOnly) return;
    getSupervisorsAction().then((res) => { if (Array.isArray(res)) setAvailableSupervisors(res); }).catch(() => {});
  }, [readOnly]);

  const supervisorOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; description?: string }>();
    usersList
      .filter((u) => u.role === "supervisor" && u.status === "active")
      .forEach((s) => {
        map.set(s.id, { value: s.id, label: s.full_name, description: s.email || undefined });
      });
    availableSupervisors.forEach((s) => {
      if (!map.has(s.value)) map.set(s.value, s);
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [usersList, availableSupervisors]);

  const supervisorFilterOptions = useMemo<FilterOption[]>(() => {
    return [
      { id: "all", label: "All Supervisors" },
      ...supervisorOptions.map((s) => ({
        id: s.value,
        label: s.label,
      })),
    ];
  }, [supervisorOptions]);

  // Multi-Selection State
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  // Card multi-select mode: entered via long-press so mobile cards stay clean by default
  const [selectionMode, setSelectionMode] = useState(false);
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  // Search, Filter and Pagination State
  const PAGE_SIZE = 10;
  const [viewMode, setViewMode] = useState<"auto" | "cards" | "table">("auto");

  const roleFilter = searchParams?.get("role") || "all";
  const statusFilter = searchParams?.get("status") || "all";
  const stateFilter = searchParams?.get("state") || "all";
  const supervisorFilter = searchParams?.get("supervisor") || "all";
  const kycFilter = searchParams?.get("kyc") || "all";
  const dateRangeFilter = searchParams?.get("dateRange") || "all";
  const sortBy = searchParams?.get("sort") || "newest";

  const isQueryLoading = isPending || isSearchLoading;

  // Derive a key from current server-side filters to detect changes
  const currentFilterKey = `${roleFilter}:${statusFilter}:${stateFilter}:${supervisorFilter}:${kycFilter}:${dateRangeFilter}:${sortBy}`;

  // Synchronize local search state when URL search param changes via browser back/forward navigation
  useEffect(() => {
    const urlSearch = searchParams?.get("search") || "";
    if (normalizeSearchQuery(urlSearch) !== normalizeSearchQuery(lastSyncedUrlSearchRef.current)) {
      lastSyncedUrlSearchRef.current = urlSearch;
      setLocalSearchTerm(urlSearch);
      setCommittedSearchTerm(urlSearch);
      if (!urlSearch) {
        setSearchResults(null);
        setSearchResultsQuery(null);
        setSearchTotalCount(0);
        setSearchTotalPages(0);
        setSearchPage(1);
      }
    }
  }, [searchParams]);

  // Synchronize search results ONLY when genuine SSR navigation provides search results
  // (never overwrite fresh /api/search/users results on our own replaceState URL update).
  const initialUsersPropRef = useRef(users);
  useEffect(() => {
    const activeSearch = (searchParams?.get("search") || "").trim();
    if (!activeSearch) return;
    if (users === initialUsersPropRef.current) return;
    initialUsersPropRef.current = users;
    if (normalizeSearchQuery(activeSearch) === normalizeSearchQuery(lastSyncedUrlSearchRef.current)) {
      return;
    }
    setSearchResults(users);
    setSearchResultsQuery(activeSearch);
    setCommittedSearchTerm(activeSearch);
    setSearchTotalCount(totalCount);
    setSearchTotalPages(totalPages);
    setSearchPage(currentPage);
  }, [users, searchParams, totalCount, totalPages, currentPage]);

  // Mobile Infinite Scroll State for Cards View
  const [mobileUsersList, setMobileUsersList] = useState<User[]>(users);
  const [mobilePage, setMobilePage] = useState(currentPage);
  const [mobileHasMore, setMobileHasMore] = useState(currentPage < totalPages);

  const hybridSearch = useMemo(
    () =>
      mergeHybridSearchDisplay({
        localQuery: localSearchTerm,
        committedQuery: committedSearchTerm,
        baseItems: usersList,
        cachedPool: [...mobileUsersList, ...seenUsersPool],
        serverItems: searchResults,
        serverQuery: searchResultsQuery,
        extractSearchFields: extractUserSearchFields,
        getId: (u) => u.id,
      }),
    [localSearchTerm, committedSearchTerm, usersList, mobileUsersList, seenUsersPool, searchResults, searchResultsQuery]
  );

  const isSearchActive = hybridSearch.isSearchActive;
  const filteredUsers = hybridSearch.displayItems;
  const hasServerSyncForCurrent =
    isSearchActive &&
    searchResults !== null &&
    normalizeSearchQuery(searchResultsQuery) === normalizeSearchQuery(localSearchTerm);
  const isTypingPendingSync =
    isSearchActive && normalizeSearchQuery(localSearchTerm) !== normalizeSearchQuery(committedSearchTerm);
  const isAwaitingFirstSearchHit =
    isSearchActive && filteredUsers.length === 0 && (isPending || isSearchLoading || isTypingPendingSync);
  const tableIsQueryLoading = isPending || isAwaitingFirstSearchHit;
  const activeDisplayedTotal = hasServerSyncForCurrent
    ? searchTotalCount
    : isSearchActive
    ? filteredUsers.length
    : totalCount;
  const [isLoadingMoreMobile, setIsLoadingMoreMobile] = useState(false);
  const [loadMoreMobileError, setLoadMoreMobileError] = useState<string | null>(null);
  const mobileSentinelRef = useRef<HTMLDivElement>(null);
  const isFetchingMobileRef = useRef(false);

  useEffect(() => {
    setMobileUsersList(users);
    setMobilePage(currentPage);
    setMobileHasMore(currentPage < totalPages);
    setLoadMoreMobileError(null);
  }, [users, currentPage, totalPages]);

  useEffect(() => {
    setMobileUsersList((prevMobile) => {
      const usersMap = new Map(usersList.map((u) => [u.id, u]));
      return prevMobile
        .map((mu) => usersMap.get(mu.id) || mu)
        .filter((mu) => {
          const inInitialPage = users.some((u) => u.id === mu.id);
          if (inInitialPage && !usersMap.has(mu.id)) return false;
          return true;
        });
    });
  }, [usersList, users]);

  const handleLoadMoreMobile = useCallback(async () => {
    const hasMoreToLoad = hasServerSyncForCurrent
      ? searchPage < searchTotalPages
      : isSearchActive
      ? false
      : mobileHasMore;
    if (isFetchingMobileRef.current || !hasMoreToLoad || isLoadingMoreMobile) return;
    isFetchingMobileRef.current = true;
    setIsLoadingMoreMobile(true);
    setLoadMoreMobileError(null);

    try {
      if (hasServerSyncForCurrent) {
        const nextPage = searchPage + 1;
        const apiParams = new URLSearchParams({
          search: localSearchTerm.trim(),
          page: String(nextPage),
          pageSize: "50",
        });
        if (roleFilter !== "all") apiParams.set("role", roleFilter);
        if (statusFilter !== "all") apiParams.set("status", statusFilter);
        if (stateFilter !== "all") apiParams.set("state", stateFilter);
        if (supervisorFilter !== "all") apiParams.set("supervisor", supervisorFilter);
        if (kycFilter !== "all") apiParams.set("kyc", kycFilter);
        if (dateRangeFilter !== "all") apiParams.set("dateRange", dateRangeFilter);
        if (sortBy !== "newest") apiParams.set("sort", sortBy);

        const response = await fetch(`/api/search/users?${apiParams.toString()}`, {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`Failed to load more users (${response.status})`);
        }
        const res = (await response.json()) as {
          users?: User[];
          total?: number;
          totalPages?: number;
        };

        setSearchResults((prev) => {
          const existingIds = new Set((prev || []).map((u) => u.id));
          const newItems = (res.users || []).filter((u) => !existingIds.has(u.id));
          return [...(prev || []), ...newItems];
        });
        setSearchPage(nextPage);
        setSearchTotalPages(res.totalPages ?? 0);
        setSearchTotalCount(res.total ?? 0);
      } else {
        const nextPage = mobilePage + 1;
        const result = await getPaginatedUsersAction({
          search: searchParams?.get("search") || undefined,
          role: roleFilter !== "all" ? roleFilter : undefined,
          status: statusFilter !== "all" ? statusFilter : undefined,
          supervisor: supervisorFilter !== "all" ? supervisorFilter : undefined,
          kyc: kycFilter !== "all" ? kycFilter : undefined,
          state: stateFilter !== "all" ? stateFilter : undefined,
          dateRange: dateRangeFilter !== "all" ? dateRangeFilter : undefined,
          sort: sortBy !== "newest" ? sortBy : undefined,
          page: nextPage,
          pageSize: PAGE_SIZE,
        });

        if (result.error) {
          setLoadMoreMobileError(result.error);
        } else {
          setMobileUsersList((prev) => {
            const existingIds = new Set(prev.map((u) => u.id));
            const newItems = (result.users || []).filter((u) => !existingIds.has(u.id));
            return [...prev, ...newItems];
          });
          setMobilePage(nextPage);
          setMobileHasMore(nextPage < result.totalPages);
        }
      }
    } catch (err: unknown) {
      setLoadMoreMobileError(err instanceof Error ? err.message : "Failed to load more users.");
    } finally {
      setIsLoadingMoreMobile(false);
      isFetchingMobileRef.current = false;
    }
  }, [
    isSearchActive,
    searchPage,
    searchTotalPages,
    mobileHasMore,
    isLoadingMoreMobile,
    localSearchTerm,
    roleFilter,
    statusFilter,
    stateFilter,
    supervisorFilter,
    kycFilter,
    dateRangeFilter,
    sortBy,
    mobilePage,
    searchParams,
    PAGE_SIZE,
  ]);

  useEffect(() => {
    const sentinel = mobileSentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0];
        if (first && first.isIntersecting) handleLoadMoreMobile();
      },
      { root: null, rootMargin: "300px", threshold: 0.1 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [handleLoadMoreMobile]);

  const handleMobileRetry = useCallback(() => {
    setLoadMoreMobileError(null);
    handleLoadMoreMobile();
  }, [handleLoadMoreMobile]);

  const updateFilter = useCallback((key: string, value: string) => {
    const params = typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams(searchParams?.toString() || "");
    if (value && value !== "all" && value !== "") params.set(key, value);
    else params.delete(key);
    params.delete("page"); // Reset to page 1 whenever any filter changes
    if (localSearchTerm.trim()) {
      params.set("search", localSearchTerm.trim());
    } else {
      params.delete("search");
    }
    const newQuery = params.toString();
    startTransition(() => {
      router.push(newQuery ? `/users?${newQuery}` : "/users", { scroll: false });
    });
  }, [localSearchTerm, searchParams, router]);

  // Hybrid Server-Side Search Sync:
  // - 0ms in-memory filtering via mergeHybridSearchDisplay over loaded/cached users
  // - Debounced (250ms) abortable GET /api/search/users for full-directory results
  // - Synchronizes ?search= into active URL after typing pause
  const executeServerSearch = useCallback(
    (query: string, page: number = 1) => {
      const trimmed = query.trim();

      if (!trimmed) {
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
        if (searchAbortRef.current) searchAbortRef.current.abort();
        searchSeqRef.current++;
        setCommittedSearchTerm("");
        setSearchResults(null);
        setSearchResultsQuery(null);
        setSearchTotalCount(0);
        setSearchTotalPages(0);
        setSearchPage(1);
        setIsSearchLoading(false);

        if (typeof window !== "undefined") {
          const currentParams = new URLSearchParams(window.location.search);
          currentParams.delete("search");
          currentParams.delete("page");
          const newQuery = currentParams.toString();
          lastSyncedUrlSearchRef.current = "";
          window.history.replaceState(null, "", newQuery ? `/users?${newQuery}` : "/users");
        }
        return;
      }

      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
      }
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }

      const controller = new AbortController();
      searchAbortRef.current = controller;
      const seqId = ++searchSeqRef.current;

      searchTimerRef.current = setTimeout(async () => {
        if (controller.signal.aborted || seqId !== searchSeqRef.current) return;
        setIsSearchLoading(true);

        try {
          const apiParams = new URLSearchParams({
            search: trimmed,
            page: String(page),
            pageSize: "50",
          });
          if (roleFilter !== "all") apiParams.set("role", roleFilter);
          if (statusFilter !== "all") apiParams.set("status", statusFilter);
          if (stateFilter !== "all") apiParams.set("state", stateFilter);
          if (supervisorFilter !== "all") apiParams.set("supervisor", supervisorFilter);
          if (kycFilter !== "all") apiParams.set("kyc", kycFilter);
          if (dateRangeFilter !== "all") apiParams.set("dateRange", dateRangeFilter);
          if (sortBy !== "newest") apiParams.set("sort", sortBy);

          const response = await fetch(`/api/search/users?${apiParams.toString()}`, {
            method: "GET",
            signal: controller.signal,
            headers: { Accept: "application/json" },
            cache: "no-store",
          });

          if (!response.ok) {
            throw new Error(`User search failed (${response.status})`);
          }

          const res = (await response.json()) as {
            users?: User[];
            total?: number;
            totalPages?: number;
          };

          if (!controller.signal.aborted && seqId === searchSeqRef.current) {
            setSearchResults(res.users ?? []);
            setSearchResultsQuery(trimmed);
            setSearchTotalCount(res.total ?? 0);
            setSearchTotalPages(res.totalPages ?? 0);
            setSearchPage(page);
            setCommittedSearchTerm(trimmed);
            setIsSearchLoading(false);

            if (typeof window !== "undefined") {
              const currentParams = new URLSearchParams(window.location.search);
              currentParams.set("search", trimmed);
              if (page > 1) {
                currentParams.set("page", String(page));
              } else {
                currentParams.delete("page");
              }
              const newQuery = currentParams.toString();
              lastSyncedUrlSearchRef.current = trimmed;
              window.history.replaceState(null, "", newQuery ? `/users?${newQuery}` : "/users");
            }
          }
        } catch (err: unknown) {
          if (!isAbortError(err, controller.signal) && seqId === searchSeqRef.current) {
            console.error("[Search] Server query error:", err);
            setIsSearchLoading(false);
            toast("error", "Search failed", "Could not search the user directory. Please try again.");
          }
        }
      }, DEFAULT_SEARCH_DEBOUNCE_MS);
    },
    [roleFilter, statusFilter, stateFilter, supervisorFilter, kycFilter, dateRangeFilter, sortBy]
  );

  const handleSearchChange = useCallback(
    (val: string) => {
      setLocalSearchTerm(val);
      executeServerSearch(val, 1);
    },
    [executeServerSearch]
  );

  const handlePageChange = useCallback(
    (newPage: number) => {
      if (isSearchActive) {
        executeServerSearch(localSearchTerm, newPage);
        return;
      }
      const params = typeof window !== "undefined"
        ? new URLSearchParams(window.location.search)
        : new URLSearchParams(searchParams?.toString() || "");
      if (newPage > 1) {
        params.set("page", String(newPage));
      } else {
        params.delete("page");
      }
      if (localSearchTerm.trim()) {
        params.set("search", localSearchTerm.trim());
      }
      const newQuery = params.toString();
      startTransition(() => {
        router.push(newQuery ? `/users?${newQuery}` : "/users", { scroll: false });
      });
    },
    [isSearchActive, localSearchTerm, executeServerSearch, searchParams, router]
  );

  const prevUsersFilterKeyRef = useRef(currentFilterKey);
  // If active filters change while searching, reset pool & refresh the search results
  useEffect(() => {
    if (prevUsersFilterKeyRef.current !== currentFilterKey) {
      prevUsersFilterKeyRef.current = currentFilterKey;
      setSeenUsersPool(usersList);
      setSearchResults(null);
      setSearchResultsQuery(null);
    }
    if (localSearchTerm.trim()) {
      executeServerSearch(localSearchTerm, 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFilterKey]);

  // Clean up search timers and in-flight requests on unmount
  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      if (searchAbortRef.current) searchAbortRef.current.abort();
    };
  }, []);

  const handleSearchSubmit = useCallback((e?: React.FormEvent) => {
    if (e) e.preventDefault();
  }, []);



  const handleCreateUser = async (formData: any) => {
    setLoading({ type: "create", id: "new" });
    const result = await createUser(formData);
    setLoading(null);
    if (result.error) {
      toast("error", result.error);
    } else {
      toast("success", result.message || "User account created successfully");
      setShowCreateModal(false);
      router.refresh();
    }
  };

  const handleEditUser = async (formData: any) => {
    if (!showEditModal) return;
    const userId = showEditModal.id;
    setLoading({ type: "edit", id: userId });

    const prevUsers = usersList;
    const prevMobile = mobileUsersList;
    const prevSearch = searchResults;
    const userUpdater = (u: User) =>
      u.id === userId
        ? {
            ...u,
            full_name: formData.full_name ?? u.full_name,
            email: formData.email ?? u.email,
            phone: formData.phone ?? u.phone,
            role: formData.role ?? u.role,
            status: formData.status ?? u.status,
            shift_time: formData.shift_time ?? u.shift_time,
            address: formData.address ?? u.address,
            aadhaar_number: formData.aadhaar_number ?? u.aadhaar_number,
            license_number: formData.license_number ?? u.license_number,
            state: formData.state ?? u.state,
            state_id: formData.state_id !== undefined ? (formData.state_id ? Number(formData.state_id) : null) : u.state_id,
            district: formData.district ?? u.district,
            city: formData.city ?? u.city,
            supervisor_id: formData.supervisor_id ?? u.supervisor_id,
            working_location_id: formData.working_location_id ?? u.working_location_id,
          }
        : u;

    setUsersList((prev) => prev.map(userUpdater));
    setMobileUsersList((prev) => prev.map(userUpdater));
    setSearchResults((prev) => (prev ? prev.map(userUpdater) : null));

    try {
      const result = await editUser(userId, formData);
      setLoading(null);
      if (result.error) {
        setUsersList(prevUsers);
        setMobileUsersList(prevMobile);
        setSearchResults(prevSearch);
        toast("error", result.error);
      } else {
        toast("success", result.message || "User updated successfully");
        setShowEditModal(null);
        router.refresh();
      }
    } catch (err: any) {
      setLoading(null);
      setUsersList(prevUsers);
      setMobileUsersList(prevMobile);
      setSearchResults(prevSearch);
      toast("error", err?.message || "Failed to update user.");
    }
  };

  const handleResetPassword = useCallback((user: User) => {
    setResetConfirmUser({ id: user.id, name: user.full_name, email: user.email });
  }, []);

  const handleConfirmResetPassword = async () => {
    if (!resetConfirmUser) return;
    setIsResettingPassword(true);
    try {
      const result = await resetUserPassword(resetConfirmUser.id);
      setIsResettingPassword(false);
      setResetConfirmUser(null);
      if (result.formState?.error) {
        toast("error", result.formState.error);
      } else if (result.newPassword) {
        setShowPasswordModal({
          userId: resetConfirmUser.id,
          userName: resetConfirmUser.name,
          password: result.newPassword,
        });
      } else {
        toast("success", result.formState?.message || "Password reset instructions sent");
      }
    } catch (err: any) {
      setIsResettingPassword(false);
      toast("error", err?.message || "Failed to reset password.");
    }
  };

  const handleConfirmToggleStatus = useCallback(async () => {
    if (!userToToggleStatus) return;
    const userId = userToToggleStatus.id;
    const currentStatus = userToToggleStatus.status;
    const newStatus = currentStatus === "active" ? "inactive" : "active";
    const userName = userToToggleStatus.full_name;

    setLoading({ type: "toggle", id: userId });

    try {
      const result = await toggleUserStatus(userId);
      setLoading(null);
      if (result.error) {
        toast("error", result.error);
      } else {
        // Persist the new status and update the UI only after the server confirms success
        setUsersList((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, status: newStatus as any } : u))
        );
        setMobileUsersList((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, status: newStatus as any } : u))
        );
        setSearchResults((prev) =>
          prev ? prev.map((u) => (u.id === userId ? { ...u, status: newStatus as any } : u)) : null
        );
        toast(
          "success",
          result.message || `User ${userName || ""} ${newStatus === "active" ? "activated" : "deactivated"} successfully`
        );
        setUserToToggleStatus(null);
        router.refresh();
      }
    } catch (err: any) {
      setLoading(null);
      toast("error", err?.message || "Failed to update status.");
    }
  }, [userToToggleStatus, router, toast]);

  const handleRoleChange = useCallback(
    async (userId: string, newRole: UserRole) => {
      const prevUsers = usersList;
      const prevMobile = mobileUsersList;
      const prevSearch = searchResults;
      setUsersList((prev) => prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u)));
      setMobileUsersList((prev) => prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u)));
      setSearchResults((prev) =>
        prev ? prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u)) : null
      );
      setLoading({ type: "role", id: userId });

      try {
        const result = await updateUserRole(userId, newRole);
        setLoading(null);
        if (result.error) {
          setUsersList(prevUsers);
          setMobileUsersList(prevMobile);
          setSearchResults(prevSearch);
          toast("error", result.error);
        } else {
          toast("success", result.message || "Role updated successfully");
          router.refresh();
        }
      } catch (err: any) {
        setLoading(null);
        setUsersList(prevUsers);
        setMobileUsersList(prevMobile);
        setSearchResults(prevSearch);
        toast("error", err?.message || "Failed to update role.");
      }
    },
    [usersList, mobileUsersList, searchResults, router, toast]
  );

  const handleSupervisorChange = useCallback(
    async (userId: string, supervisorIds: string[] | string | null) => {
      const prevUsers = usersList;
      const prevMobile = mobileUsersList;
      const prevSearch = searchResults;
      const primaryId = Array.isArray(supervisorIds) ? supervisorIds[0] ?? null : supervisorIds;
      const matchedSup = primaryId
        ? availableSupervisors.find((s) => s.value === primaryId)
        : undefined;
      const supObj = matchedSup ? { id: matchedSup.value, full_name: matchedSup.label } : null;
      const patchSupervisor = (u: User) =>
        u.id === userId
          ? {
              ...u,
              supervisor_id: primaryId,
              supervisor_ids: primaryId ? [primaryId] : [],
              supervisor: supObj,
              supervisors: supObj ? [supObj] : [],
            }
          : u;
      setUsersList((prev) => prev.map(patchSupervisor));
      setMobileUsersList((prev) => prev.map(patchSupervisor));
      setSearchResults((prev) => (prev ? prev.map(patchSupervisor) : null));
      setLoading({ type: "supervisor", id: userId });

      try {
        const result = await updateUserSupervisor(userId, supervisorIds);
        setLoading(null);
        if (result.error) {
          setUsersList(prevUsers);
          setMobileUsersList(prevMobile);
          setSearchResults(prevSearch);
          toast("error", result.error);
        } else {
          toast("success", result.message || "Supervisor updated successfully");
          router.refresh();
        }
      } catch (err: any) {
        setLoading(null);
        setUsersList(prevUsers);
        setMobileUsersList(prevMobile);
        setSearchResults(prevSearch);
        toast("error", err?.message || "Failed to update supervisor.");
      }
    },
    [usersList, mobileUsersList, searchResults, availableSupervisors, router, toast]
  );

  const handleDeleteUser = useCallback(
    async (user: User) => {
      setLoading({ type: "delete", id: user.id });

      try {
        const result = await deleteUser(user.id);
        setLoading(null);
        if (result.error) {
          toast("error", result.error);
        } else {
          setUsersList((prev) => prev.filter((u) => u.id !== user.id));
          setMobileUsersList((prev) => prev.filter((u) => u.id !== user.id));
          setSearchResults((prev) => (prev ? prev.filter((u) => u.id !== user.id) : null));
          setSelectedUserIds((prev) => prev.filter((id) => id !== user.id));
          setUserToDelete(null);
          toast("success", result.message || `User ${user.full_name} processed`);
          router.refresh();
        }
      } catch (err: any) {
        setLoading(null);
        toast("error", err?.message || "Failed to delete user.");
      }
    },
    [router, toast]
  );

  // Bulk Selection & Export Handlers
  const handleToggleSelect = useCallback((userId: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  }, []);

  // Long press on a touch card enters multi-select mode and selects that card
  const handleLongPressSelect = useCallback((userId: string) => {
    setSelectionMode(true);
    setSelectedUserIds((prev) => (prev.includes(userId) ? prev : [...prev, userId]));
  }, []);

  // Card selection UI is only active while something is actually selected, so clearing
  // the selection instantly restores the clean card layout (no lingering checkboxes).
  const cardSelectionMode = selectionMode && selectedUserIds.length > 0;

  const currentRenderedUsers = isSearchActive ? filteredUsers : usersList;

  const handleSelectAllFiltered = useCallback(() => {
    const list = isSearchActive ? filteredUsers : usersList;
    if (selectedUserIds.length === list.length && list.length > 0) {
      setSelectedUserIds([]);
    } else {
      setSelectedUserIds(list.map((u) => u.id));
    }
  }, [selectedUserIds, isSearchActive, filteredUsers, usersList]);

  const handleClearSelection = useCallback(() => {
    setSelectedUserIds([]);
    setSelectionMode(false);
  }, []);

  const allFilteredSelected = currentRenderedUsers.length > 0 && selectedUserIds.length === currentRenderedUsers.length;
  const someFilteredSelected = selectedUserIds.length > 0 && selectedUserIds.length < currentRenderedUsers.length;

  const handleBulkDeleteConfirm = useCallback(async () => {
    if (selectedUserIds.length === 0) return;
    const prevUsers = usersList;
    const prevMobile = mobileUsersList;
    const prevSearch = searchResults;
    const deletedCount = selectedUserIds.length;

    setUsersList((prev) => prev.filter((u) => !selectedUserIds.includes(u.id)));
    setMobileUsersList((prev) => prev.filter((u) => !selectedUserIds.includes(u.id)));
    setSearchResults((prev) => (prev ? prev.filter((u) => !selectedUserIds.includes(u.id)) : null));
    setIsBulkDeleting(true);

    try {
      const result = await bulkDeleteUsers(selectedUserIds);
      setIsBulkDeleting(false);
      setShowBulkDeleteModal(false);
      if (result.error) {
        setUsersList(prevUsers);
        setMobileUsersList(prevMobile);
        setSearchResults(prevSearch);
        toast("error", result.error);
      } else {
        setSelectedUserIds([]);
        toast("success", result.message || `Successfully deleted ${deletedCount} users`);
        router.refresh();
      }
    } catch (err: any) {
      setIsBulkDeleting(false);
      setShowBulkDeleteModal(false);
      setUsersList(prevUsers);
      setMobileUsersList(prevMobile);
      setSearchResults(prevSearch);
      toast("error", err?.message || "Failed to delete selected users.");
    }
  }, [selectedUserIds, usersList, mobileUsersList, searchResults, router, toast]);

  // Export Implementations (Excel, CSV, PDF with 12 clean unified columns)
  const handleExportCurrentPage = useCallback(
    async (format: "xlsx" | "csv" | "pdf") => {
      try {
        const { exportUsersToExcel, exportUsersToCSV, exportUsersToPDF } = await import("@/lib/utils/users-export");
        if (format === "xlsx") {
          exportUsersToExcel(usersList, "Users-Page", `Page ${currentPage}`);
        } else if (format === "csv") {
          exportUsersToCSV(usersList, "Users-Page");
        } else {
          exportUsersToPDF(usersList, "Users-Page", `Page ${currentPage}`);
        }
        toast("success", `Exported ${usersList.length} users to .${format}`);
      } catch (err: any) {
        toast("error", err?.message || "Failed to export current page.");
      }
    },
    [usersList, currentPage, toast]
  );

  const handleExportFiltered = useCallback(
    async (format: "xlsx" | "csv" | "pdf") => {
      try {
        const filteredUsers = await exportUsersFilteredAction({
          search: searchParams?.get("search") || undefined,
          role: searchParams?.get("role") || undefined,
          status: searchParams?.get("status") || undefined,
          supervisor: searchParams?.get("supervisor") || undefined,
          kyc: searchParams?.get("kyc") || undefined,
          state: searchParams?.get("state") || undefined,
          dateRange: searchParams?.get("dateRange") || undefined,
          sort: searchParams?.get("sort") || undefined,
        });

        const { exportUsersToExcel, exportUsersToCSV, exportUsersToPDF } = await import("@/lib/utils/users-export");
        if (format === "xlsx") {
          exportUsersToExcel(filteredUsers, "Users-Filtered", "Filtered Results");
        } else if (format === "csv") {
          exportUsersToCSV(filteredUsers, "Users-Filtered");
        } else {
          exportUsersToPDF(filteredUsers, "Users-Filtered", "Filtered Results");
        }
        toast("success", `Exported ${filteredUsers.length} users to .${format}`);
      } catch (err: any) {
        toast("error", err?.message || "Failed to export filtered dataset.");
      }
    },
    [searchParams, toast]
  );

  const handleExportAll = useCallback(
    async (format: "xlsx" | "csv" | "pdf") => {
      try {
        const allUsers = await exportUsersFilteredAction({});
        const { exportUsersToExcel, exportUsersToCSV, exportUsersToPDF } = await import("@/lib/utils/users-export");
        if (format === "xlsx") {
          exportUsersToExcel(allUsers, "Users-Directory-All", "Full Directory");
        } else if (format === "csv") {
          exportUsersToCSV(allUsers, "Users-Directory-All");
        } else {
          exportUsersToPDF(allUsers, "Users-Directory-All", "Full Directory");
        }
        toast("success", `Exported entire directory (${allUsers.length} users) to .${format}`);
      } catch (err: any) {
        toast("error", err?.message || "Failed to export full directory.");
      }
    },
    [toast]
  );

  const handleExportSelected = useCallback(
    async (format: "xlsx" | "csv" | "pdf") => {
      if (selectedUserIds.length === 0) return;
      try {
        const poolMap = new Map<string, User>();
        for (const u of [...usersList, ...mobileUsersList, ...(searchResults ?? []), ...seenUsersPool]) {
          if (!poolMap.has(u.id)) poolMap.set(u.id, u);
        }
        const selectedUsers = selectedUserIds
          .map((id) => poolMap.get(id))
          .filter((u): u is User => Boolean(u));
        const { exportUsersToExcel, exportUsersToCSV, exportUsersToPDF } = await import("@/lib/utils/users-export");
        if (format === "xlsx") {
          exportUsersToExcel(selectedUsers, "Users-Selected", "Selected Users");
        } else if (format === "csv") {
          exportUsersToCSV(selectedUsers, "Users-Selected");
        } else {
          exportUsersToPDF(selectedUsers, "Users-Selected", "Selected Users");
        }
        toast("success", `Exported ${selectedUsers.length} selected users to .${format}`);
      } catch (err: any) {
        toast("error", err?.message || "Failed to export selected users.");
      }
    },
    [selectedUserIds, usersList, mobileUsersList, searchResults, seenUsersPool, toast]
  );

  useEffect(() => {
    const handleQuickExportExcel = () => {
      if (selectedUserIds.length > 0) {
        handleExportSelected("xlsx");
      } else {
        handleExportFiltered("xlsx");
      }
    };
    const handleQuickExportCsv = () => {
      if (selectedUserIds.length > 0) {
        handleExportSelected("csv");
      } else {
        handleExportFiltered("csv");
      }
    };
    const handleQuickExportPdf = () => {
      if (selectedUserIds.length > 0) {
        handleExportSelected("pdf");
      } else {
        handleExportFiltered("pdf");
      }
    };
    const handleQuickExport = (e: Event) => {
      const customEvent = e as CustomEvent<{ format?: "excel" | "csv" | "pdf" }>;
      const format = customEvent.detail?.format;
      if (format === "csv") {
        handleQuickExportCsv();
      } else if (format === "pdf") {
        handleQuickExportPdf();
      } else {
        handleQuickExportExcel();
      }
    };

    window.addEventListener("reach:quick-export-excel", handleQuickExportExcel);
    window.addEventListener("reach:quick-export-csv", handleQuickExportCsv);
    window.addEventListener("reach:quick-export-pdf", handleQuickExportPdf);
    window.addEventListener("reach:quick-export", handleQuickExport);
    window.addEventListener("reach:quick-print", handleQuickExportPdf);
    return () => {
      window.removeEventListener("reach:quick-export-excel", handleQuickExportExcel);
      window.removeEventListener("reach:quick-export-csv", handleQuickExportCsv);
      window.removeEventListener("reach:quick-export-pdf", handleQuickExportPdf);
      window.removeEventListener("reach:quick-export", handleQuickExport);
      window.removeEventListener("reach:quick-print", handleQuickExportPdf);
    };
  }, [selectedUserIds, handleExportSelected, handleExportFiltered]);

  useRegisterPageActions(
    useMemo(
      () => ({
        onAdd: readOnly ? undefined : () => setShowCreateModal(true),
        onExportExcel: () => {
          if (selectedUserIds.length > 0) {
            handleExportSelected("xlsx");
          } else {
            handleExportFiltered("xlsx");
          }
        },
        onExportCSV: () => {
          if (selectedUserIds.length > 0) {
            handleExportSelected("csv");
          } else {
            handleExportFiltered("csv");
          }
        },
        onExportPDF: () => {
          if (selectedUserIds.length > 0) {
            handleExportSelected("pdf");
          } else {
            handleExportFiltered("pdf");
          }
        },
        onPrint: () => {
          if (selectedUserIds.length > 0) {
            handleExportSelected("pdf");
          } else {
            handleExportFiltered("pdf");
          }
        },
        onRefresh: () => router.refresh(),
      }),
      [readOnly, selectedUserIds, handleExportSelected, handleExportFiltered, router]
    )
  );

  const stateOptions = useMemo(() => {
    const baseStates = aggregates?.states ?? [];
    if (baseStates.length === 0) {
      const stateSet = new Set<string>();
      usersList.forEach((u) => { if (u.state) stateSet.add(u.state); });
      return [
        { id: "all", label: "All States", dotColor: "" },
        ...Array.from(stateSet).sort().map((st) => ({
          id: st,
          label: st,
          dotColor: "bg-indigo-500",
        })),
      ];
    }
    return [
      { id: "all", label: "All States", dotColor: "" },
      ...baseStates.map((st) => ({
        id: st.id,
        label: st.label,
        dotColor: "bg-indigo-500",
      })),
    ];
  }, [aggregates?.states, usersList]);

  const activeFilterCount =
    (roleFilter !== "all" ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0) +
    (stateFilter !== "all" ? 1 : 0) +
    (supervisorFilter !== "all" ? 1 : 0) +
    (kycFilter !== "all" ? 1 : 0) +
    (dateRangeFilter !== "all" ? 1 : 0) +
    (sortBy !== "newest" ? 1 : 0) +
    (localSearchTerm.trim() !== "" ? 1 : 0);

  const resetFilters = useCallback(() => {
    setLocalSearchTerm("");
    setCommittedSearchTerm("");
    lastSyncedUrlSearchRef.current = "";
    searchSeqRef.current++;
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (searchAbortRef.current) searchAbortRef.current.abort();
    setSearchResults(null);
    setSearchResultsQuery(null);
    setSearchTotalCount(0);
    setSearchTotalPages(0);
    setSearchPage(1);
    setIsSearchLoading(false);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/users");
    }
    startTransition(() => {
      router.push("/users", { scroll: false });
    });
  }, [router]);

  const findUserById = useCallback(
    (userId: string) =>
      searchResults?.find((x) => x.id === userId) ??
      mobileUsersList.find((x) => x.id === userId) ??
      usersList.find((x) => x.id === userId) ??
      seenUsersPool.find((x) => x.id === userId),
    [searchResults, mobileUsersList, usersList, seenUsersPool]
  );

  return (
    <div className="flex flex-col gap-6 pb-28 md:pb-6">
      {/* 1. Header with Export Menu & KPI Cards */}
      <UsersHeader
        totalCount={totalCount}
        readOnly={readOnly}
        roleFilter={roleFilter}
        statusFilter={statusFilter}
        aggregates={aggregates}
        usersCount={usersList.length}
        pendingCount={pendingApprovalCounts?.by_type?.registration || 0}
        profileRequestsCount={pendingApprovalCounts?.by_type?.profile_change || 0}
        deletionRequestsCount={pendingApprovalCounts?.by_type?.account_deletion || 0}
        selectedCount={selectedUserIds.length}
        onRoleFilterChange={(val) => updateFilter("role", val)}
        onStatusFilterChange={(val) => updateFilter("status", val)}
        onAddUser={() => setShowCreateModal(true)}
        onExportCurrentPage={handleExportCurrentPage}
        onExportFiltered={handleExportFiltered}
        onExportAll={handleExportAll}
        onExportSelected={handleExportSelected}
        onScrollToProfileRequests={() => {
          router.push("/approvals?type=profile_change");
        }}
        onScrollToDeletionRequests={() => {
          router.push("/approvals?type=account_deletion");
        }}
        onScrollToPendingApprovals={() => {
          router.push("/approvals?type=registration");
        }}
      />

      {/* Centralized Approvals Alert Banner (Admin Only) */}
      {!readOnly && (currentUser.role === "admin" || currentUser.role === "super_admin") && (pendingApprovalCounts?.total || 0) > 0 && (
        <div className="rounded-xl border border-amber-300/80 dark:border-amber-800/80 bg-amber-50/60 dark:bg-amber-950/25 p-3.5 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4 shadow-2xs">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0 text-amber-600 dark:text-amber-400 mt-0.5 sm:mt-0">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs sm:text-sm font-bold text-[var(--color-ink)] leading-snug">
                Pending Approvals in Central Queue
              </h4>
              <p className="text-[11px] sm:text-xs text-[var(--color-mute)] mt-0.5 leading-relaxed">
                {pendingApprovalCounts?.total} approval request{(pendingApprovalCounts?.total || 0) === 1 ? "" : "s"} awaiting review in the Centralized Approval Engine.
              </p>
            </div>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => router.push("/approvals")}
            className="w-full sm:w-auto h-10 sm:h-8 min-h-[44px] sm:min-h-[32px] text-xs px-4 font-semibold shrink-0 cursor-pointer justify-center rounded-lg sm:rounded-md active:scale-[0.99] transition-transform"
          >
            Review in Approvals →
          </Button>
        </div>
      )}

      {/* 5. Filter Toolbar & Dropdowns */}
      <UsersFilters
        searchTerm={localSearchTerm}
        onSearchChange={handleSearchChange}
        onSubmitSearch={handleSearchSubmit}
        isQueryLoading={isQueryLoading}
        searchStatusHint={
          isSearchActive
            ? isSearchLoading
              ? "Syncing..."
              : `${activeDisplayedTotal} ${activeDisplayedTotal === 1 ? "match" : "matches"}`
            : undefined
        }
        activeFilterCount={activeFilterCount}
        onResetFilters={resetFilters}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        roleFilter={roleFilter}
        onRoleFilterChange={(val) => updateFilter("role", val)}
        statusFilter={statusFilter}
        onStatusFilterChange={(val) => updateFilter("status", val)}
        stateFilter={stateFilter}
        onStateFilterChange={(val) => updateFilter("state", val)}
        supervisorFilter={supervisorFilter}
        onSupervisorFilterChange={(val) => updateFilter("supervisor", val)}
        kycFilter={kycFilter}
        onKycFilterChange={(val) => updateFilter("kyc", val)}
        dateRangeFilter={dateRangeFilter}
        onDateRangeFilterChange={(val) => updateFilter("dateRange", val)}
        sortBy={sortBy}
        onSortByChange={(val) => updateFilter("sort", val)}
        roleOptions={currentRoleOptions}
        stateOptions={stateOptions}
        supervisorOptions={supervisorFilterOptions}
      />

      {/* 6. Content View: Desktop Table / Mobile Cards */}
      <UsersTable
        viewMode={viewMode}
        usersList={isSearchActive ? filteredUsers : usersList}
        mobileUsersList={isSearchActive ? filteredUsers : mobileUsersList}
        currentUser={currentUser}
        isSuperAdmin={isSuperAdmin}
        readOnly={readOnly}
        loading={loading}
        isQueryLoading={tableIsQueryLoading}
        selectedUserIds={selectedUserIds}
        allFilteredSelected={allFilteredSelected}
        someFilteredSelected={someFilteredSelected}
        selectionMode={cardSelectionMode}
        onSelectAllFiltered={handleSelectAllFiltered}
        onToggleSelect={handleToggleSelect}
        onLongPressSelect={handleLongPressSelect}
        onEditUser={(u) => setShowEditModal(u)}
        onResetPassword={(userId) => {
          const u = findUserById(userId);
          if (u) handleResetPassword(u);
        }}
        onToggleStatus={(userId) => {
          const u = findUserById(userId);
          if (u) setUserToToggleStatus(u);
        }}
        onRoleChange={handleRoleChange}
        onSupervisorChange={handleSupervisorChange}
        onDeleteUser={(userId) => {
          const u = findUserById(userId);
          if (u) setUserToDelete(u);
        }}
        supervisors={supervisorOptions}
        searchTerm={localSearchTerm}
        activeFilterCount={activeFilterCount}
        onResetFilters={resetFilters}
        currentPage={hasServerSyncForCurrent ? searchPage : isSearchActive ? 1 : currentPage}
        totalPages={hasServerSyncForCurrent ? searchTotalPages : isSearchActive ? 1 : totalPages}
        totalCount={activeDisplayedTotal}
        pageSize={hasServerSyncForCurrent ? 50 : PAGE_SIZE}
        onPageChange={handlePageChange}
        mobileHasMore={hasServerSyncForCurrent ? searchPage < searchTotalPages : isSearchActive ? false : mobileHasMore}
        isLoadingMoreMobile={isLoadingMoreMobile}
        loadMoreMobileError={loadMoreMobileError}
        onMobileRetry={handleMobileRetry}
        mobileSentinelRef={mobileSentinelRef}
      />

      {/* 7. Dialogs & Modals */}
      {showCreateModal && (
        <UserCreateModal
          open={showCreateModal}
          onClose={() => {
            setShowCreateModal(false);
            if (searchParams?.get("action") === "create") {
              const url = new URL(window.location.href);
              url.searchParams.delete("action");
              router.replace(url.pathname + (url.search ? url.search : ""));
            }
          }}
          isSuperAdmin={isSuperAdmin}
          loading={loading?.type === "create"}
          onSubmit={handleCreateUser}
          supervisors={supervisorOptions}
        />
      )}

      {showEditModal && (
        <UserEditModal
          user={showEditModal}
          isSuperAdmin={isSuperAdmin}
          onClose={() => setShowEditModal(null)}
          loading={loading?.type === "edit"}
          onSubmit={handleEditUser}
          supervisors={supervisorOptions}
        />
      )}

      {resetConfirmUser && (
        <ConfirmationDialog
          isOpen={!!resetConfirmUser}
          onClose={() => setResetConfirmUser(null)}
          onConfirm={handleConfirmResetPassword}
          title="Reset User Password"
          description={
            <p className="text-xs text-[var(--color-body)] leading-relaxed">
              Are you sure you want to reset the security password for{" "}
              <strong className="text-[var(--color-ink)] font-semibold">{resetConfirmUser.name}</strong>{" "}
              {resetConfirmUser.email && (
                <span className="text-[var(--color-mute)]">({resetConfirmUser.email})</span>
              )}?
            </p>
          }
          confirmLabel={isResettingPassword ? "Resetting..." : "Reset Password"}
          cancelLabel="Cancel"
          variant="warning"
          loading={isResettingPassword}
        />
      )}

      {showPasswordModal && (
        <PasswordResetModal
          open={!!showPasswordModal}
          onClose={() => setShowPasswordModal(null)}
          userName={showPasswordModal.userName}
          temporaryPassword={showPasswordModal.password}
        />
      )}

      {/* Floating Bulk Actions Bar */}
      <AnimatePresence>
        {!readOnly && selectedUserIds.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 450, damping: 30 }}
            className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-40 w-[96%] sm:w-auto sm:min-w-[430px] max-w-xl bg-[var(--color-ink)] text-white dark:bg-[#1a1a1a] dark:text-neutral-100 rounded-xl shadow-[0_12px_40px_rgba(0,0,0,0.35)] border border-neutral-700/60 p-1.5 px-2 flex items-center gap-1.5 backdrop-blur-md"
          >
            <div className="flex items-center gap-1 sm:gap-2 min-w-0">
              <span className="flex items-center justify-center h-7 min-w-7 px-1.5 rounded-full bg-white/20 text-[11px] font-bold text-white tabular-nums shrink-0">
                {selectedUserIds.length}
              </span>
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                className="min-h-[44px] sm:min-h-[32px] px-2 rounded-lg text-[11px] font-semibold text-neutral-200 hover:text-white hover:bg-white/10 whitespace-nowrap cursor-pointer touch-manipulation transition-colors flex items-center"
                title={allFilteredSelected ? "Clear current selection" : "Select every user in this view"}
              >
                {allFilteredSelected ? "Deselect" : "Select All"}
              </button>
              <button
                type="button"
                onClick={handleClearSelection}
                className="min-h-[44px] sm:min-h-[32px] px-2 rounded-lg text-[11px] text-neutral-300 hover:text-white hover:bg-white/10 underline cursor-pointer whitespace-nowrap touch-manipulation transition-colors flex items-center"
              >
                Clear
              </button>
            </div>

            <div className="flex items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={() => handleExportSelected("xlsx")}
                className="h-11 sm:h-8 min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-0 px-2.5 sm:px-3 rounded-lg sm:rounded-sm text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/15 shadow-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.98] touch-manipulation"
                title="Export selected users to Excel (.xlsx)"
                aria-label="Export selected users to Excel"
              >
                <FileSpreadsheet className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-emerald-400" />
                <span className="hidden sm:inline">Excel</span>
              </button>

              <button
                type="button"
                onClick={() => handleExportSelected("csv")}
                className="h-11 sm:h-8 min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-0 px-2.5 sm:px-3 rounded-lg sm:rounded-sm text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/15 shadow-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.98] touch-manipulation"
                title="Export selected users to CSV (.csv)"
                aria-label="Export selected users to CSV"
              >
                <Download className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-sky-400" />
                <span className="hidden sm:inline">CSV</span>
              </button>

              <button
                type="button"
                onClick={() => handleExportSelected("pdf")}
                className="h-11 sm:h-8 min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-0 px-2.5 sm:px-3 rounded-lg sm:rounded-sm text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/15 shadow-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.98] touch-manipulation"
                title="Export selected users to PDF (.pdf)"
                aria-label="Export selected users to PDF"
              >
                <FileText className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-rose-400" />
                <span className="hidden sm:inline">PDF</span>
              </button>

              <button
                type="button"
                onClick={() => setShowBulkDeleteModal(true)}
                disabled={isBulkDeleting}
                className="h-11 sm:h-8 min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-0 px-2.5 rounded-lg sm:rounded-sm text-[11px] sm:text-xs font-medium bg-rose-600 hover:bg-rose-700 text-white shadow-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.98] touch-manipulation disabled:opacity-50"
                aria-label={`Delete ${selectedUserIds.length} selected users`}
              >
                <AnimatedTrash2 size={14} />
                <span className="hidden xs:inline sm:inline">Delete</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Single User Deletion Confirmation Dialog */}
      {userToDelete && (
        <ConfirmationDialog
          isOpen={!!userToDelete}
          onClose={() => {
            if (loading?.type !== "delete") setUserToDelete(null);
          }}
          onConfirm={() => handleDeleteUser(userToDelete)}
          title="Delete User Account"
          description={
            <div className="space-y-3">
              <p>
                Are you sure you want to delete the account for{" "}
                <strong className="text-[var(--color-ink)] font-semibold">
                  {userToDelete.full_name}
                </strong>{" "}
                ({userToDelete.employee_id || userToDelete.id})?
              </p>
              <div className="p-2.5 rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs text-[var(--color-mute)] space-y-1">
                <p className="font-medium text-[var(--color-warning-deep)]">
                  ⚠ Consequences &amp; Statutory Compliance Notice:
                </p>
                <p>• Account access and authentication credentials will be revoked immediately.</p>
                <p>• Active machinery allocations and supervisor links will be detached.</p>
                <p>• Under the Factories Act (1948), historical machinery running logs (HMR), breakdown records, and payroll data are preserved. If historical records exist, the account will be safely deactivated to preserve referential integrity.</p>
              </div>
            </div>
          }
          confirmLabel={loading?.type === "delete" ? "Deleting..." : "Delete User"}
          cancelLabel="Cancel"
          variant="danger"
          loading={loading?.type === "delete" && loading?.id === userToDelete.id}
        />
      )}

      {/* User Status Toggle Confirmation Dialog */}
      {userToToggleStatus && (
        <ConfirmationDialog
          isOpen={!!userToToggleStatus}
          onClose={() => {
            if (loading?.type !== "toggle") setUserToToggleStatus(null);
          }}
          onConfirm={handleConfirmToggleStatus}
          title={userToToggleStatus.status === "active" ? "Deactivate User Account" : "Activate User Account"}
          description={
            <div className="space-y-3">
              <p>
                Are you sure you want to {userToToggleStatus.status === "active" ? "deactivate" : "activate"} the account for{" "}
                <strong className="text-[var(--color-ink)] font-semibold">
                  {userToToggleStatus.full_name}
                </strong>{" "}
                ({userToToggleStatus.employee_id || userToToggleStatus.id})?
              </p>
              {userToToggleStatus.status === "active" ? (
                <div className="p-2.5 rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs text-[var(--color-mute)] space-y-1">
                  <p className="font-medium text-[var(--color-warning-deep)]">
                    ⚠ Consequences of Deactivation:
                  </p>
                  <p>• Immediate Revocation: User will be prevented from accessing protected functionality and active sessions will be terminated.</p>
                  <p>• Machinery Assignments: Active machinery allocations and supervisor assignments will be safely released.</p>
                  <p>• Pending Requests: Any pending profile change requests will be automatically cancelled.</p>
                  <p>• Data Preservation: Under the Factories Act (1948), all shift logs (HMR), attendance records, and audit trails remain permanently preserved. Zero records are deleted.</p>
                </div>
              ) : (
                <div className="p-2.5 rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs text-[var(--color-mute)] space-y-1">
                  <p className="font-medium text-emerald-600 dark:text-emerald-400">
                    ✓ Consequences of Activation:
                  </p>
                  <p>• Access Restored: User will be immediately permitted to log in and access system functions based on their assigned role.</p>
                  <p>• Operational Readiness: User will be eligible for machinery assignments, shift rosters, and supervisor duties.</p>
                </div>
              )}
            </div>
          }
          confirmLabel={
            loading?.type === "toggle" && loading?.id === userToToggleStatus.id
              ? userToToggleStatus.status === "active"
                ? "Deactivating..."
                : "Activating..."
              : userToToggleStatus.status === "active"
              ? "Deactivate Account"
              : "Activate Account"
          }
          cancelLabel="Cancel"
          variant={userToToggleStatus.status === "active" ? "warning" : "info"}
          loading={loading?.type === "toggle" && loading?.id === userToToggleStatus.id}
        />
      )}

      {showBulkDeleteModal && (
        <ConfirmationDialog
          isOpen={showBulkDeleteModal}
          onClose={() => setShowBulkDeleteModal(false)}
          onConfirm={handleBulkDeleteConfirm}
          title={`Delete ${selectedUserIds.length} User Account${selectedUserIds.length > 1 ? "s" : ""}`}
          description={
            <span>
              Are you sure you want to permanently delete{" "}
              <strong className="text-[var(--color-ink)] font-bold">
                {selectedUserIds.length} selected user{selectedUserIds.length > 1 ? "s" : ""}
              </strong>
              ? This action will permanently remove authentication credentials and directory records, and cannot be undone.
            </span>
          }
          confirmLabel={`Delete ${selectedUserIds.length} User${selectedUserIds.length > 1 ? "s" : ""}`}
          variant="danger"
          loading={isBulkDeleting}
        />
      )}
    </div>
  );
}