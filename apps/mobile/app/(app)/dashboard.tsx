import React, { useState, useCallback, useMemo, useEffect } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../lib/auth/useAuth';
import {
  useThemeColors,
  MobileHeader,
  ErrorState,
  classifyError,
  PermissionDeniedView,
  SlowNetworkBanner,
  showToast,
  ScrollArea,
  type HeaderActionItem,
} from '../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../components/navigation';
import { spacingNumeric } from '@reachinternational/design-tokens';
import {
  DashboardHeader,
  AlertWidget,
  DashboardSkeleton,
  OperatorDashboardCard,
  SupervisorDashboardCard,
  ManagerDashboardCard,
  AdminDashboardCard,
  SuperAdminDashboardCard,
  HRDashboardCard,
  SalesDashboardCard,
  MarketingDashboardCard,
  getDashboardHeaderActions,
} from '../../components/dashboard';
import type {
  DashboardRole,
  SuperAdminDashboardDTO,
  AdminDashboardDTO,
  ManagerDashboardDTO,
  SupervisorDashboardDTO,
  HRDashboardDTO,
  OperatorDashboardDTO,
  DashboardAlert,
} from '@reachinternational/types';
import { haptics } from '../../lib/haptics';
import {
  dashboardQueryOptions,
  type AnyDashboardRole,
  type SalesDashboardSummary,
  type MarketingDashboardSummary,
} from '../../lib/queries/dashboard';
import { useScreenSync } from '../../lib/offline';
import { checkAndNotifyShiftEnded } from '../../lib/notifications';

const CANONICAL_ROLES: readonly AnyDashboardRole[] = [
  'super_admin',
  'admin',
  'manager',
  'supervisor',
  'hr',
  'operator',
  'sales',
  'marketing',
];

