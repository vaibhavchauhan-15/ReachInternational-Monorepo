import '../lib/suppressWarnings';
import '../global.css';
import { Text } from '../components/ui/Text';
import { PortalHost } from '@rn-primitives/portal';
import Animated, { configureReanimatedLogger, interpolateColor, ReanimatedLogLevel, useAnimatedStyle } from 'react-native-reanimated';

// Disable Reanimated strict mode warning triggered by NativeWind v4 (react-native-css-interop)
// which writes to shared values during component render when processing CSS animations/transitions.
configureReanimatedLogger({
  level: ReanimatedLogLevel.warn,
  strict: false,
});

/**
 * ServiceCentric Mobile — Root Layout
 * Wraps top-level Expo Router navigation with QueryClientProvider, AuthProvider, and StatusBar.
 */

import React from 'react';
import { View, StyleSheet, Platform, AppState, type AppStateStatus, useWindowDimensions } from 'react-native';
import { Stack, usePathname, ThemeProvider as NavThemeProvider } from 'expo-router';
import { useNavigationMotion } from '../lib/motion';
import { StatusBar } from 'expo-status-bar';
import { QueryClient, focusManager, useQueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import {
  asyncStoragePersister,
  dehydrateOptions,
  CACHE_MAX_AGE_MS,
  appBuster,
} from '../lib/optimistic/persist';
import { AuthProvider, useAuth } from '../lib/auth/useAuth';
import { supabase } from '../lib/supabase';
import { ThemeProvider, useTheme, useThemeMotion } from '../components/ui/ThemeProvider';
import { ThemeRevealLayer } from '../components/ui/ThemeRevealLayer';
import { DARK_THEME, LIGHT_THEME, NAV_THEME, useIsDark, useThemeColor } from '../lib/theming';
import * as SplashScreen from 'expo-splash-screen';
import * as Updates from 'expo-updates';
import { useFonts } from 'expo-font';
import { postNotification } from '../lib/notifications/postNotification';
import {
  setupForegroundNotificationHandler,
  setupNotificationResponseListener,
  registerForPushNotifications,
  syncAppBadge,
} from '../lib/notifications/registerPush';
import { TypeScaleProvider, useTypeScale } from '../lib/typography/TypeScaleProvider';
import { offlineQueueManager, syncCoordinator, networkConnectivityManager } from '../lib/offline';

import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { OverlayHostProvider, ToastProvider } from '../components/ui/overlay';
import { Pressable } from '../components/ui/touch/Pressable';
import { isAgentationEnabled, getAgentationEndpoint, getSentryDsn } from '../lib/env';

// Prevent native splash screen from autohiding until fonts, type scale, and core resources load
SplashScreen.preventAutoHideAsync().catch(() => {});

function MobileAgentation() {
  if (Platform.OS !== 'web') {
    return null;
  }

  if (!isAgentationEnabled()) {
    return null;
  }

  const [isMounted, setIsMounted] = React.useState(false);
  const pathname = usePathname();

  React.useEffect(() => {
    setIsMounted(true);
  }, []);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedPosition = localStorage.getItem('feedback-toolbar-position');
      if (savedPosition) {
        const pos = JSON.parse(savedPosition);
        if (
          typeof pos?.x === 'number' &&
          typeof pos?.y === 'number' &&
          (pos.x > window.innerWidth - 44 ||
            pos.y > window.innerHeight - 44 ||
            pos.x < 0 ||
            pos.y < 0)
        ) {
          localStorage.removeItem('feedback-toolbar-position');
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, [pathname]);

  if (!isMounted) {
    return null;
  }

  try {
    const { Agentation } = require('agentation');
    return (
      <Agentation
        key={pathname || 'mobile-web'}
        className="reach-agentation-toolbar"
        endpoint={getAgentationEndpoint()}
      />
    );
  } catch (err) {
    if (__DEV__) {
      console.warn('[MobileAgentation] Failed to mount agentation toolbar:', err);
    }
    return null;
  }
}

function MobileGoogleAnalytics() {
  React.useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const GA_ID =
      process.env.EXPO_PUBLIC_GA_MEASUREMENT_ID || process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || '';
    if (!GA_ID) return;
    if (document.getElementById('mobile-google-tag-script')) return;

    const script = document.createElement('script');
    script.id = 'mobile-google-tag-script';
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
    document.head.appendChild(script);

    const initScript = document.createElement('script');
    initScript.id = 'mobile-google-tag-init';
    initScript.innerHTML = `
      window.dataLayer = window.dataLayer || [];
      function gtag(){dataLayer.push(arguments);}
      gtag('js', new Date());
      gtag('config', '${GA_ID}');
    `;
    document.head.appendChild(initScript);
  }, []);

  return null;
}

