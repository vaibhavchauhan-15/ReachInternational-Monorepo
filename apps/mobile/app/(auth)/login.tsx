/**
 * Reach International Mobile — Login Screen
 * Full Three-Tier Viewport Responsiveness:
 * - Mobile (<=640px): Touch-optimized single-column card, min 44px touch targets, compact height adaptation
 * - Tablet (641px-1023px): Centered elevated card with generous touch padding and balanced spacing
 * - Desktop (>=1024px, e.g. 1536x695): Split two-column layout with industrial fleet showcase stage,
 *   brand machinery asset pedestal, and dedicated authentication workspace matching Web app 100%.
 *
 * ENTERPRISE-GRADE AUTHENTICATION & SECURITY:
 * - Atomic signIn lifecycle with in-flight deduplication and profile caching
 * - Non-sensitive email suggestions for fast autofill; NEVER exposes or stores passwords
 * - Android Autofill / iOS Keychain integration for secure credentials
 * - Generic error messaging preventing account enumeration attacks
 * - Resilient persistent session restoration with zero UI flicker
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
  Image,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Mail, Lock, Check, X } from '../../components/ui/icon';
import { Alert, Input, useTheme, Text, useToast } from '../../components/ui';
import { Pressable } from '../../components/ui/touch/Pressable';
import { ReachLongLogo } from '../../components/branding/ReachLongLogo';
import { useAuth } from '../../lib/auth/useAuth';
import { getMobileRoleHomeRoute } from '@reachinternational/permissions';
import { haptics } from '../../lib/haptics';
import {
  getSavedEmails,
  getRememberedEmail,
  removeSavedEmail,
} from '../../lib/auth/savedEmails';

const loginPageImage = require('../../assets/loginpageimage.png');

export default function LoginScreen() {
  const router = useRouter();
  const localParams = useLocalSearchParams<{ message?: string }>();
  const { theme, isDark } = useTheme();
  const { toast } = useToast();
  const { session, isLoading: authLoading, isProfileComplete, role, signIn } = useAuth();
  const { width: rawWidth, height: rawHeight } = useWindowDimensions();

  // Safe fallback dimensions on web to prevent 0x0 initial mount layout collapse
  const width =
    rawWidth ||
    (Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.innerWidth
      : 390);
  const height =
    rawHeight ||
    (Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.innerHeight
      : 844);

  // Responsive Breakpoints: Mobile (<=640px), Tablet (641px–1023px), Desktop (>=1024px)
  const isDesktop = width >= 1024;
  const isTablet = width >= 641 && width < 1024;
  const isMobile = width <= 640;
  const isShortScreen = height < 740;
  const isTinyScreen = width < 360;

  // Responsive width for Desktop Left Showcase Panel (clamped between 380px and 540px)
  const showcaseWidth = isDesktop
    ? Math.min(540, Math.max(380, Math.round(width * 0.38)))
    : 0;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [savedEmailSuggestions, setSavedEmailSuggestions] = useState<string[]>([]);
  const [isEmailFocused, setIsEmailFocused] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [authError, setAuthError] = useState<{ message: string; status?: string } | null>(null);
  const isSubmittingRef = useRef(false);

  // Load remembered email and saved suggestions on mount
  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        const [remembered, suggestions] = await Promise.all([
          getRememberedEmail(),
          getSavedEmails(),
        ]);
        if (isMounted) {
          if (remembered.email) {
            setEmail(remembered.email);
            setRememberMe(remembered.rememberMe);
          }
          setSavedEmailSuggestions(suggestions);
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      isMounted = false;
    };
  }, []);

  // Display URL query notices if redirected with message
  useEffect(() => {
    if (localParams.message) {
      toast('info', 'Notice', localParams.message);
    }
  }, [localParams.message, toast]);

  // Redirect authenticated user away from login to role Home or onboarding
  useEffect(() => {
    if (!authLoading && session) {
      if (!isProfileComplete) {
        router.replace('/(auth)/onboarding');
      } else {
        router.replace(getMobileRoleHomeRoute(role) as any);
      }
    }
  }, [authLoading, session, isProfileComplete, role, router]);

  const handleEmailChange = useCallback((val: string) => {
    setEmail(val);
    setAuthError(null);
    if (fieldErrors.email) {
      setFieldErrors((prev) => ({ ...prev, email: undefined }));
    }
  }, [fieldErrors.email]);

  const handlePasswordChange = useCallback((val: string) => {
    setPassword(val);
    setAuthError(null);
    if (fieldErrors.password) {
      setFieldErrors((prev) => ({ ...prev, password: undefined }));
    }
  }, [fieldErrors.password]);

  const handleSelectEmailSuggestion = useCallback((selectedEmail: string) => {
    haptics.select();
    setEmail(selectedEmail);
    setAuthError(null);
    setFieldErrors((prev) => ({ ...prev, email: undefined }));
  }, []);

  const handleRemoveEmailSuggestion = useCallback(async (targetEmail: string) => {
    const updated = await removeSavedEmail(targetEmail);
    setSavedEmailSuggestions(updated);
  }, []);

  const handleToggleRememberMe = useCallback(() => {
    setRememberMe((prev) => {
      const next = !prev;
      haptics.toggle(next);
      return next;
    });
  }, []);

  const handleNavigateForgotPassword = useCallback(() => {
    router.push('/(auth)/forgot-password');
  }, [router]);

  const handleNavigateSignup = useCallback(() => {
    router.push('/(auth)/signup');
  }, [router]);

  const handleLogin = async () => {
    if (isSubmittingRef.current || isLoading) return;

    // Field-level validation matching Web client
    const newFieldErrors: { email?: string; password?: string } = {};
    const trimmedEmail = email.trim();

    if (!trimmedEmail) {
      newFieldErrors.email = 'Email is required.';
    } else {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(trimmedEmail.toLowerCase())) {
        newFieldErrors.email = 'Enter a valid email address.';
      }
    }

    if (!password) {
      newFieldErrors.password = 'Password is required.';
    }

    if (Object.keys(newFieldErrors).length > 0) {
      haptics.reject();
      setFieldErrors(newFieldErrors);
      return;
    }

    setFieldErrors({});
    setAuthError(null);
    isSubmittingRef.current = true;
    setIsLoading(true);

    try {
      const result = await signIn(trimmedEmail, password, rememberMe);

      if (!result.success) {
        haptics.reject();
        const errorMsg = result.error || 'Invalid email or password.';
        setAuthError({ message: errorMsg, status: result.status });

        if (result.status === 'inactive') {
          toast('error', 'Account Deactivated', errorMsg);
        } else if (result.status === 'pending') {
          toast('info', 'Pending Approval', errorMsg);
        }
        return;
      }

      haptics.confirm();

      // Refresh local suggestions list
      const updatedSuggestions = await getSavedEmails();
      setSavedEmailSuggestions(updatedSuggestions);

      // Route based on profile completion status and canonical role
      if (!result.isProfileComplete) {
        router.replace('/(auth)/onboarding');
      } else {
        router.replace(getMobileRoleHomeRoute(result.role) as any);
      }
    } catch {
      haptics.reject();
      toast('error', 'Sign In Error', 'Sign in failed. Please try again.');
    } finally {
      isSubmittingRef.current = false;
      setIsLoading(false);
    }
  };

  const canvasBackground = isDark ? '#0a0a0a' : '#fafafa';
  const cardBackground = isDark ? '#171717' : '#ffffff';
  const cardBorder = isDark ? '#262626' : '#ebebeb';
  const primarySkyBlue = isDark ? '#0ea5e9' : '#0284c7';
  const showcaseBg = isDark ? '#111111' : '#ffffff';

  // Filter suggestion pills: show when email is empty or partially matches
  const visibleEmailSuggestions = savedEmailSuggestions.filter((s) => {
    if (!email.trim()) return true;
    return s.toLowerCase().includes(email.trim().toLowerCase()) && s.toLowerCase() !== email.trim().toLowerCase();
  });

  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        {
          backgroundColor: canvasBackground,
          flexDirection: isDesktop ? 'row' : 'column',
        },
      ]}
    >
      <StatusBar style={isDark ? 'light' : 'dark'} />

      {/* ============================================================
          Left: Visual & Industrial Fleet Showcase Panel (Desktop only >= 1024px)
          Exact parity with Web app login page
          ============================================================ */}
      {isDesktop && (
        <View
          style={[
            styles.desktopShowcasePanel,
            {
              width: showcaseWidth,
              backgroundColor: showcaseBg,
              borderRightColor: cardBorder,
            },
          ]}
        >
          {/* Atmospheric Brand Glow */}
          <View
            style={[
              styles.showcaseGlow,
              {
                backgroundColor: isDark
                  ? 'rgba(14, 165, 233, 0.12)'
                  : 'rgba(2, 132, 199, 0.08)',
              },
            ]}
          />

          {/* Top Brand Logo */}
          <View style={styles.showcaseLogoContainer}>
            <ReachLongLogo width={220} height={110} />
          </View>

          {/* Central Hero Stage: Title + Machinery Asset */}
          <View style={styles.showcaseHeroContent}>
            <View style={styles.showcaseHeadingBlock}>
              <Text
                variant="display"
                style={[
                  styles.showcaseTitle,
                  { color: isDark ? '#ffffff' : '#0f172a' },
                ]}
              >
                Manage your fleet.
              </Text>
              <Text
                variant="display"
                style={[styles.showcaseSubtitle, { color: primarySkyBlue }]}
              >
                Track every hour.
              </Text>
            </View>

            {/* Industrial Machinery Stage with Ground Pedestal */}
            <View style={styles.machineStageContainer}>
              <View
                style={[
                  styles.machinePedestalShadow,
                  {
                    backgroundColor: isDark
                      ? 'rgba(0, 0, 0, 0.85)'
                      : 'rgba(0, 0, 0, 0.16)',
                  },
                ]}
              />
              <Image
                source={loginPageImage}
                style={[
                  styles.machineImage,
                  {
                    maxHeight: Math.min(260, Math.max(160, height * 0.32)),
                  },
                ]}
                resizeMode="contain"
                accessible={true}
                accessibilityLabel="Reach International Aerial Boom Lift Fleet Equipment"
              />
            </View>
          </View>

          {/* Bottom subtle anchor spacer */}
          <View style={styles.showcaseBottomSpacer} />
        </View>
      )}

      {/* ============================================================
          Right: Dedicated Authentication Workspace (Responsive Mobile / Tablet / Desktop)
          ============================================================ */}
      <View style={[styles.mainWorkspace, { backgroundColor: canvasBackground }]}>
        <KeyboardAvoidingView
          enabled={Platform.OS === 'ios'}
          behavior="padding"
          style={styles.keyboardContainer}
        >
          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingHorizontal: isDesktop
                  ? 32
                  : isTablet
                    ? 32
                    : isTinyScreen
                      ? 12
                      : 16,
                paddingVertical: isShortScreen ? 14 : 24,
              },
            ]}
            keyboardShouldPersistTaps="handled"
          >
            {/* Top Spacer for vertical balance */}
            <View
              style={[
                styles.topSpacer,
                { height: isShortScreen ? 4 : isDesktop ? 16 : 12 },
              ]}
            />

            {/* Centered Floating Authentication Card */}
            <View style={styles.centerContainer}>
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: cardBackground,
                    borderColor: cardBorder,
                    maxWidth: isDesktop ? 460 : isTablet ? 480 : 420,
                    paddingHorizontal: isDesktop
                      ? 30
                      : isTablet
                        ? 32
                        : isTinyScreen
                          ? 16
                          : 20,
                    paddingTop: isShortScreen ? 20 : 26,
                    paddingBottom: isShortScreen ? 18 : 22,
                  },
                ]}
              >
                {/* Brand Logo Centered (Rendered on Mobile & Tablet; hidden on Desktop since left showcase panel displays it) */}
                {!isDesktop && (
                  <View style={styles.logoContainer}>
                    <ReachLongLogo
                      width={isTablet ? 184 : isTinyScreen ? 142 : 156}
                      height={isTablet ? 92 : isTinyScreen ? 71 : 78}
                    />
                  </View>
                )}

                {/* Card Title & Subtitle */}
                <Text
                  variant="title"
                  style={[
                    styles.title,
                    {
                      color: isDark ? '#ffffff' : '#0f172a',
                      marginBottom: 4,
                    },
                  ]}
                >
                  Welcome back
                </Text>
                <Text
                  variant="caption"
                  style={[
                    styles.subtitle,
                    {
                      color: isDark ? '#a1a1aa' : '#71717a',
                      marginBottom: isShortScreen ? 14 : 20,
                    },
                  ]}
                >
                  Sign in to access fleet operations &amp; shift logs
                </Text>

                {/* Form Controls */}
                <View style={[styles.form, { gap: isShortScreen ? 14 : 16 }]}>
                  {authError && (
                    <Alert
                      variant={authError.status === 'pending' ? 'info' : 'error'}
                      message={authError.message}
                      style={{ marginBottom: 2 }}
                    />
                  )}

                  {/* Email Address Field with Autofill & Suggestions */}
                  <View style={styles.inputWrapper}>
                    <Input
                      label="Email address"
                      required
                      placeholder="Enter your email"
                      value={email}
                      onChangeText={handleEmailChange}
                      onFocus={() => setIsEmailFocused(true)}
                      onBlur={() => setIsEmailFocused(false)}
                      autoCapitalize="none"
                      keyboardType="email-address"
                      autoComplete="email"
                      textContentType="emailAddress"
                      importantForAutofill="yes"
                      autoCorrect={false}
                      containerStyle={styles.noBottomMargin}
                      error={fieldErrors.email || (authError ? true : undefined)}
                      leftIcon={<Mail size={16} color={isDark ? '#a1a1aa' : '#71717a'} />}
                    />

                    {/* Non-sensitive Saved Email Autofill Suggestion Chips */}
                    {(isEmailFocused || !email) && visibleEmailSuggestions.length > 0 && (
                      <View style={styles.suggestionsContainer}>
                        <ScrollView
                          horizontal
                          contentContainerStyle={styles.suggestionsScroll}
                          keyboardShouldPersistTaps="handled"
                        >
                          {visibleEmailSuggestions.map((item) => (
                            <View
                              key={item}
                              style={[
                                styles.suggestionChip,
                                {
                                  backgroundColor: isDark ? '#0c4a6e' : '#e0f2fe',
                                  borderColor: isDark ? '#0284c7' : '#bae6fd',
                                },
                              ]}
                            >
                              <Pressable
                                variant="plain"
                                haptic="select"
                                style={styles.suggestionSelectPressable}
                                onPress={() => handleSelectEmailSuggestion(item)}
                                accessibilityRole="button"
                                accessibilityLabel={`Autofill ${item}`}
                              >
                                <Mail size={12} color={isDark ? '#38bdf8' : '#0284c7'} />
                                <Text
                                  variant="caption"
                                  style={[styles.suggestionText, { color: isDark ? '#ffffff' : '#0369a1' }]}
                                  numberOfLines={1}
                                >
                                  {item}
                                </Text>
                              </Pressable>
                              <Pressable
                                variant="plain"
                                haptic="tap"
                                style={styles.suggestionRemovePressable}
                                onPress={() => handleRemoveEmailSuggestion(item)}
                                accessibilityRole="button"
                                accessibilityLabel={`Remove ${item} suggestion`}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              >
                                <X size={11} color={isDark ? '#cbd5e1' : '#64748b'} />
                              </Pressable>
                            </View>
                          ))}
                        </ScrollView>
                      </View>
                    )}
                  </View>

                  {/* Password Field */}
                  <Input
                    label="Password"
                    required
                    placeholder="••••••••••••"
                    value={password}
                    onChangeText={handlePasswordChange}
                    isPassword
                    autoCapitalize="none"
                    autoComplete="current-password"
                    textContentType="password"
                    importantForAutofill="yes"
                    containerStyle={styles.noBottomMargin}
                    error={
                      fieldErrors.password ||
                      (authError?.message === 'Invalid email or password.' ? true : undefined)
                    }
                    leftIcon={<Lock size={16} color={isDark ? '#a1a1aa' : '#71717a'} />}
                  />

                  {/* Remember Me & Forgot Password Row */}
                  <View style={styles.optionsRow}>
                    <Pressable
                      variant="toggle"
                      haptic={false}
                      style={styles.rememberMeContainer}
                      onPress={handleToggleRememberMe}
                      hitSlopToMin48={true}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: rememberMe }}
                      accessibilityLabel="Remember me"
                    >
                      <View
                        style={[
                          styles.checkbox,
                          {
                            borderColor: rememberMe
                              ? primarySkyBlue
                              : isDark
                                ? '#3f3f46'
                                : '#cbd5e1',
                            backgroundColor: rememberMe
                              ? primarySkyBlue
                              : isDark
                                ? '#141414'
                                : '#ffffff',
                          },
                        ]}
                      >
                        {rememberMe && <Check size={12} color="#ffffff" strokeWidth={3} />}
                      </View>
                      <Text
                        variant="label"
                        style={[
                          styles.rememberMeText,
                          { color: isDark ? '#a1a1aa' : '#64748b' },
                        ]}
                      >
                        Remember me
                      </Text>
                    </Pressable>

                    <Pressable
                      variant="plain"
                      haptic="select"
                      hitSlopToMin48={true}
                      onPress={handleNavigateForgotPassword}
                    >
                      <Text
                        variant="label"
                        style={[styles.forgotPasswordText, { color: primarySkyBlue }]}
                      >
                        Forgot password?
                      </Text>
                    </Pressable>
                  </View>

                  {/* Sign In CTA Button */}
                  <Pressable
                    variant="buttonPrimary"
                    style={[
                      styles.signInButton,
                      {
                        backgroundColor: primarySkyBlue,
                        borderWidth: 1,
                        borderColor: isDark ? 'rgba(56, 189, 248, 0.35)' : 'rgba(2, 132, 199, 0.12)',
                      },
                      isLoading && styles.buttonDisabled,
                    ]}
                    onPress={handleLogin}
                    disabled={isLoading}
                    accessibilityRole="button"
                    accessibilityLabel="Sign in"
                  >
                    {isLoading ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <Text variant="heading" style={styles.signInButtonText}>
                        Sign in
                      </Text>
                    )}
                  </Pressable>
                </View>

                {/* Card Footer: Request Access */}
                <View
                  style={[
                    styles.cardFooter,
                    {
                      borderTopColor: isDark ? '#262626' : '#f1f5f9',
                      marginTop: isShortScreen ? 16 : 20,
                      paddingTop: isShortScreen ? 14 : 16,
                    },
                  ]}
                >
                  <Text
                    variant="label"
                    style={[
                      styles.cardFooterText,
                      { color: isDark ? '#a1a1aa' : '#64748b' },
                    ]}
                  >
                    Don&apos;t have access?
                  </Text>
                  <Pressable
                    variant="plain"
                    haptic="select"
                    hitSlopToMin48={true}
                    onPress={handleNavigateSignup}
                  >
                    <Text
                      variant="label"
                      style={[styles.requestAccessText, { color: primarySkyBlue }]}
                    >
                      Request access
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>

            {/* Bottom Screen Copyright Footer */}
            <View style={styles.screenFooter}>
              <Text
                variant="micro"
                style={[
                  styles.copyrightText,
                  { color: isDark ? '#737373' : '#888888' },
                ]}
              >
                &copy; {new Date().getFullYear()} REACH INTERNATIONAL. ALL RIGHTS RESERVED.
              </Text>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    height: '100%',
    width: '100%',
  },
  // Desktop Left Showcase Panel
  desktopShowcasePanel: {
    height: '100%',
    borderRightWidth: 1,
    paddingHorizontal: 40,
    paddingVertical: 32,
    justifyContent: 'space-between',
    position: 'relative',
    overflow: 'hidden',
    zIndex: 1,
  },
  showcaseGlow: {
    position: 'absolute',
    top: '25%',
    left: '10%',
    width: 360,
    height: 360,
    borderRadius: 180,
    opacity: 0.8,
    ...Platform.select({
      web: {
        filter: 'blur(50px)',
      },
      default: {},
    }),
  },
  showcaseLogoContainer: {
    alignItems: 'flex-start',
    zIndex: 2,
  },
  showcaseHeroContent: {
    alignItems: 'flex-start',
    justifyContent: 'center',
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    gap: 22,
    zIndex: 2,
    paddingVertical: 12,
  },
  showcaseHeadingBlock: {
    width: '100%',
    alignItems: 'flex-start',
    gap: 2,
  },
  showcaseTitle: {},
  showcaseSubtitle: {},
  machineStageContainer: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    paddingVertical: 10,
  },
  machinePedestalShadow: {
    position: 'absolute',
    bottom: 6,
    width: '85%',
    maxWidth: 320,
    height: 12,
    borderRadius: 9999,
    ...Platform.select({
      web: {
        filter: 'blur(4px)',
      },
      default: {
        opacity: 0.5,
      },
    }),
  },
  machineImage: {
    width: '100%',
    maxWidth: 340,
    aspectRatio: 1.5,
  },
  showcaseBottomSpacer: {
    height: 12,
  },
  // Main Workspace
  mainWorkspace: {
    flex: 1,
    height: '100%',
    position: 'relative',
  },
  keyboardContainer: {
    flex: 1,
    height: '100%',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    minHeight: '100%',
  },
  topSpacer: {
    height: 12,
  },
  centerContainer: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
    marginVertical: 12,
  },
  card: {
    width: '100%',
    borderRadius: 20,
    borderWidth: 1,
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.04,
        shadowRadius: 12,
      },
      android: {
        elevation: 1,
      },
      web: {
        boxShadow: '0 4px 12px -2px rgba(0, 0, 0, 0.05), 0 1px 3px rgba(0, 0, 0, 0.04)',
      } as any,
    }),
  },
  logoContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  title: {
    textAlign: 'left',
  },
  subtitle: {
    textAlign: 'left',
  },
  form: {
    width: '100%',
  },
  noBottomMargin: {
    marginBottom: 0,
  },
  inputWrapper: {
    width: '100%',
  },
  suggestionsContainer: {
    marginTop: 8,
    marginBottom: 0,
    width: '100%',
  },
  suggestionsScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  suggestionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 36,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 6,
  },
  suggestionSelectPressable: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  suggestionText: {
    maxWidth: 220,
  },
  suggestionRemovePressable: {
    padding: 2,
    marginLeft: 2,
  },
  optionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  rememberMeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rememberMeText: {},
  forgotPasswordText: {},
  signInButton: {
    height: 48,
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  buttonDisabled: {
    opacity: 0.65,
  },
  signInButtonText: {
    color: '#ffffff',
  },
  cardFooter: {
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  cardFooterText: {},
  requestAccessText: {},
  screenFooter: {
    width: '100%',
    paddingTop: 16,
    paddingBottom: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyrightText: {
    textAlign: 'center',
  },
});