export default function DashboardScreen() {
  const router = useRouter();
  const { user, role, userProfile } = useAuth();
  const colors = useThemeColors();
  const chrome = useCollapsibleScrollChrome();

  const [refreshing, setRefreshing] = useState(false);
  const [isSlowNetwork, setIsSlowNetwork] = useState(false);
  const [isSlowDismissed, setIsSlowDismissed] = useState(false);

  const activeRole = ((role || 'operator').toLowerCase() as AnyDashboardRole);
  const userName = userProfile?.full_name || (user?.email ? user.email.split('@')[0] : 'User');
  const isRecognizedRole = CANONICAL_ROLES.includes(activeRole);

  // Optimistic & Cached server state using TanStack Query
  const {
    data: dashboardData,
    isLoading,
    isError,
    error,
    isFetching,
    refetch,
  } = useQuery({
    ...dashboardQueryOptions({
      role: activeRole,
      userId: user?.id,
      enabled: isRecognizedRole,
    }),
    retry: 2,
    retryDelay: (attemptIndex: number) => Math.min(1000 * 2 ** attemptIndex, 8000),
  });

  // Telemetry: detect slow network if initial or refetch takes > 7 seconds
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    if ((isLoading || isFetching) && !dashboardData) {
      timer = setTimeout(() => {
        setIsSlowNetwork(true);
      }, 7000);
    } else {
      setIsSlowNetwork(false);
      setIsSlowDismissed(false);
    }
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [isLoading, isFetching, dashboardData]);

  const superAdminData = activeRole === 'super_admin' ? (dashboardData as SuperAdminDashboardDTO | null) : null;
  const adminData = activeRole === 'admin' ? (dashboardData as AdminDashboardDTO | null) : null;
  const managerData = activeRole === 'manager' ? (dashboardData as ManagerDashboardDTO | null) : null;
  const supervisorData = activeRole === 'supervisor' ? (dashboardData as SupervisorDashboardDTO | null) : null;
  const hrData = activeRole === 'hr' ? (dashboardData as HRDashboardDTO | null) : null;
  const salesData = activeRole === 'sales' ? (dashboardData as SalesDashboardSummary | null) : null;
  const marketingData = activeRole === 'marketing' ? (dashboardData as MarketingDashboardSummary | null) : null;
  const operatorData =
    activeRole === 'operator'
      ? (dashboardData as OperatorDashboardDTO | null)
      : null;

  const onRefresh = useCallback(async () => {
    try {
      haptics.threshold();
    } catch {
      // ignore
    }
    setRefreshing(true);
    try {
      const res = await refetch();
      if (res.isError) {
        const classified = classifyError(res.error);
        showToast('warning', 'Unable to Refresh', classified.message);
      } else {
        showToast('success', 'Dashboard Updated', 'Latest metrics and shift logs loaded.');
      }
    } catch {
      showToast('warning', 'Connection Issue', 'Could not refresh data. Displaying cached information.');
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  const handleScreenSyncRefresh = useCallback(async () => {
    try {
      await refetch();
    } catch {
      // Screen sync background refetch fails silently to avoid interrupting the user
    }
  }, [refetch]);

  useScreenSync({
    screen: 'dashboard',
    onRefresh: handleScreenSyncRefresh,
  });

  // Extra functions for 3-dot more menu on Home screen
  const headerActions: HeaderActionItem[] = useMemo(() => {
    return getDashboardHeaderActions({
      activeRole,
      refreshing,
      onRefresh,
      router,
      inkColor: colors.ink,
    });
  }, [activeRole, onRefresh, refreshing, router, colors.ink]);

  // Extract alerts for the active role matching web AlertWidget
  const alerts: DashboardAlert[] = useMemo(() => {
    if (activeRole === 'super_admin') return superAdminData?.alerts || [];
    if (activeRole === 'admin') return adminData?.alerts || [];
    if (activeRole === 'manager') return managerData?.alerts || [];
    if (activeRole === 'supervisor') return supervisorData?.alerts || [];
    if (activeRole === 'hr') return hrData?.alerts || [];
    if (activeRole === 'operator') {
      // Feedback 3: Alert card removed for operator; mobile notification pushed after shift end
      return [];
    }
    return [];
  }, [activeRole, superAdminData, adminData, managerData, supervisorData, hrData]);

  // Push notification when an assigned shift ends and remains unlogged (Feedback 3)
  useEffect(() => {
    if (activeRole === 'operator' && operatorData?.assigned_shifts) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      checkAndNotifyShiftEnded(operatorData.assigned_shifts).then((scheduledTimer) => {
        timer = scheduledTimer;
      });
      return () => {
        if (timer) clearTimeout(timer);
      };
    }
  }, [activeRole, operatorData?.assigned_shifts]);

  return (
    <View style={[styles.container, { backgroundColor: colors.canvas }]}>
      {/* Flush edge-to-edge solid mobile top header with scroll-driven hide/reveal */}
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Home"
          showBack={false}
          showQuickAccess={true}
          showQuickAccessCapsule={false}
          showMoreMenu={false}
          actions={headerActions}
        />
      </CollapsibleTopChrome>

      {/* Case 1: Unrecognized Role Access Gate */}
      {!isRecognizedRole ? (
        <View style={[styles.container, { paddingTop: chrome.topInset }]}>
          <PermissionDeniedView
            currentRole={activeRole}
            featureName="Operational Dashboard"
            title="Dashboard Access Restricted"
            description="Your current user role does not have authorization to access this operational dashboard."
            onBack={() => router.replace('/(auth)/login')}
          />
        </View>
      ) : isLoading && !dashboardData && activeRole !== 'operator' ? (
        /* Case 2: Initial Loading Skeleton with Ambient Slow Network Banner */
        <View style={[styles.container, { paddingTop: chrome.topInset }]}>
          {isSlowNetwork && !isSlowDismissed && (
            <SlowNetworkBanner
              visible={true}
              message="Connecting to database is taking longer than usual. Still loading your dashboard..."
              onRetry={onRefresh}
              onDismiss={() => setIsSlowDismissed(true)}
              style={styles.slowBanner}
            />
          )}
          <DashboardSkeleton
            role={(['super_admin', 'admin', 'manager', 'supervisor', 'hr', 'operator'].includes(activeRole)
              ? activeRole
              : 'operator') as DashboardRole}
            kpiCount={activeRole === 'super_admin' ? 6 : activeRole === 'admin' ? 5 : 4}
          />
        </View>
      ) : isError && !dashboardData ? (
        /* Case 3: Initial Load Failed (Network, Timeout, Server, or 403 Forbidden) */
        classifyError(error).classification === 'permission' ? (
          <View style={[styles.container, { paddingTop: chrome.topInset }]}>
            <PermissionDeniedView
              currentRole={activeRole}
              featureName="Operational Dashboard"
              title="Dashboard Access Restricted"
              description="You do not have required permissions to view this operational dashboard."
              onBack={() => router.replace('/(auth)/login')}
            />
          </View>
        ) : (
          <ScrollArea
            chrome={chrome}
            style={styles.scrollArea}
            contentContainerStyle={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.sm }]}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                progressViewOffset={chrome.topInset}
                tintColor={colors.link}
                colors={[colors.link]}
              />
            }
          >
            <DashboardHeader userName={userName} />
            <ErrorState
              error={error}
              onRetry={onRefresh}
              retryLabel="Retry Dashboard"
              style={{ marginTop: spacingNumeric.lg }}
            />
          </ScrollArea>
        )
      ) : (
        /* Case 4: Dashboard Active (Cached or Live Server State) */
        <ScrollArea
          chrome={chrome}
          style={styles.scrollArea}
          contentContainerStyle={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.sm }]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              progressViewOffset={chrome.topInset}
              tintColor={colors.link}
              colors={[colors.link]}
            />
          }
          scrollEventThrottle={16}
          bounces={true}
          overScrollMode="always"
        >
          {/* Ambient Slow Network Feedback during background refetch */}
          {isSlowNetwork && !isSlowDismissed && (
            <SlowNetworkBanner
              visible={true}
              message="Network latency detected. Displaying cached dashboard data while updating..."
              onRetry={onRefresh}
              onDismiss={() => setIsSlowDismissed(true)}
              style={styles.slowBannerContent}
            />
          )}

          {/* Greeting Header */}
          <DashboardHeader userName={userName} />

          {/* Critical & Informational Alerts */}
          <AlertWidget alerts={alerts} />

          {/* Role-Specific Dashboard Views */}
          {activeRole === 'super_admin' && (
            <SuperAdminDashboardCard data={superAdminData} />
          )}
          {activeRole === 'admin' && (
            <AdminDashboardCard data={adminData} />
          )}
          {activeRole === 'manager' && (
            <ManagerDashboardCard data={managerData} />
          )}
          {activeRole === 'supervisor' && (
            <SupervisorDashboardCard data={supervisorData} />
          )}
          {activeRole === 'hr' && (
            <HRDashboardCard data={hrData} />
          )}
          {activeRole === 'sales' && (
            <SalesDashboardCard data={salesData} />
          )}
          {activeRole === 'marketing' && (
            <MarketingDashboardCard data={marketingData} />
          )}
          {activeRole === 'operator' && (
            <OperatorDashboardCard
              data={operatorData}
              isLoading={isLoading && !dashboardData}
            />
          )}
        </ScrollArea>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollArea: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.sm,
    paddingBottom: 110,
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
  },
  slowBanner: {
    marginHorizontal: spacingNumeric.md,
    marginTop: spacingNumeric.xs,
    marginBottom: spacingNumeric.xs,
  },
  slowBannerContent: {
    marginBottom: spacingNumeric.sm,
  },
});
