import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  type TextInput,
  Platform,
  type ListRenderItem,
  useWindowDimensions,
} from 'react-native';
import {
  Card,
  Badge,
  ScrollAreaFlatList,
  useTheme,
  MobileHeader,
  HeaderActionItem,
  FilterToolbar,
  FilterSidebar,
  FilterCategoryCard,
  FilterOptionGroup,
  type FilterOption,
  KPICard,
  KPIGrid,
  HighlightText,
  Text,
  SearchInput,
  useToast,
  EmptyState,
  ErrorState,
  Skeleton,
  PermissionDeniedView,
} from '../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../components/navigation';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { type UserRecord } from '../../../components/users';
import { DeleteUserConfirmDialog } from '../../../components/users/DeleteUserConfirmDialog';
import {
  UserTouchCard,
  UserActionsPopover,
} from '../../../components/users';
import { Pressable } from '../../../components/ui/touch/Pressable';
import { CreateUserModal } from '../../../components/users/CreateUserModal';
import { UserEditModal } from '../../../components/users/UserEditModal';
import { PasswordResetModal } from '../../../components/users/PasswordResetModal';
import { UserExportModal } from '../../../components/users/UserExportModal';
import { AssignSupervisorModal } from '../../../components/users/AssignSupervisorModal';
import { AssignMachineModal } from '../../../components/users/AssignMachineModal';
import { UserListSkeleton } from '../../../components/users/UserCardSkeleton';
import { supabase } from '../../../lib/supabase';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useLocalSearchParams, useNavigation } from 'expo-router';
import { usePersistentListState } from '../../../lib/hooks/usePersistentListState';
import { useAuth } from '../../../lib/auth/useAuth';
import { notifyUserPasswordReset } from '../../../lib/notifications';
import { resetUserPasswordMobile } from '../../../lib/hooks/useUserDetailData';
import { haptics } from '../../../lib/haptics';
import { useScreenSync } from '../../../lib/offline';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import { DEFAULT_SEARCH_DEBOUNCE_MS, INDIAN_STATES, sanitizeDatabaseError } from '@reachinternational/utils';
import { useHybridSearch } from '../../../lib/hooks/useHybridSearch';
import {
  Users,
  UserCheck,
  UserX,
  UserPlus,
  RefreshCw,
  Check,
  X,
  Trash2,
  CheckSquare,
  Clock,
  FileSpreadsheet,
  RotateCcw,
  SlidersHorizontal,
  Wrench,
  KeyRound,
} from '../../../components/ui/icon';
import {
  usePendingApprovalRequests,
} from '../../../lib/hooks/useUsersData';
import { UsersBulkBar } from '../../../components/users/UsersBulkBar';
import {
  useUsersDirectory,
  useInvalidateUsersDirectory,
  canAccessUsersDirectory,
  fetchUsersForExport,
  type UserDirectoryFilters,
  type UserDirectoryRow,
  USERS_DIRECTORY_PAGE_SIZE,
} from '../../../lib/hooks/useUsersDirectory';

const ROLE_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Roles' },
  { id: 'super_admin', label: 'Super Admin', dotColor: '#ef4444' },
  { id: 'admin', label: 'Admin', dotColor: '#f59e0b' },
  { id: 'manager', label: 'Manager', dotColor: '#6366f1' },
  { id: 'supervisor', label: 'Supervisor', dotColor: '#0d9488' },
  { id: 'hr', label: 'HR', dotColor: '#059669' },
  { id: 'operator', label: 'Operator', dotColor: '#d97706' },
];

const STATUS_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Status' },
  { id: 'active', label: 'Active', dotColor: '#10b981' },
  { id: 'pending', label: 'Pending', dotColor: '#f59e0b' },
  { id: 'inactive', label: 'Inactive', dotColor: '#94a3b8' },
];

const KYC_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All KYC' },
  { id: 'verified', label: 'Verified', dotColor: '#10b981' },
  { id: 'unverified', label: 'Unverified', dotColor: '#f59e0b' },
];

const JOINED_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Time' },
  { id: 'today', label: 'Joined Today' },
  { id: 'last_7_days', label: 'Last 7 Days' },
  { id: 'last_30_days', label: 'Last 30 Days' },
  { id: 'last_90_days', label: 'Last 90 Days' },
];

const SORT_FILTER_OPTIONS: FilterOption[] = [
  { id: 'newest', label: 'Newest First' },
  { id: 'oldest', label: 'Oldest First' },
  { id: 'name_asc', label: 'Name (A → Z)' },
  { id: 'name_desc', label: 'Name (Z → A)' },
  { id: 'role', label: 'Role (A → Z)' },
];

const STATE_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All States' },
  ...INDIAN_STATES.map((s) => ({
    id: s.name,
    label: s.name,
  })),
];

export interface AnchorCoords {
  x: number;
  y: number;
  width: number;
  height: number;
}

const DEFAULT_USERS_FILTERS = {
  roleFilter: 'all',
  statusFilter: 'all',
  stateFilter: 'all',
  supervisorFilter: 'all',
  kycFilter: 'all',
  dateRangeFilter: 'all',
  sortBy: 'newest',
};

