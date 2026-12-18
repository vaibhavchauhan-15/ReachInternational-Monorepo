import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Redirect } from 'expo-router';
import { useAuth } from '../../lib/auth/useAuth';
import { Text } from '../../components/ui';
import { useThemeColor } from '../../lib/theming';
import { FastAppNavigator } from '../../components/navigation/FastAppNavigator';
import { MobileBottomNav } from '../../components/navigation/MobileBottomNav';
import { MobileMenuOverlay } from '../../components/navigation/MobileMenuOverlay';
import { MobileCommandPaletteHost } from '../../components/navigation/MobileCommandPaletteHost';
import { ScrollChromeProvider } from '../../components/navigation/ScrollChromeContext';
import { DashboardBreakpointsProvider } from '../../lib/hooks/useDashboardBreakpoints';
import { OfflineBanner } from '../../components/offline/OfflineBanner';

import { NotificationPermissionModal } from '../../components/permissions';
import { WhatsNewController } from '../../components/whats-new';
import { shouldPromptNotificationPermission } from '../../lib/permissions';
import { useNavigationMotion } from '../../lib/motion';
import { ErrorState } from '../../components/ui/ErrorState';

const AppLoadingScreen = React.memo(function AppLoadingScreen() {
  const canvasColor = useThemeColor('canvas');
  const muteColor = useThemeColor('mute');
  return (
    <View style={[styles.centered, { backgroundColor: canvasColor }]}>
      <Text variant="body" style={{ color: muteColor }}>Loading session...</Text>
    </View>
  );
});