function MobileWebStyles() {
  React.useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const styleId = 'reach-mobile-web-styles';
    if (document.getElementById(styleId)) return;

    const styleEl = document.createElement('style');
    styleEl.id = styleId;
    styleEl.innerHTML = `
      html, body {
        background-color: var(--color-canvas, #fafafa);
        margin: 0;
        padding: 0;
        height: 100%;
        width: 100%;
        overflow: hidden;
      }
      #root {
        display: flex;
        height: 100%;
        width: 100%;
        flex: 1;
      }
      * {
        -webkit-tap-highlight-color: transparent !important;
      }
      *:focus, *:active {
        outline: none !important;
      }
      /* Suppress user-agent default outlines and borders on text inputs */
      input, textarea {
        outline: none !important;
      }
      html.dark input:-webkit-autofill,
      html.dark input:-webkit-autofill:hover,
      html.dark input:-webkit-autofill:focus,
      html.dark input:-webkit-autofill:active,
      :root.dark input:-webkit-autofill,
      :root.dark input:-webkit-autofill:hover,
      :root.dark input:-webkit-autofill:focus,
      :root.dark input:-webkit-autofill:active,
      .dark input:-webkit-autofill,
      .dark input:-webkit-autofill:hover,
      .dark input:-webkit-autofill:focus,
      .dark input:-webkit-autofill:active,
      .dark textarea:-webkit-autofill,
      .dark textarea:-webkit-autofill:hover,
      .dark textarea:-webkit-autofill:focus,
      .dark textarea:-webkit-autofill:active {
        -webkit-box-shadow: 0 0 0px 1000px #141414 inset !important;
        -webkit-text-fill-color: #fafafa !important;
        caret-color: #fafafa !important;
        color: #fafafa !important;
        transition: background-color 5000s ease-in-out 0s;
      }
      html:not(.dark) input:-webkit-autofill,
      html:not(.dark) input:-webkit-autofill:hover,
      html:not(.dark) input:-webkit-autofill:focus,
      html:not(.dark) input:-webkit-autofill:active,
      html:not(.dark) textarea:-webkit-autofill,
      html:not(.dark) textarea:-webkit-autofill:hover,
      html:not(.dark) textarea:-webkit-autofill:focus,
      html:not(.dark) textarea:-webkit-autofill:active {
        -webkit-box-shadow: 0 0 0px 1000px #fafafa inset !important;
        -webkit-text-fill-color: #171717 !important;
        caret-color: #171717 !important;
        color: #171717 !important;
        transition: background-color 5000s ease-in-out 0s;
      }
      /* Agentation Toolbar Floating Layer on Web */
      agentation-toolbar,
      .reach-agentation-toolbar,
      [data-agentation-toolbar] {
        position: fixed !important;
        bottom: 24px !important;
        right: 24px !important;
        z-index: 999999 !important;
        display: block !important;
        pointer-events: auto !important;
      }
      @media (max-width: 767px) {
        agentation-toolbar,
        .reach-agentation-toolbar,
        [data-agentation-toolbar] {
          max-width: calc(100vw - 24px) !important;
        }
        agentation-toolbar:not([style*="top"]),
        .reach-agentation-toolbar:not([style*="top"]),
        [data-agentation-toolbar]:not([style*="top"]) {
          bottom: 80px !important;
          right: 14px !important;
        }
      }
    `;
    document.head.appendChild(styleEl);
  }, []);

  return null;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes cache stale time
      retry: 2,
      refetchOnReconnect: false, // Managed by SyncCoordinator for screen-scoped revalidation (prevents tab refetch storms)
    },
  },
});

