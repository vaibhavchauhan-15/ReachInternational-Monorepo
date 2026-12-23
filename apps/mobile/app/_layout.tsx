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
import { focusManager, useQueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { queryClient } from '../lib/queryClient';
import {
  asyncStoragePersister,
  dehydrateOptions,
  CACHE_MAX_AGE_MS,
  appBuster,
} from '../lib/optimistic/persist';
import { AuthProvider, useAuth } from '../lib/auth/useAuth';
import { supabase } from '../lib/supabase';
import { ThemeProvider, useThemeMotion, useThemeReady } from '../components/ui/ThemeProvider';
import { ThemeRevealLayer } from '../components/ui/ThemeRevealLayer';
import { DARK_THEME, LIGHT_THEME, NAV_THEME, useIsDark, useThemeColor } from '../lib/theming';
import * as SplashScreen from 'expo-splash-screen';
import * as Updates from 'expo-updates';
import { useFonts } from 'expo-font';
import { postNotification } from '../lib/notifications/postNotification';
import {
  setupForegroundNotificationHandler,
  setupNotificationResponseListener,
  setupPushTokenRefreshListener,
  registerForPushNotifications,
  hasRegisteredPushToken,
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
  const isWebEnabled = Platform.OS === 'web' && isAgentationEnabled();
  const [isMounted, setIsMounted] = React.useState(false);
  const pathname = usePathname();

  React.useEffect(() => {
    if (isWebEnabled) {
      setIsMounted(true);
    }
  }, [isWebEnabled]);

  React.useEffect(() => {
    if (!isWebEnabled || typeof window === 'undefined') return;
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
  }, [isWebEnabled, pathname]);

  if (!isWebEnabled || !isMounted) {
    return null;
  }

  try {
    const { Agentation } = require('agentation');
    const configuredEndpoint = process.env.EXPO_PUBLIC_AGENTATION_ENDPOINT?.trim()
      ? getAgentationEndpoint()
      : undefined;
    return (
      <Agentation
        key={pathname || 'mobile-web'}
        className="reach-agentation-toolbar"
        {...(configuredEndpoint ? { endpoint: configuredEndpoint } : {})}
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

  // Freshness resilience: invalidate active operational and notification caches on real foreground returns
  // and realtime broadcasts without triggering an unnecessary refetch storm on cold mount or brief overlays.
  // Debounced by 500 ms so clustered events collapse into a single invalidation batch.
  const FOREGROUND_AWAY_MIN_MS = 10_000;
  const FOREGROUND_SYNC_COOLDOWN_MS = 30_000;
  const syncTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const backgroundedAtRef = React.useRef<number | null>(null);
  const lastSyncAtRef = React.useRef<number>(0);

  const syncOperationalCaches = React.useCallback(
    (forceImmediate = false) => {
      if (!user?.id) return;
      const now = Date.now();
      if (!forceImmediate && now - lastSyncAtRef.current < FOREGROUND_SYNC_COOLDOWN_MS) {
        return;
      }
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      syncTimerRef.current = setTimeout(() => {
        syncTimerRef.current = null;
        lastSyncAtRef.current = Date.now();
        try {
          queryClient.invalidateQueries({
            queryKey: ['operator', 'entry-context', user.id],
            refetchType: 'active',
          });
          queryClient.invalidateQueries({ queryKey: ['operations', 'logs'], refetchType: 'active' });
          queryClient.invalidateQueries({ queryKey: ['today-shift-monitor'], refetchType: 'active' });
          queryClient.invalidateQueries({ queryKey: ['notifications'], refetchType: 'active' });
          // Role dashboards are derived from every collection above, so they follow the same signal.
          queryClient.invalidateQueries({ queryKey: ['dashboard'], refetchType: 'active' });
        } catch (err) {
          console.warn('[OperationalCaches] Invalidation notice:', err);
        }
      }, 500);
    },
    [user?.id, queryClient]
  );

  React.useEffect(() => () => {
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
  }, []);

  React.useEffect(() => {
    if (!user?.id) return;

    // 1. Re-sync operational caches only when returning from genuine backgrounding (>= 10s away)
    const subscription = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
      if (nextAppState !== 'active') {
        if (backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
        return;
      }

      const backgroundedAt = backgroundedAtRef.current;
      backgroundedAtRef.current = null;
      if (backgroundedAt !== null && Date.now() - backgroundedAt >= FOREGROUND_AWAY_MIN_MS) {
        syncOperationalCaches(false);
      }
    });

    // 2. Realtime WebSocket listener for immediate background data & notification invalidation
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
          syncOperationalCaches(true);
        }
      })
      .subscribe();

    return () => {
      subscription.remove();
      supabase.removeChannel(alertChannel);
    };
  }, [user?.id, queryClient, syncOperationalCaches]);

  // Push Notifications: Register device token, monitor token rotation, and handle incoming notification taps
  React.useEffect(() => {
    if (!user?.id) return;

    registerForPushNotifications().catch(() => {});
    syncAppBadge().catch(() => {});
    const unsubscribeResponse = setupNotificationResponseListener();
    const unsubscribeTokenRefresh = setupPushTokenRefreshListener();

    // Retry registration cleanly on foreground resume if transient offline login or Settings opt-in skipped initial capture
    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        syncAppBadge().catch(() => {});
        hasRegisteredPushToken()
          .then((registered) => {
            if (!registered) {
              return registerForPushNotifications();
            }
            return null;
          })
          .catch(() => {});
      }
    });

    return () => {
      unsubscribeResponse();
      unsubscribeTokenRefresh();
      appStateSub.remove();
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
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });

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
  const canvasColor = isDark ? ROOT_DARK_CANVAS : ROOT_LIGHT_CANVAS;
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

  const stackScreenOptions = React.useMemo(
    () => ({
      headerShown: false,
      contentStyle: { backgroundColor: canvasColor },
      ...motion.stackDefault,
    }),
    [canvasColor, motion.stackDefault]
  );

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
        <Stack screenOptions={stackScreenOptions}>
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