export default function AppLayout() {
  const { session, isLoading, isProfileComplete } = useAuth();
  const [showPermissionModal, setShowPermissionModal] = React.useState(false);
  const motion = useNavigationMotion();
  const renderTabBar = React.useCallback(() => <MobileBottomNav />, []);

  // Check if notification permission should be prompted after app install/login
  React.useEffect(() => {
    if (session && isProfileComplete) {
      const timer = setTimeout(async () => {
        const shouldPrompt = await shouldPromptNotificationPermission();
        if (shouldPrompt) {
          setShowPermissionModal(true);
        }
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [session, isProfileComplete]);

  if (isLoading) {
    return <AppLoadingScreen />;
  }

  if (!session) {
    return <Redirect href="/(auth)/login" />;
  }

  if (!isProfileComplete) {
    return <Redirect href="/(auth)/onboarding" />;
  }

  return (
    <DashboardBreakpointsProvider>
      <ScrollChromeProvider>
      <View style={styles.container}>
        <OfflineBanner />
        <FastAppNavigator
          backBehavior="history"
          tabBar={renderTabBar}
          screenOptions={motion.appTab}
        >
        {/* Primary Peer Modules & Bottom Nav Destinations */}
        <FastAppNavigator.Screen name="dashboard" options={{ ...motion.appTab, title: 'Home' }} />
        <FastAppNavigator.Screen name="operations" options={{ ...motion.appTab, title: 'Operations' }} />
        <FastAppNavigator.Screen name="machines" options={{ ...motion.appTab, title: 'Machines' }} />
        <FastAppNavigator.Screen name="attendance" options={{ ...motion.appTab, title: 'Attendance' }} />
        <FastAppNavigator.Screen name="running-logs" options={{ ...motion.appTab, title: 'Running Logs' }} />
        <FastAppNavigator.Screen name="users/index" options={{ ...motion.appTab, title: 'Users' }} />
        <FastAppNavigator.Screen name="clients/index" options={{ ...motion.appTab, title: 'Clients' }} />
        <FastAppNavigator.Screen name="payroll" options={{ ...motion.appTab, title: 'Payroll' }} />
        <FastAppNavigator.Screen name="hiring/index" options={{ ...motion.appTab, title: 'Hiring' }} />
        <FastAppNavigator.Screen name="marketing/index" options={{ ...motion.appTab, title: 'Marketing' }} />
        <FastAppNavigator.Screen name="audit/index" options={{ ...motion.appTab, title: 'Audit Trail' }} />
        <FastAppNavigator.Screen name="rfq" options={{ ...motion.appTab, title: 'Quote Requests' }} />
        <FastAppNavigator.Screen name="admin/sales/rfq/index" options={{ ...motion.appTab, title: 'Quote Requests' }} />
        <FastAppNavigator.Screen name="hr" options={{ ...motion.appTab, title: 'HR' }} />
        <FastAppNavigator.Screen name="settings/index" options={{ ...motion.appTab, title: 'Settings' }} />
        <FastAppNavigator.Screen name="profile/index" options={{ ...motion.appTab, title: 'Profile' }} />

        {/* Hierarchical Detail & Drill-Down Stack Destinations */}
        <FastAppNavigator.Screen name="users/[id]" options={{ ...motion.appPush, title: 'User Details' }} />
        <FastAppNavigator.Screen name="clients/[id]" options={{ ...motion.appPush, title: 'Client Details' }} />
        <FastAppNavigator.Screen name="notifications" options={{ ...motion.appPush, title: 'Notifications' }} />
        <FastAppNavigator.Screen name="approvals" options={{ ...motion.appPush, title: 'Approvals' }} />
        <FastAppNavigator.Screen name="audit/[id]" options={{ ...motion.appPush, title: 'Audit Detail' }} />

        {/* Settings Module — Account */}
        <FastAppNavigator.Screen name="settings/account/index" options={{ ...motion.appPush, title: 'Account Settings' }} />
        <FastAppNavigator.Screen name="settings/account/profile" options={{ ...motion.appPush, title: 'Profile' }} />
        <FastAppNavigator.Screen name="settings/account/change-password" options={{ ...motion.appPush, title: 'Change Password' }} />
        <FastAppNavigator.Screen name="settings/account/forgot-password" options={{ ...motion.appPush, title: 'Forgot Password' }} />
        <FastAppNavigator.Screen name="settings/account/change-email" options={{ ...motion.appPush, title: 'Change Email' }} />

        {/* Settings Module — Notifications */}
        <FastAppNavigator.Screen name="settings/notifications" options={{ ...motion.appPush, title: 'Notification Settings' }} />

        {/* Settings Module — Preferences */}
        <FastAppNavigator.Screen name="settings/preferences/index" options={{ ...motion.appPush, title: 'Preferences' }} />
        <FastAppNavigator.Screen name="settings/preferences/font-size" options={{ ...motion.appPush, title: 'Font Size' }} />

        {/* Settings Module — About */}
        <FastAppNavigator.Screen name="settings/about/index" options={{ ...motion.appPush, title: 'About App' }} />
        <FastAppNavigator.Screen name="settings/about/whats-new" options={{ ...motion.appPush, title: "What's New" }} />
        <FastAppNavigator.Screen name="settings/about/about-us" options={{ ...motion.appPush, title: 'About Us' }} />
        <FastAppNavigator.Screen name="settings/about/app-info" options={{ ...motion.appPush, title: 'App Information' }} />
        <FastAppNavigator.Screen name="settings/about/privacy" options={{ ...motion.appPush, title: 'Privacy Policy' }} />
        <FastAppNavigator.Screen name="settings/about/terms" options={{ ...motion.appPush, title: 'Terms of Service' }} />
        <FastAppNavigator.Screen name="settings/about/support" options={{ ...motion.appPush, title: 'Support & Contact' }} />
        <FastAppNavigator.Screen name="settings/about/cookies" options={{ ...motion.appPush, title: 'Cookies & Storage Policy' }} />

        {/* Sub-routes for Hiring, RFQ, Marketing, Profile & Compliance */}
        <FastAppNavigator.Screen name="hiring/jobs/index" options={{ ...motion.appPush, title: 'Job Postings' }} />
        <FastAppNavigator.Screen name="hiring/jobs/new" options={{ ...motion.appPush, title: 'New Job Posting' }} />
        <FastAppNavigator.Screen name="hiring/jobs/[id]/index" options={{ ...motion.appPush, title: 'Job Detail' }} />
        <FastAppNavigator.Screen name="hiring/jobs/[id]/edit" options={{ ...motion.appPush, title: 'Edit Job Posting' }} />
        <FastAppNavigator.Screen name="hiring/applications" options={{ ...motion.appPush, title: 'Job Applications' }} />
        <FastAppNavigator.Screen name="admin/sales/rfq/clients" options={{ ...motion.appPush, title: 'RFQ Accounts' }} />
        <FastAppNavigator.Screen name="admin/sales/rfq/new" options={{ ...motion.appPush, title: 'New Manual RFQ' }} />
        <FastAppNavigator.Screen name="admin/sales/rfq/settings" options={{ ...motion.appPush, title: 'RFQ Settings' }} />
        <FastAppNavigator.Screen name="admin/sales/rfq/[id]" options={{ ...motion.appPush, title: 'RFQ Detail' }} />
        <FastAppNavigator.Screen name="marketing/equipment/index" options={{ ...motion.appPush, title: 'Equipment Catalog' }} />
        <FastAppNavigator.Screen name="marketing/equipment/enquiries" options={{ ...motion.appPush, title: 'Equipment Enquiries' }} />
        <FastAppNavigator.Screen name="marketing/equipment/new" options={{ ...motion.appPush, title: 'Add Equipment Model' }} />
        <FastAppNavigator.Screen name="marketing/equipment/settings" options={{ ...motion.appPush, title: 'Taxonomy Settings' }} />
        <FastAppNavigator.Screen name="marketing/equipment/[id]" options={{ ...motion.appPush, title: 'Edit Equipment Model' }} />
        <FastAppNavigator.Screen name="profile/edit" options={{ ...motion.appPush, title: 'Edit Profile' }} />
        <FastAppNavigator.Screen name="profile/documents" options={{ ...motion.appPush, title: 'My Documents' }} />
        <FastAppNavigator.Screen name="privacy" options={{ ...motion.appPush, title: 'Privacy Policy' }} />
        <FastAppNavigator.Screen name="terms" options={{ ...motion.appPush, title: 'Terms of Service' }} />
        <FastAppNavigator.Screen name="account-deletion/index" options={{ ...motion.appPush, title: 'Account Deletion' }} />
        <FastAppNavigator.Screen name="account-deletion/guide" options={{ ...motion.appPush, title: 'Account Deletion Guide' }} />
        <FastAppNavigator.Screen name="motion-lab" options={{ ...motion.appPush, title: 'Motion Lab' }} />
      </FastAppNavigator>

      {/* Post-Install / First-Run Notification Permission Primer */}
      <NotificationPermissionModal
        visible={showPermissionModal}
        onClose={() => setShowPermissionModal(false)}
      />

      {/* Production-Ready What's New Announcement Controller */}
      <WhatsNewController suppress={showPermissionModal} />

        {/* Single Global Pre-warmed Menu & Lazy Command Palette Hosts */}
        <MobileMenuOverlay />
        <MobileCommandPaletteHost />
      </View>
    </ScrollChromeProvider>
    </DashboardBreakpointsProvider>
  );
}

/**
 * Root App ErrorBoundary prevents single-screen crashes from blowing away
 * the persistent MobileBottomNav shell and keeps the user in-app.
 */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <View style={styles.errorWrapper}>
      <ErrorState
        error={error}
        title="Module Error"
        message="An unexpected issue occurred while rendering this section. You can try reloading or switch to another section below."
        onRetry={retry}
        retryLabel="Reload Section"
      />
      <MobileBottomNav />
      <MobileMenuOverlay />
      <MobileCommandPaletteHost />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorWrapper: {
    flex: 1,
    justifyContent: 'space-between',
  },
});