syncCoordinator.setQueryClient(queryClient);

// React Native has no window focus events, so AppState is the focus signal for TanStack Query.
// This single bridge serves the whole app instead of a per-screen listener.
AppState.addEventListener('change', (state: AppStateStatus) => {
  focusManager.setFocused(state === 'active');
});

// Initialize foreground notification display handler on native platforms
if (Platform.OS !== 'web') {
  setupForegroundNotificationHandler();
}

function MobileOperatorAlertsListener() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  // Freshness resilience: invalidate operational and notification caches without mutating inbox state.
  // Debounced by 500 ms: one mutation can emit several realtime events, and without the debounce
  // each event started its own refetch burst across every operational query.
  const syncTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncOperationalCaches = React.useCallback(() => {
  if (!user?.id) return;
  if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
  syncTimerRef.current = setTimeout(() => {
  syncTimerRef.current = null;
  try {
  queryClient.invalidateQueries({ queryKey: ['operator', 'entry-context', user.id] });
  queryClient.invalidateQueries({ queryKey: ['operations', 'logs'] });
  queryClient.invalidateQueries({ queryKey: ['today-shift-monitor'] });
  queryClient.invalidateQueries({ queryKey: ['notifications'] });
  // Role dashboards are derived from every collection above, so they follow the same signal.
  queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  } catch (err) {
  console.warn('[OperationalCaches] Invalidation notice:', err);
  }
  }, 500);
  }, [user?.id, queryClient]);

  React.useEffect(() => () => {
  if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
  }, []);

  React.useEffect(() => {
    if (!user?.id) return;

    // 1. Initial operational cache invalidation on mount / authentication
    syncOperationalCaches();

    // 2. Re-sync operational caches when app transitions back to active foreground
    const subscription = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
      if (nextAppState === 'active') {
        syncOperationalCaches();
      }
    });

    // 3. Realtime WebSocket listener for immediate background data & notification invalidation
    const alertChannel = supabase.channel(`operator-alerts:${user.id}`);
    alertChannel
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          queryClient.invalidateQueries({
            queryKey: ['notifications'],
          });
        }
      )
      .on('broadcast', { event: 'assisted_shift_logged' }, (eventPayload) => {
        const data = eventPayload?.payload;
        if (data) {
          syncOperationalCaches();
        }
      })
      .subscribe();

    return () => {
      subscription.remove();
      supabase.removeChannel(alertChannel);
    };
  }, [user?.id, queryClient, syncOperationalCaches]);

  // Push Notifications: Register device token and handle incoming notification taps
  React.useEffect(() => {
    if (!user?.id) return;

    registerForPushNotifications().catch(() => {});
    syncAppBadge().catch(() => {});
    const unsubscribeResponse = setupNotificationResponseListener();

    return () => {
      unsubscribeResponse();
    };
  }, [user?.id]);

  return null;
}