const SENSITIVE_SENTRY_KEY_REGEX = /aadhaar|licen[cs]e|bank|ifsc|salary|password|secret|token|authorization|cookie|email|phone|street/i;

function scrubSentryUrl(url: string): string {
  return url.replace(/([?&](?:token|access_token|refresh_token|code|key|sig|secret|X-Amz-Signature)=)[^&#]*/gi, '$1[Filtered]');
}

function scrubSentryRecord(record?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!record || typeof record !== 'object') return record;
  const scrubbed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (SENSITIVE_SENTRY_KEY_REGEX.test(k)) {
      scrubbed[k] = '[Filtered]';
    } else if (typeof v === 'string') {
      scrubbed[k] = scrubSentryUrl(v);
    } else {
      scrubbed[k] = v;
    }
  }
  return scrubbed;
}

// Sentry is strictly activated for production releases and completely disabled during local development
Sentry.init({
  dsn: mobileSentryDsn,
  enabled: isMobileProduction && Boolean(mobileSentryDsn),
  sendDefaultPii: false,
  tracesSampleRate: isMobileProduction ? 0.05 : 0,
  integrations: [
    Sentry.reactNativeTracingIntegration(),
  ],
  _experiments: {
    // Enable performance tracing for Expo Router strictly in production
    profilesSampleRate: isMobileProduction ? 0.05 : 0,
  },
  beforeSend(event) {
    if (event.user) {
      event.user = { id: event.user.id };
    }
    if (event.request) {
      if (event.request.headers) {
        event.request.headers = scrubSentryRecord(event.request.headers) as Record<string, string>;
      }
      if (event.request.url) {
        event.request.url = scrubSentryUrl(event.request.url);
      }
      if (event.request.query_string && typeof event.request.query_string === 'string') {
        event.request.query_string = scrubSentryUrl(event.request.query_string);
      }
    }
    if (event.extra) {
      event.extra = scrubSentryRecord(event.extra);
    }
    return event;
  },
  beforeBreadcrumb(breadcrumb) {
    if (breadcrumb.data) {
      breadcrumb.data = scrubSentryRecord(breadcrumb.data);
    }
    return breadcrumb;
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
  const themeReady = useThemeReady();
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