function extractUserSearchFields(u: UserRecord) {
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

/** Stable separator: a module-level component so the list never remounts rows' siblings. */
const ListItemSeparator = () => <View style={styles.listItemSeparator} />;

export default function UsersScreen() {
  const queryClient = useQueryClient();
  const { theme, isDark } = useTheme();
  const { toast } = useToast();
  const { role: currentUserRole, user: authUser } = useAuth();
  const router = useRouter();
  const chrome = useCollapsibleScrollChrome();
  const localParams = useLocalSearchParams<{ search?: string; id?: string; tab?: string }>();

  const normalizedRole = (currentUserRole || '').toLowerCase();
  const canAccessUsers = canAccessUsersDirectory(currentUserRole);


  // Filter & Search states backed by persistent AsyncStorage (auto-resets pagination)
  const {
    search: debouncedSearch,
    inputValue: search,
    setSearch,
    filters,
    setFilter,
    resetFilters: resetListFilters,
  isHydrated: isFiltersHydrated,
    isDebouncing: isSearching,
  } = usePersistentListState<{
    roleFilter: string;
    statusFilter: string;
    stateFilter: string;
    supervisorFilter: string;
    kycFilter: string;
    dateRangeFilter: string;
    sortBy: string;
  }>({
    storageKey: 'reach_filters_users',
    defaultSearch: typeof localParams.search === 'string' ? localParams.search.trim() : '',
    defaultFilters: DEFAULT_USERS_FILTERS,
    debounceMs: DEFAULT_SEARCH_DEBOUNCE_MS,
  });

  const roleFilter = filters.roleFilter;
  const statusFilter = filters.statusFilter;
  const stateFilter = filters.stateFilter;
  const supervisorFilter = filters.supervisorFilter || 'all';
  const kycFilter = filters.kycFilter;
  const dateRangeFilter = filters.dateRangeFilter;
  const sortBy = filters.sortBy;

  const setRoleFilter = useCallback((val: string | ((prev: string) => string)) => setFilter('roleFilter', val), [setFilter]);
  const setStatusFilter = useCallback((val: string | ((prev: string) => string)) => setFilter('statusFilter', val), [setFilter]);
  const setStateFilter = useCallback((val: string | ((prev: string) => string)) => setFilter('stateFilter', val), [setFilter]);
  const setSupervisorFilter = useCallback((val: string | ((prev: string) => string)) => setFilter('supervisorFilter', val), [setFilter]);
  const setKycFilter = useCallback((val: string | ((prev: string) => string)) => setFilter('kycFilter', val), [setFilter]);
  const setDateRangeFilter = useCallback((val: string | ((prev: string) => string)) => setFilter('dateRangeFilter', val), [setFilter]);
  const setSortBy = useCallback((val: string | ((prev: string) => string)) => setFilter('sortBy', val), [setFilter]);

  // Synchronize route search param if supplied (e.g. from HR link)
  useEffect(() => {
    if (localParams.search && typeof localParams.search === 'string') {
      const paramSearch = localParams.search.trim();
      setSearch(paramSearch, true);
    }
  }, [localParams.search, setSearch]);

  const [filterPanelOpen, setFilterPanelOpen] = useState(false);

  const handleSearchSubmit = () => {
    setSearch(search, true);
  };

  // ONE round trip per paint: filtered page + filtered total + KPIs + supervisor options.
  // Everything below is derived from that single RPC payload, so KPI numbers and the list
  // can never disagree and a supervisor never triggers a second scoping query.
  const directoryFilters: UserDirectoryFilters = useMemo(
    () => ({
      search: debouncedSearch,
      role: roleFilter,
      status: statusFilter,
      state: stateFilter,
      supervisorId: supervisorFilter === 'all' ? null : supervisorFilter,
      kyc: kycFilter,
      dateRange: dateRangeFilter,
      sort: sortBy,
    }),
    [debouncedSearch, roleFilter, statusFilter, stateFilter, supervisorFilter, kycFilter, dateRangeFilter, sortBy]
  );

  const {
    rows: flatUsers,
    total: serverTotalCount,
    summary: directorySummary,
    supervisors: directorySupervisors,
    isLoading: isUsersLoading,
    isPlaceholderData,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch: refetchInfiniteUsers,
    isRefetching,
    error: infiniteError,
    resolvedSearchQuery,
  } = useUsersDirectory({
    filters: directoryFilters,
    role: currentUserRole,
  enabled: Boolean(canAccessUsers) && isFiltersHydrated,
  });

  const invalidateUsersDirectory = useInvalidateUsersDirectory();

  const supervisorFilterOptions: FilterOption[] = useMemo(() => {
    const list = directorySupervisors.map((s) => ({ id: s.id, label: s.full_name }));
    return [{ id: 'all', label: 'All Supervisors' }, ...list];
  }, [directorySupervisors]);

  // Pending approvals come from the approval_counts RPC only (no table-count fallback).
  const { data: pendingRequestsData, refetch: refetchPendingRequests } = usePendingApprovalRequests({
  enabled: Boolean(canAccessUsers) && isFiltersHydrated,
  });

  const isKPIPending = isUsersLoading && !directorySummary;

  const syncRefetch = useCallback(async () => {
    await Promise.all([refetchInfiniteUsers(), refetchPendingRequests()]);
  }, [refetchInfiniteUsers, refetchPendingRequests]);

  // Re-sync queries on network reconnect and foreground activation.
  useScreenSync({ screen: 'users', onRefresh: syncRefetch });

  // Flat data extraction with local mutation overrides for 0ms optimistic UI updates
  const [localUserPatches, setLocalUserPatches] = useState<Record<string, Partial<UserRecord>>>({});
  const [deletedUserIds, setDeletedUserIds] = useState<Set<string>>(new Set());
  const [totalCountDelta, setTotalCountDelta] = useState<number>(0);

  // Clear local patch deltas when filter/search criteria change
  useEffect(() => {
    setLocalUserPatches({});
    setDeletedUserIds(new Set());
    setTotalCountDelta(0);
  }, [debouncedSearch, roleFilter, statusFilter, stateFilter, supervisorFilter, kycFilter, dateRangeFilter, sortBy]);

  // Compose visible users array
  const users = useMemo(() => {
    return flatUsers
      .filter((u) => !deletedUserIds.has(u.id))
      .map((u) => (localUserPatches[u.id] ? { ...u, ...localUserPatches[u.id] } : u));
  }, [flatUsers, deletedUserIds, localUserPatches]);

  const userFilterScopeKey = `${roleFilter}:${statusFilter}:${stateFilter}:${supervisorFilter}:${kycFilter}:${dateRangeFilter}:${sortBy}`;

  const hybridSearch = useHybridSearch<UserRecord>({
    searchQuery: search,
    committedQuery: debouncedSearch,
    baseItems: users,
    filterKey: userFilterScopeKey,
    serverItems: debouncedSearch.trim() ? users : null,
    serverQuery: resolvedSearchQuery,
    isPlaceholderData,
    isFetching: isSearching || isUsersLoading || isRefetching,
    extractSearchFields: extractUserSearchFields,
    getId: (u) => u.id,
  });

  const displayedUsers = hybridSearch.displayItems;
  // "Showing X of Y" = filtered total for the current filter state.
  const totalUsersCount = Math.max(0, serverTotalCount + totalCountDelta);
  const displayedUsersTotal = hybridSearch.isSearchActive
    ? hybridSearch.isShowingServerResults
      ? totalUsersCount
      : displayedUsers.length
    : totalUsersCount;
  // Directory KPI = unfiltered staff total from the summary RPC (never the filtered count).
  const staffTotalCount = directorySummary?.total ?? 0;
  const activeCount = directorySummary?.active ?? 0;
  const operatorCount = directorySummary?.operators ?? 0;
  const pendingCount = pendingRequestsData?.total ?? 0;

  const showLoading =
    (isUsersLoading && displayedUsers.length === 0) || hybridSearch.isAwaitingServerFirstHit;
  const initialError = infiniteError && flatUsers.length === 0 ? infiniteError : null;

  // Modals & Action States

  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [userToEdit, setUserToEdit] = useState<UserRecord | null>(null);

  const [passwordResetModalVisible, setPasswordResetModalVisible] = useState(false);
  const [resetPasswordUserName, setResetPasswordUserName] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [confirmResetUser, setConfirmResetUser] = useState<UserRecord | null>(null);
  const [moreActionsUser, setMoreActionsUser] = useState<UserRecord | null>(null);
  const [statusConfirmUser, setStatusConfirmUser] = useState<UserRecord | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const statusSubmittingRef = useRef(false);

  const [exportModalVisible, setExportModalVisible] = useState(false);
  const [assignSupervisorUser, setAssignSupervisorUser] = useState<UserRecord | null>(null);
  const [assignSupervisorModalVisible, setAssignSupervisorModalVisible] = useState(false);
  const [assignMachineUser, setAssignMachineUser] = useState<UserRecord | null>(null);
  const [assignMachineModalVisible, setAssignMachineModalVisible] = useState(false);

  // Multi-Selection State
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isDeletingBulk, setIsDeletingBulk] = useState(false);

  // User Deletion States (Single & Bulk)
  const [userToDelete, setUserToDelete] = useState<UserRecord | null>(null);
  const [isDeletingUser, setIsDeletingUser] = useState(false);
  const [deleteUserError, setDeleteUserError] = useState<string | null>(null);
  const deleteSubmittingRef = useRef(false);
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  const onEndReachedCalledDuringMomentum = useRef(true);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (roleFilter !== 'all') count++;
    if (statusFilter !== 'all') count++;
    if (stateFilter !== 'all') count++;
    if (supervisorFilter !== 'all') count++;
    if (kycFilter !== 'all') count++;
    if (dateRangeFilter !== 'all') count++;
    if (sortBy !== 'newest') count++;
    return count;
  }, [roleFilter, statusFilter, stateFilter, supervisorFilter, kycFilter, dateRangeFilter, sortBy]);

  const handleResetAllFilters = useCallback(() => {
    resetListFilters();
  }, [resetListFilters]);

  // Compatibility helper: single user state updater for instant local mutations
  const updateSingleUserInState = useCallback(
    (userId: string, patch: Partial<UserRecord> | ((prev: UserRecord) => UserRecord)) => {
      setLocalUserPatches((prev) => {
        const current = prev[userId] || {};
        const updated = typeof patch === 'function' ? (patch as any)(current) : { ...current, ...patch };
        return { ...prev, [userId]: updated };
      });
    },
    []
  );

  const setTotalUsersCount = useCallback((updater: number | ((prev: number) => number)) => {
    setTotalCountDelta((prevDelta) => {
      if (typeof updater === 'function') {
        const currentTotal = Math.max(0, (serverTotalCount || directorySummary?.total || 0) + prevDelta);
        const nextTotal = updater(currentTotal);
        return nextTotal - (serverTotalCount || directorySummary?.total || 0);
      }
      return updater - (serverTotalCount || directorySummary?.total || 0);
    });
  }, [serverTotalCount, directorySummary?.total]);

  const onRefresh = useCallback(async () => {
    haptics.threshold();
    setLocalUserPatches({});
    setDeletedUserIds(new Set());
    setTotalCountDelta(0);
    await syncRefetch();
  }, [syncRefetch]);

  const handleMomentumScrollBegin = useCallback(() => {
    onEndReachedCalledDuringMomentum.current = false;
  }, []);

  const handleLoadMore = useCallback(() => {
    if (
      onEndReachedCalledDuringMomentum.current ||
      !hasNextPage ||
      isFetchingNextPage ||
      showLoading ||
      users.length === 0
    ) {
      return;
    }
    onEndReachedCalledDuringMomentum.current = true;
    fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, showLoading, users.length, fetchNextPage]);

  // Export: reuses the directory RPC, so scope, filters, search and sort are identical to
  // the list. Aadhaar / licence / salary never leave the server for this path.
  const handleFetchAllMatchingUsers = useCallback(
    async (): Promise<any[]> => fetchUsersForExport(directoryFilters),
    [directoryFilters]
  );

  // Password Reset Trigger
  const [isResettingPassword, setIsResettingPassword] = useState(false);

  const handleTriggerResetPassword = (userToReset: UserRecord) => {
    setConfirmResetUser(userToReset);
  };

  const handleConfirmResetPassword = async (userToReset: UserRecord) => {
    if (isResettingPassword) return;
    setIsResettingPassword(true);
    try {
      const res = await resetUserPasswordMobile(userToReset.id, userToReset.full_name);
      if (!res.success || !res.temporaryPassword) {
        haptics.reject();
        toast('error', 'Reset Failed', res.error || 'Failed to reset password');
        return;
      }
      haptics.confirm();
      setResetPasswordUserName(res.userName || userToReset.full_name);
      setTemporaryPassword(res.temporaryPassword);
      setPasswordResetModalVisible(true);
      notifyUserPasswordReset(userToReset.full_name);
    } catch (err: any) {
      haptics.reject();
      const sanitizedReset = sanitizeDatabaseError(err, 'Failed to reset password.');
      toast('error', 'Reset Failed', sanitizedReset.message);
    } finally {
      setIsResettingPassword(false);
    }
  };

  // 3-Dot More Actions Contextual Menu
  const closeMoreActions = useCallback(() => {
    setMoreActionsUser(null);
  }, []);

  const handleOpenMoreActions = useCallback((userToOpen: UserRecord) => {
    setMoreActionsUser(userToOpen);
  }, []);

  const navigation = useNavigation();
  useEffect(() => {
    const unsubscribe = navigation?.addListener?.('blur', () => {
      closeMoreActions();
    });
    return () => {
      unsubscribe?.();
    };
  }, [navigation, closeMoreActions]);


  const handleTriggerEdit = (userToEditRecord: UserRecord) => {
    setUserToEdit(userToEditRecord);
    setEditModalVisible(true);
  };

  // Detail is a route (app/(app)/users/[id].tsx) - the single detail view, as on web.
  const openUserDetail = useCallback(
    (u: UserRecord) => {
      if (!u?.id) return;
      router.push({ pathname: '/(app)/users/[id]', params: { id: u.id } });
    },
    [router]
  );

  const handleTriggerAssignSupervisor = useCallback((targetUser: UserRecord) => {
    setAssignSupervisorUser(targetUser);
    setAssignSupervisorModalVisible(true);
  }, []);

  const assignMachineOpeningRef = useRef(false);
  const handleTriggerAssignMachine = useCallback((targetUser: UserRecord) => {
    if (!targetUser || assignMachineOpeningRef.current) return;
    assignMachineOpeningRef.current = true;
    setAssignMachineUser(targetUser);
    setAssignMachineModalVisible(true);
    setTimeout(() => {
      assignMachineOpeningRef.current = false;
    }, 400);
  }, []);

  // Activate / Deactivate Single User
  const handleToggleUserStatus = useCallback((targetUser: UserRecord) => {
    if (authUser?.id === targetUser.id) {
      toast('error', 'Action Restricted', 'You cannot change your own account status.');
      return;
    }
    if (normalizedRole === 'admin' && targetUser.role === 'super_admin') {
      toast('error', 'Permission Denied', 'Only Super Admins can modify Super Admin accounts.');
      return;
    }
    setStatusConfirmUser(targetUser);
  }, [authUser?.id, normalizedRole, toast]);

  const handleConfirmToggleStatus = useCallback(async () => {
    if (!statusConfirmUser || statusSubmittingRef.current || isUpdatingStatus) return;

    statusSubmittingRef.current = true;
    setIsUpdatingStatus(true);
    haptics.select();

    const targetUser = statusConfirmUser;
    const targetUserId = targetUser.id;
    const previousStatus = targetUser.status;
    const optimisticStatus = previousStatus === 'active' ? 'inactive' : 'active';
    const previousAssignedMachines = targetUser.assigned_machines || [];

    // Dismiss dialog immediately for tactile feedback
    setStatusConfirmUser(null);

    // Optimistically update affected user in state immediately
    updateSingleUserInState(targetUserId, {
      status: optimisticStatus,
      assigned_machines: optimisticStatus === 'inactive' ? [] : previousAssignedMachines,
    });

    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('toggle_user_status_atomic', {
        p_target_user_id: targetUserId,
      });

      if (rpcErr) {
        haptics.reject();
        // Rollback to previous state on failure
        updateSingleUserInState(targetUserId, {
          status: previousStatus, assigned_machines: previousAssignedMachines,
        });
        const sanitizedStatus = sanitizeDatabaseError(rpcErr, 'Failed to update user status.');
        toast('error', 'Status Update Failed', sanitizedStatus.message);
        return;
      }

      if (rpcRes && rpcRes.success === false) {
        haptics.reject();
        // Rollback to previous state on failure
        updateSingleUserInState(targetUserId, {
          status: previousStatus, assigned_machines: previousAssignedMachines,
        });
        toast('error', 'Status Update Failed', sanitizeDatabaseError(rpcRes.error, 'Failed to update user status.').message);
        return;
      }

      const updatedStatus = rpcRes?.status || optimisticStatus;
      // Persist confirmed status in local state: prev.map((u) => (u.id === statusConfirmUser.id ? { ...u, status: updatedStatus } : u))
      updateSingleUserInState(targetUserId, { status: updatedStatus });

      haptics.confirm();
      toast(
        'success',
        updatedStatus === 'active' ? 'Account Activated' : 'Account Deactivated',
        rpcRes?.message || `User account for ${targetUser.full_name} is now ${updatedStatus}.`
      );

      void invalidateUsersDirectory();
    } catch (err: any) {
      updateSingleUserInState(targetUserId, {
        status: previousStatus, assigned_machines: previousAssignedMachines,
      });
      haptics.reject();
      toast('error', 'Status Update Failed', sanitizeDatabaseError(err, 'An unexpected error occurred.').message);
    } finally {
      setIsUpdatingStatus(false);
      statusSubmittingRef.current = false;
    }
  }, [statusConfirmUser, isUpdatingStatus, updateSingleUserInState, toast, invalidateUsersDirectory]);

  // Delete Single User Trigger
  const handleDeleteSingleUser = useCallback((targetUser: UserRecord) => {
    if (authUser?.id === targetUser.id) {
      toast('error', 'Cannot Delete Self', 'You cannot delete your own account.');
      return;
    }
    setDeleteUserError(null);
    setUserToDelete(targetUser);
  }, [authUser?.id, toast]);

  // Execute Single User Deletion / Safe Deactivation
  const handleExecuteDeleteSingleUser = useCallback(async () => {
    if (!userToDelete) return;
    if (deleteSubmittingRef.current || isDeletingUser) return;
    deleteSubmittingRef.current = true;
    setIsDeletingUser(true);
    setDeleteUserError(null);

    const deletedId = userToDelete.id;
    const deletedName = userToDelete.full_name;

    try {
      const { data, error } = await supabase.rpc('delete_or_deactivate_user_atomic', {
        p_target_user_id: deletedId,
      });

      if (error) throw error;

      const isDeactivated = data?.action === 'deactivated';
      const msg = data?.message || (isDeactivated
        ? `Account for ${deletedName} has been safely deactivated to preserve operational history.`
        : `Successfully deleted account for ${deletedName}.`);

      toast('success', isDeactivated ? 'Account Deactivated' : 'User Deleted', msg);
      setUserToDelete(null);

      // Remove only the deleted user from local state: prev.filter((u) => u.id !== deletedId)
      setDeletedUserIds((prev) => new Set(prev).add(deletedId));
      setTotalUsersCount((prev) => Math.max(0, prev - 1));
      setSelectedIds((prev) => prev.filter((id) => id !== deletedId));


      void invalidateUsersDirectory();
    } catch (err: any) {
      const sanitizedDel = sanitizeDatabaseError(err, 'Failed to delete user account.');
      setDeleteUserError(sanitizedDel.message ?? null);
      toast('error', 'Delete Failed', sanitizedDel.message);
    } finally {
      setIsDeletingUser(false);
      deleteSubmittingRef.current = false;
    }
  }, [userToDelete, isDeletingUser, toast, queryClient, setTotalUsersCount]);

  // Multi-Selection Logic
  const toggleSelectUser = (userId: string) => {
    setSelectedIds((prev) => {
      const next = prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId];
      if (next.length === 0) {
        setIsSelectMode(false);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.length === users.length) {
      setSelectedIds([]);
      setIsSelectMode(false);
    } else {
      setSelectedIds(users.map((u) => u.id));
    }
  };

  const handleBulkDelete = () => {
    if (selectedIds.length === 0) return;
    setBulkDeleteError(null);
    setShowBulkDeleteModal(true);
  };

  const handleExecuteBulkDelete = async () => {
    if (selectedIds.length === 0 || isDeletingBulk) return;
    setIsDeletingBulk(true);
    setBulkDeleteError(null);
    const toDelete = [...selectedIds];

    try {
      const { data, error } = await supabase.rpc('bulk_delete_or_deactivate_users_atomic', {
        p_user_ids: toDelete,
      });

      if (error) throw error;

      // Remove only processed users from state: prev.filter((u) => !toDelete.includes(u.id))
      setDeletedUserIds((prev) => {
        const next = new Set(prev);
        toDelete.forEach((id) => next.add(id));
        return next;
      });
      setTotalUsersCount((prev) => Math.max(0, prev - toDelete.length));

      setSelectedIds([]);
      setIsSelectMode(false);
      setShowBulkDeleteModal(false);


      const msg = data?.message || `Successfully processed ${toDelete.length} user account${toDelete.length > 1 ? 's' : ''}.`;
      toast('success', 'Users Processed', msg);
      void invalidateUsersDirectory();
    } catch (err: any) {
      const sanitizedBulk = sanitizeDatabaseError(err, 'Failed to delete selected users.');
      setBulkDeleteError(sanitizedBulk.message || null);
      toast('error', 'Delete Failed', sanitizedBulk.message);
    } finally {
      setIsDeletingBulk(false);
    }
  };

  const headerActions = useMemo<HeaderActionItem[]>(() => {
    const list: HeaderActionItem[] = [];

    list.push({
      id: 'add-user',
      label: 'Add / Invite Staff',
      icon: <UserPlus size={16} color={theme.colors.ink} />,
      onPress: () => setCreateModalVisible(true),
    });

    list.push({
      id: 'export-users',
      label: 'Export Users Directory',
      icon: <FileSpreadsheet size={16} color="#10b981" />,
      onPress: () => setExportModalVisible(true),
    });

    list.push({
      id: 'select-mode',
      label: isSelectMode ? 'Exit Selection Mode' : 'Batch Select Staff',
      icon: <CheckSquare size={16} color={theme.colors.ink} />,
      onPress: () => {
        if (isSelectMode) {
          setIsSelectMode(false);
          setSelectedIds([]);
        } else {
          setIsSelectMode(true);
        }
      },
    });

    list.push({
      id: 'reset-filters',
      label: 'Reset Active Filters',
      icon: <RotateCcw size={16} color={theme.colors.ink} />,
      onPress: () => handleResetAllFilters(),
    });

    list.push({
      id: 'refresh-users',
      label: 'Refresh Users Directory',
      icon: <RefreshCw size={16} color={theme.colors.ink} />,
      onPress: onRefresh,
    });

    return list;
  }, [isSelectMode, theme.colors.ink, handleResetAllFilters, onRefresh]);

  const handleUserCardPress = useCallback((u: UserRecord) => {
    if (isSelectMode) {
      toggleSelectUser(u.id);
    } else {
      openUserDetail(u);
    }
  }, [isSelectMode, openUserDetail]);

  const handleUserCardLongPress = useCallback((u: UserRecord) => {
    if (!isSelectMode) {
      setIsSelectMode(true);
      setSelectedIds([u.id]);
    }
  }, [isSelectMode]);

  const canEditUsers = ['super_admin', 'admin', 'manager', 'hr'].includes(normalizedRole);
  const canDeleteUsers = ['super_admin', 'admin'].includes(normalizedRole);
  const canActivateUsers = ['super_admin', 'admin', 'hr'].includes(normalizedRole);
  const canAssignSupervisorUsers = ['super_admin', 'admin', 'manager', 'hr'].includes(normalizedRole);
  const canAssignMachineUsers = ['super_admin', 'admin', 'manager', 'supervisor'].includes(normalizedRole);
  const canResetPwdUsers = ['super_admin', 'admin', 'manager', 'hr'].includes(normalizedRole);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const canEditRoles = ['super_admin', 'admin'].includes(normalizedRole);

  const renderUserCardItem: ListRenderItem<UserRecord> = useCallback(
    ({ item }) => (
      <UserTouchCard
        user={item}
        isSelected={selectedIdSet.has(item.id)}
        isSelectMode={isSelectMode}
        theme={theme}
        onPress={handleUserCardPress}
        onLongPress={handleUserCardLongPress}
        searchTerm={search}
        onViewDetails={openUserDetail}
        onOpenMoreActions={handleOpenMoreActions}
        canEdit={canEditUsers}
        canDelete={canDeleteUsers && authUser?.id !== item.id}
        canAssignSupervisor={canAssignSupervisorUsers}
        canAssignMachine={canAssignMachineUsers}
        canResetPwd={canResetPwdUsers}
      />
    ),
    [
      selectedIdSet,
      isSelectMode,
      theme,
      handleUserCardPress,
      handleUserCardLongPress,
      search,
      openUserDetail,
      handleOpenMoreActions,
      canEditUsers,
      canDeleteUsers,
      canAssignSupervisorUsers,
      canAssignMachineUsers,
      canResetPwdUsers,
      authUser?.id,
    ]
  );

  const keyExtractor = useCallback((item: UserRecord) => item.id, []);

  const flatListExtraData = useMemo(
    () => `${isDark}:${isSelectMode}:${selectedIds.length}:${search}`,
    [isDark, isSelectMode, selectedIds.length, search]
  );

  const renderListEmpty = useCallback(() => {
    if (showLoading) {
      return <UserListSkeleton count={4} />;
    }

    if (initialError) {
      return (
        <ErrorState
          error={initialError}
          onRetry={onRefresh}
          actionLabel="Retry Loading Staff"
        />
      );
    }

    return (
      search.trim() !== '' ? (
        <EmptyState
          variant="no-results"
          title="No Users Found"
          description={`No user accounts matched "${search.trim()}".`}
          action={{
            label: 'Clear Search',
            onPress: () => setSearch(''),
          }}
        />
      ) : activeFilterCount > 0 ? (
        <EmptyState
          variant="filtered"
          title="No Matching Users"
          description="No user records match the selected directory filters."
          action={{
            label: 'Reset All Filters',
            onPress: handleResetAllFilters,
          }}
        />
      ) : (
        <EmptyState
          title="No User Accounts"
          description="No users are currently registered in this directory scope."
        />
      )
    );
  }, [showLoading, initialError, onRefresh, search, activeFilterCount, handleResetAllFilters, setSearch]);

  const renderListFooter = useCallback(() => {
    if (isFetchingNextPage) {
      return (
        <View style={styles.paginationFooterContainer}>
          <ActivityIndicator size="small" color={theme.colors.link} />
          <Text variant="caption" weight="medium" style={[styles.paginationFooterText, { color: theme.colors.mute }]}>
            Loading more staff...
          </Text>
        </View>
      );
    }

    if (infiniteError) {
      return (
        <View style={[styles.paginationErrorCard, { backgroundColor: theme.colors.canvasElevated, borderColor: theme.colors.hairline }]}>
          <View style={styles.paginationErrorRow}>
            <Text variant="caption" weight="medium" style={[styles.paginationErrorText, { color: theme.colors.error }]}>
              Unable to load more staff records.
            </Text>
            <Pressable
              variant="buttonPrimary"
              hitSlopToMin48
              onPress={() => fetchNextPage()}
              style={[styles.retryLoadMoreBtn, { backgroundColor: theme.colors.ink }]}
            >
              <RotateCcw size={12} color={theme.colors.canvas} />
              <Text variant="caption" weight="semibold" style={[styles.retryLoadMoreBtnText, { color: theme.colors.canvas }]}>
                Retry
              </Text>
            </Pressable>
          </View>
        </View>
      );
    }

    return (
      <View style={{ paddingBottom: isSelectMode ? 90 : 20 }}>
        {!hasNextPage && users.length > 0 && !showLoading && (
          <View style={styles.endOfListFooter}>
            <View style={[styles.endOfListLine, { backgroundColor: theme.colors.hairline }]} />
            <View style={styles.endOfListContent}>
              <Check size={12} color={theme.colors.mute} />
              <Text variant="caption" weight="medium" style={[styles.endOfListText, { color: theme.colors.mute }]}>
                All {totalUsersCount} staff members loaded
              </Text>
            </View>
            <View style={[styles.endOfListLine, { backgroundColor: theme.colors.hairline }]} />
          </View>
        )}
      </View>
    );
  }, [isFetchingNextPage, infiniteError, isSelectMode, hasNextPage, users.length, showLoading, theme, fetchNextPage, totalUsersCount]);

  // Permission gate lives BELOW every hook (Rules of Hooks) and above the first paint.
  // The queries themselves are already disabled via `enabled: canAccessUsers`, so an
  // unauthorised role never issues a request - it only renders the denied state.
  if (currentUserRole && !canAccessUsers) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="User Management" showBack={true} backRoute="/dashboard" />
        <PermissionDeniedView
          featureName="User Management"
          currentRole={currentUserRole}
          requiredRoles={['super_admin', 'admin', 'manager', 'hr', 'supervisor']}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="User Management"
          showBack={true}
          backRoute="/dashboard"
          actions={headerActions}
        />
      </CollapsibleTopChrome>

      <ScrollAreaFlatList<UserDirectoryRow>
        {...chrome.scrollProps}
        data={showLoading || initialError ? [] : displayedUsers}
        extraData={flatListExtraData}
        keyExtractor={keyExtractor}
        renderItem={renderUserCardItem}
        ListHeaderComponent={
          <View style={styles.listHeaderWrapper}>
            {/* 4-Card KPI Metric Grid (Static First Rendering & Independent Skeletons) */}
            <KPIGrid columns={4}>
              <KPICard
                label="Total Staff"
                value={staffTotalCount}
                isLoading={isKPIPending}
                icon={Users}
                variant="default"
              />

              <KPICard
                label="Active Staff"
                value={activeCount}
                isLoading={isKPIPending}
                icon={UserCheck}
                variant="success"
              />

              <KPICard
                label="Operators"
                value={operatorCount}
                isLoading={isKPIPending}
                icon={Wrench}
                variant="warning"
              />

              <KPICard
                label="Pending Approvals"
                value={pendingCount}
                isLoading={isKPIPending}
                icon={Clock}
                variant={pendingCount > 0 ? 'purple' : 'default'}
                onPress={() => {
                  haptics.select();
                  setStatusFilter((prev) => (prev === 'pending' ? 'all' : 'pending'));
                }}
              />
            </KPIGrid>

            {/* Centralized Approvals Ambient Banner (Admin Only) */}
            {['super_admin', 'admin'].includes(normalizedRole) && (pendingRequestsData?.total || 0) > 0 && (
              <Pressable
                onPress={() => {
                  haptics.select();
                  router.push('/(app)/approvals');
                }}
                accessibilityRole="button"
                accessibilityLabel="Open Centralized Approvals"
                style={{
                  padding: 14,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: theme.colors.hairline,
                  backgroundColor: theme.colors.canvasElevated,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  minHeight: 48,
                }}
              >
                <View style={{ flex: 1, marginRight: 10 }}>
                  <Text variant="small" weight="bold" style={{ color: theme.colors.ink }}>
                    Pending Approvals in Central Queue
                  </Text>
                  <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 2 }}>
                    {pendingRequestsData?.total} approval request{(pendingRequestsData?.total || 0) === 1 ? '' : 's'} awaiting review in Centralized Approvals · Tap to review →
                  </Text>
                </View>
                <Badge variant="warning" label="Review" />
              </Pressable>
        )}

            {/* Canonical filter toolbar: search + sidebar trigger */}
            <FilterToolbar
              searchQuery={search}
              onSearchChange={setSearch}
              placeholder="Search name, email, phone, or employee ID..."
              activeFilterCount={activeFilterCount}
              onResetFilters={handleResetAllFilters}
              onSubmitSearch={handleSearchSubmit}
              isLoading={hybridSearch.isSyncing}
              showFilterToggle
              isFilterOpen={filterPanelOpen}
              onToggleFilter={() => setFilterPanelOpen((prev) => !prev)}
            />

            {/* Canonical filter sidebar: one category-per-row right drawer */}
            <FilterSidebar
              visible={filterPanelOpen}
              onClose={() => setFilterPanelOpen(false)}
              title="Filters & Sorting"
              activeFilterCount={activeFilterCount}
              onResetAll={handleResetAllFilters}
              onApply={() => setFilterPanelOpen(false)}
              applyText={`Show ${totalUsersCount} ${totalUsersCount === 1 ? 'User' : 'Users'}`}
              testID="users-filter-sidebar"
            >
              <FilterCategoryCard
                title="Role"
                isFiltered={roleFilter !== 'all'}
                testID="category-role"
              >
                <FilterOptionGroup
                  label="Role"
                  mode="chips"
                  value={roleFilter}
                  options={ROLE_FILTER_OPTIONS}
                  onChange={setRoleFilter}
                />
              </FilterCategoryCard>

              <FilterCategoryCard
                title="Account Status"
                isFiltered={statusFilter !== 'all'}
                testID="category-account-status"
              >
                <FilterOptionGroup
                  label="Status"
                  mode="chips"
                  value={statusFilter}
                  options={STATUS_FILTER_OPTIONS}
                  onChange={setStatusFilter}
                />
              </FilterCategoryCard>

              <FilterCategoryCard
                title="State"
                isFiltered={stateFilter !== 'all'}
                testID="category-state"
              >
                <FilterOptionGroup
                  label="State"
                  mode="accordion"
                  searchable
                  searchPlaceholder="Search state..."
                  value={stateFilter}
                  options={STATE_FILTER_OPTIONS}
                  onChange={setStateFilter}
                />
              </FilterCategoryCard>

              <FilterCategoryCard
                title="Site Supervisor"
                isFiltered={supervisorFilter !== 'all'}
                testID="category-site-supervisor"
              >
                <FilterOptionGroup
                  label="Supervisor"
                  mode="accordion"
                  searchable
                  searchPlaceholder="Search supervisor..."
                  value={supervisorFilter}
                  options={supervisorFilterOptions}
                  onChange={setSupervisorFilter}
                />
              </FilterCategoryCard>

              <FilterCategoryCard
                title="KYC Status"
                isFiltered={kycFilter !== 'all'}
                testID="category-kyc-status"
              >
                <FilterOptionGroup
                  label="KYC Status"
                  mode="chips"
                  value={kycFilter}
                  options={KYC_FILTER_OPTIONS}
                  onChange={setKycFilter}
                />
              </FilterCategoryCard>

              <FilterCategoryCard
                title="Joined Date"
                isFiltered={dateRangeFilter !== 'all'}
                testID="category-joined-date"
              >
                <FilterOptionGroup
                  label="Joined Date"
                  mode="chips"
                  value={dateRangeFilter}
                  options={JOINED_FILTER_OPTIONS}
                  onChange={setDateRangeFilter}
                />
              </FilterCategoryCard>

              <FilterCategoryCard
                title="Sort By"
                isFiltered={sortBy !== 'newest'}
                last
                testID="category-sort-by"
              >
                <FilterOptionGroup
                  label="Sort Order"
                  mode="list"
                  value={sortBy}
                  options={SORT_FILTER_OPTIONS}
                  onChange={setSortBy}
                />
              </FilterCategoryCard>
            </FilterSidebar>

            {/* Results count indicator */}
            <View style={styles.resultsCountRow}>
              {showLoading ? (
                <Skeleton width={160} height={14} borderRadius={radiusNumeric.sm} style={{ marginVertical: 0 }} />
              ) : (
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  Showing{' '}
                  <Text variant="caption" weight="bold" style={{ color: theme.colors.ink }}>
                    {displayedUsers.length}
                  </Text>{' '}
                  of{' '}
                  <Text variant="caption" weight="bold" style={{ color: theme.colors.ink }}>
                    {displayedUsersTotal}
                  </Text>{' '}
                  {displayedUsers.length === 1 ? 'staff member' : 'staff members'}
                  {activeFilterCount > 0 && displayedUsersTotal > displayedUsers.length && (
                    <Text variant="caption" style={{ color: theme.colors.mute }}>
                      {' '}(filtered)
                    </Text>
                  )}
                </Text>
              )}
            </View>
          </View>
        }
        ListEmptyComponent={renderListEmpty}
        ListFooterComponent={renderListFooter}
        ItemSeparatorComponent={ListItemSeparator}
        contentContainerStyle={[styles.scrollContent, { paddingTop: chrome.topInset + spacingNumeric.sm }]}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={onRefresh}
            progressViewOffset={chrome.topInset}
            tintColor={theme.colors.ink}
            colors={[theme.colors.ink]}
          />
        }
        onMomentumScrollBegin={handleMomentumScrollBegin}
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.4}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={10}
        maxToRenderPerBatch={6}
        windowSize={3}
        removeClippedSubviews={Platform.OS === 'android'}
      />

        {/* Floating bulk actions bar (extracted component) */}
        {isSelectMode && (
          <UsersBulkBar
            theme={theme}
            isDark={isDark}
            selectedCount={selectedIds.length}
            pageCount={users.length}
            isDeleting={isDeletingBulk}
            onCancel={() => {
              setSelectedIds([]);
              setIsSelectMode(false);
            }}
            onSelectAll={handleSelectAll}
            onExport={() => setExportModalVisible(true)}
            onDelete={handleBulkDelete}
          />
        )}

      {/* Create User Modal */}
      <CreateUserModal
        visible={createModalVisible}
        onClose={() => setCreateModalVisible(false)}
        onSuccess={() => {
          setTotalUsersCount((prev) => prev + 1);
          void invalidateUsersDirectory();
        }}
        isSuperAdmin={currentUserRole === 'super_admin'}
      />

      {/* User Edit Modal */}
      <UserEditModal
        visible={editModalVisible}
        onClose={() => {
          setEditModalVisible(false);
          setUserToEdit(null);
        }}
        user={userToEdit}
        onSuccess={(updatedPatch?: Partial<UserRecord>) => {
          if (userToEdit) {
            if (updatedPatch) {
              updateSingleUserInState(userToEdit.id, updatedPatch);
            }
            void invalidateUsersDirectory();
          }
        }}
        isSuperAdmin={currentUserRole === 'super_admin'}
        canEditRole={canEditRoles}
      />

      {/* Assign Supervisor Modal */}
      <AssignSupervisorModal
        visible={assignSupervisorModalVisible}
        onClose={() => {
          setAssignSupervisorModalVisible(false);
          setAssignSupervisorUser(null);
        }}
        user={assignSupervisorUser}
        onSuccess={(patch?: Partial<UserRecord>) => {
          if (assignSupervisorUser) {
            if (patch) {
              updateSingleUserInState(assignSupervisorUser.id, patch);
            }
            void invalidateUsersDirectory();
            try {
              queryClient.invalidateQueries({ queryKey: ['machines'] });
            } catch {
              // QueryClient fallback
            }
          }
        }}
      />

      {/* Assign Machine Modal */}
      <AssignMachineModal
        visible={assignMachineModalVisible}
        onClose={() => {
          setAssignMachineModalVisible(false);
          setAssignMachineUser(null);
        }}
        user={assignMachineUser}
        userRole={currentUserRole ?? ''}
        onSuccess={(updatedAssignments?: any) => {
          if (assignMachineUser) {
            if (updatedAssignments && Array.isArray(updatedAssignments)) {
              const machineTags = updatedAssignments.map((a: any) => ({
                id: a.assignmentId || a.operatorId || 'temp',
                machine_id: a.shiftCode ? `${a.shiftCode}` : 'M/C',
                shift_code: a.shiftCode,
              }));
              updateSingleUserInState(assignMachineUser.id, {
                assigned_machines: machineTags,
              });
            }
            void invalidateUsersDirectory();
          }
        }}
      />

      {/* Confirm Password Reset Dialog */}
      <ConfirmDialog
        visible={Boolean(confirmResetUser)}
        onClose={() => {
          if (!isResettingPassword) setConfirmResetUser(null);
        }}
        onConfirm={async () => {
          const target = confirmResetUser;
          if (target) {
            await handleConfirmResetPassword(target);
            setConfirmResetUser(null);
          }
        }}
        title="Reset Password"
        message={`Are you sure you want to reset the password for ${confirmResetUser?.full_name || 'this user'}? A temporary password will be generated and displayed for sharing.`}
        confirmText="Reset Password"
        cancelText="Cancel"
        variant="warning"
        isLoading={isResettingPassword}
        icon={<KeyRound size={22} color="#f59e0b" />}
      />

      {/* Password Reset Modal */}
      <PasswordResetModal
        visible={passwordResetModalVisible}
        onClose={() => setPasswordResetModalVisible(false)}
        userName={resetPasswordUserName}
        temporaryPassword={temporaryPassword}
      />

      {/* Activate / Deactivate Confirmation Dialog */}
      <ConfirmDialog
        visible={Boolean(statusConfirmUser)}
        onClose={() => {
          if (!isUpdatingStatus) setStatusConfirmUser(null);
        }}
        onConfirm={handleConfirmToggleStatus}
        title={statusConfirmUser?.status === 'active' ? 'Deactivate User Account' : 'Activate User Account'}
        message={
          statusConfirmUser?.status === 'active'
            ? `Are you sure you want to deactivate ${statusConfirmUser?.full_name}? The user will immediately lose access to the system and cannot log in. Any active machinery assignments will be ended to prevent scheduling conflicts, but all historical shift logs, attendance records, and data will remain preserved.`
            : `Are you sure you want to activate ${statusConfirmUser?.full_name}? The user will regain system login access, be able to operate machinery, and be eligible for shift assignments.`
        }
        confirmText={statusConfirmUser?.status === 'active' ? 'Deactivate Account' : 'Activate Account'}
        cancelText="Cancel"
        variant={statusConfirmUser?.status === 'active' ? 'danger' : 'primary'}
        icon={
          statusConfirmUser?.status === 'active' ? (
            <UserX size={22} color={theme.colors.error} />
          ) : (
            <UserCheck size={22} color="#10b981" />
          )
        }
        isLoading={isUpdatingStatus}
      />

      {/* 3-Dot More Actions Contextual Popover */}
      <UserActionsPopover
        user={moreActionsUser}
        onClose={closeMoreActions}
        onViewDetails={openUserDetail}
        onEdit={handleTriggerEdit}
        onResetPassword={handleTriggerResetPassword}
        onToggleStatus={handleToggleUserStatus}
        onDelete={handleDeleteSingleUser}
        onAssignSupervisor={handleTriggerAssignSupervisor}
        onAssignMachine={handleTriggerAssignMachine}
        canAssignSupervisor={canAssignSupervisorUsers}
        canAssignMachine={canAssignMachineUsers}
        canEdit={canEditUsers}
        canResetPassword={canResetPwdUsers}
        canToggleStatus={canActivateUsers}
        canDelete={canDeleteUsers}
        currentAuthUserId={authUser?.id}
        currentUserRole={normalizedRole}
      />

      {/* User Export Modal */}
      <UserExportModal
        visible={exportModalVisible}
        onClose={() => setExportModalVisible(false)}
        currentPageUsers={users}
        totalMatchingCount={totalUsersCount}
        selectedUserIds={selectedIds}
        currentPage={1}
        totalPages={Math.ceil(totalUsersCount / USERS_DIRECTORY_PAGE_SIZE) || 1}
        activeFilterCount={activeFilterCount}
        onFetchAllMatchingUsers={handleFetchAllMatchingUsers}
      />

      {/* Delete Single User Confirmation Dialog */}
      <DeleteUserConfirmDialog
        visible={Boolean(userToDelete)}
        user={userToDelete}
        onClose={() => {
          setUserToDelete(null);
          setDeleteUserError(null);
        }}
        onConfirm={handleExecuteDeleteSingleUser}
        isDeleting={isDeletingUser}
        errorMessage={deleteUserError}
      />

      {/* Bulk Delete Confirmation Dialog */}
      <ConfirmDialog
        visible={showBulkDeleteModal}
        onClose={() => {
          setShowBulkDeleteModal(false);
          setBulkDeleteError(null);
        }}
        onConfirm={handleExecuteBulkDelete}
        title="Delete Selected Users"
        message={
          bulkDeleteError ||
          `Are you sure you want to delete ${selectedIds.length} user account${selectedIds.length > 1 ? 's' : ''}? Employees with historical shift logs or payroll records will be safely deactivated to preserve statutory compliance.`
        }
        confirmText={isDeletingBulk ? 'Processing...' : `Delete (${selectedIds.length})`}
        cancelText="Cancel"
        variant="danger"
        isLoading={isDeletingBulk}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.sm,
    paddingBottom: 90,
    gap: spacingNumeric.md,
    maxWidth: 1200,
    width: '100%',
    alignSelf: 'center',
  },
  listItemSeparator: {
    height: spacingNumeric.sm + 2,
  },
  listHeaderWrapper: {
    gap: spacingNumeric.md,
    paddingBottom: spacingNumeric.xs,
  },
  paginationFooterContainer: {
    paddingVertical: spacingNumeric.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  paginationFooterText: {},
  paginationErrorCard: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    padding: spacingNumeric.md,
    marginVertical: spacingNumeric.xs,
  },
  paginationErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  paginationErrorText: {
    flex: 1,
  },
  retryLoadMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radiusNumeric.sm,
    minHeight: 44,
  },
  retryLoadMoreBtnText: {},
  endOfListFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: spacingNumeric.md,
    gap: spacingNumeric.md,
    opacity: 0.8,
  },
  endOfListLine: {
    flex: 1,
    height: 1,
  },
  endOfListContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  endOfListText: {},
  resultsCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.xs,
    paddingVertical: 2,
  },
  resultsCountText: {},
  moreActionsSheetContent: {
    paddingHorizontal: spacingNumeric.lg,
    paddingTop: spacingNumeric.sm,
    paddingBottom: spacingNumeric.xl,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
});