function MobileOfflineSyncListener() {
  const queryClient = useQueryClient();

  React.useEffect(() => {
    // Invalidate TanStack query cache and alert operator upon sync complete
    const unsubscribe = offlineQueueManager.onSyncComplete((syncedCount) => {
      queryClient.invalidateQueries({ queryKey: ['operations', 'logs'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['operator', 'history-logs'] });
      queryClient.invalidateQueries({ queryKey: ['operator', 'entry-context'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
      queryClient.invalidateQueries({ queryKey: ['attendance'] });
      queryClient.invalidateQueries({ queryKey: ['today-shift-monitor'] });

      postNotification({
        category: 'log_entry',
        title: 'Offline Sync Complete',
        body: `Synchronized ${syncedCount} shift ${syncedCount === 1 ? 'log' : 'logs'} to cloud database.`,
        severity: 'success',
      });
    });

    return () => {
      unsubscribe();
    };
  }, [queryClient]);

  return null;
}

function MobileScreenSyncWatcher() {
  const queryClient = useQueryClient();
  const pathname = usePathname();

  React.useEffect(() => {
    syncCoordinator.setQueryClient(queryClient);
  }, [queryClient]);

  React.useEffect(() => {
    if (pathname) {
      syncCoordinator.setActiveScreen(pathname);

      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const raw = window.location.pathname;
        if (raw.includes('/(app)') || (raw.endsWith('/index') && raw !== '/index')) {
          const clean = raw.replace(/\/\(app\)/g, '').replace(/\/index$/, '') || '/';
          window.history.replaceState(null, '', clean + window.location.search + window.location.hash);
        }
      }
    }
  }, [pathname]);

  return null;
}

const ROOT_LIGHT_CANVAS = LIGHT_THEME.colors.canvas;
const ROOT_DARK_CANVAS = DARK_THEME.colors.canvas;

function ThemedAppContainer() {
  const isDark = useIsDark();
  const canvasColor = useThemeColor('canvas');
  const navTheme = isDark ? NAV_THEME.dark : NAV_THEME.light;
  const motion = useNavigationMotion();
  const themeMotion = useThemeMotion();

  const rootCanvasAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const tp = themeMotion ? themeMotion.progressSV.get() : isDark ? 1 : 0;
    return {
      backgroundColor: interpolateColor(tp, [0, 1], [ROOT_LIGHT_CANVAS, ROOT_DARK_CANVAS]),
    };
  });

  const stackDissolveAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: themeMotion ? themeMotion.dissolveSV.get() : 1,
    };
  });

  React.useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});

    // Check for Over-The-Air updates safely in production native environments
    const checkUpdatesSafely = async () => {
      try {
        if (!__DEV__ && Platform.OS !== 'web' && Updates.isEnabled) {
          const update = await Updates.checkForUpdateAsync();
          if (update?.isAvailable) {
            await Updates.fetchUpdateAsync();
            postNotification({
              category: 'system',
              title: 'System Update Ready',
              body: 'A new update has been downloaded and will apply automatically on next restart.',
              severity: 'info',
            });
          }
        }
      } catch (err) {
        // Quietly ignore network/offline/update errors in the field
        console.warn('[Updates] Non-fatal OTA check notice:', err);
      }
    };

    checkUpdatesSafely();
  }, []);

  return (
    <NavThemeProvider value={navTheme}>
      <Animated.View style={[styles.container, { backgroundColor: canvasColor }, rootCanvasAnimatedStyle]}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Animated.View style={[styles.container, stackDissolveAnimatedStyle]}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: canvasColor },
              ...motion.stackDefault,
            }}
          >
            <Stack.Screen name="index" options={{ animation: motion.stackModalTransparent.animation }} />
            <Stack.Screen name="(auth)" options={{ animation: motion.stackModalTransparent.animation }} />
            <Stack.Screen name="(app)" options={{ animation: motion.stackModalTransparent.animation }} />
            <Stack.Screen
              name="privacy"
              options={{
                ...motion.stackModalSheet,
              }}
            />
            <Stack.Screen
              name="terms"
              options={{
                ...motion.stackModalSheet,
              }}
            />
            <Stack.Screen
              name="+not-found"
              options={{
                title: 'Oops!',
                animation: motion.stackModalTransparent.animation,
              }}
            />
          </Stack>
        </Animated.View>
        <PortalHost />
        <MobileOperatorAlertsListener />
        <MobileOfflineSyncListener />
        <MobileScreenSyncWatcher />
        <MobileAgentation />
        <MobileGoogleAnalytics />
        <MobileWebStyles />
        {/* Material 3 circular theme reveal — last sibling so one GPU ripple sits above every layer */}
        <ThemeRevealLayer />
      </Animated.View>
    </NavThemeProvider>
  );
}

/**
 * Expo Router ErrorBoundary — catches runtime component render crashes
 * and prevents native Android 15 activity termination ("app keeps stopping").
 */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <View style={styles.errorContainer}>
      <Text variant="title" style={styles.errorTitle}>Application Encountered an Error</Text>
      <Text variant="body" style={styles.errorMessage}>
        {error?.message || 'An unexpected operational issue occurred.'}
      </Text>
      <Pressable variant="buttonPrimary" haptic="tap" style={styles.retryButton} onPress={retry}>
        <Text variant="label" style={styles.retryButtonText}>Reload Application</Text>
      </Pressable>
    </View>
  );
}

import * as Sentry from '@sentry/react-native';

const mobileSentryDsn = getSentryDsn();
const isMobileProduction = process.env.NODE_ENV === 'production' && !__DEV__;

// Sentry is strictly activated for production releases and completely disabled during local development
Sentry.init({
  dsn: mobileSentryDsn,
  enabled: isMobileProduction && Boolean(mobileSentryDsn),
  tracesSampleRate: isMobileProduction ? 0.05 : 0,
  integrations: [
    Sentry.reactNativeTracingIntegration(),
  ],
  _experiments: {
    // Enable performance tracing for Expo Router strictly in production
    profilesSampleRate: isMobileProduction ? 0.05 : 0,
  },
});

function TypographyGate({ children }: { children: React.ReactNode }) {
  const [fontsLoaded, fontError] = useFonts({
    'Geist-Regular': require('../assets/fonts/Geist-Regular.ttf'),
    'Geist-Medium': require('../assets/fonts/Geist-Medium.ttf'),
    'Geist-SemiBold': require('../assets/fonts/Geist-SemiBold.ttf'),
    'Geist-Bold': require('../assets/fonts/Geist-Bold.ttf'),
    'GeistMono-Medium': require('../assets/fonts/GeistMono-Medium.ttf'),
  });
  const { ready: typeReady } = useTypeScale();
  const { ready: themeReady } = useTheme();
  const done = (fontsLoaded || !!fontError) && typeReady && themeReady;

  React.useEffect(() => {
    if (done) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [done]);

  // Safety fallback: ensure splash screen hides within 3 seconds regardless of font or storage latency
  React.useEffect(() => {
    const timer = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => {});
    }, 3000);
    return () => clearTimeout(timer);
  }, []);

  if (!done) return null;

  return <>{children}</>;
}

function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <SafeAreaProvider style={styles.safeArea}>
        <ThemeProvider>
          <TypeScaleProvider>
            <TypographyGate>
              <PersistQueryClientProvider
                client={queryClient}
                persistOptions={{
                  persister: asyncStoragePersister,
                  maxAge: CACHE_MAX_AGE_MS,
                  buster: appBuster,
                  dehydrateOptions: dehydrateOptions as any,
                }}
              >
                <AuthProvider>
                  <OverlayHostProvider>
                    <ToastProvider>
                      <ThemedAppContainer />
                    </ToastProvider>
                  </OverlayHostProvider>
                </AuthProvider>
              </PersistQueryClientProvider>
            </TypographyGate>
          </TypeScaleProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default Sentry.wrap(RootLayout);

const styles = StyleSheet.create({
  gestureRoot: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  safeArea: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  container: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#0a0a0a',
  },
  errorTitle: {
    color: '#ffffff',
    marginBottom: 8,
    textAlign: 'center',
  },
  errorMessage: {
    color: '#a1a1aa',
    marginBottom: 24,
    textAlign: 'center',
  },
  retryButton: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  retryButtonText: {
    color: '#ffffff',
  },
});

