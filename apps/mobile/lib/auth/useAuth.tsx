/**
 * ServiceCentric Mobile — Auth Provider & useAuth Hook
 * React Context managing session, user role, branch scope, permission checks,
 * persistent session hydration, and atomic sign-in lifecycle.
 *
 * SECURITY & SESSION PERSISTENCE INVARIANTS:
 * 1. Hardware Keystore Session Authority: Supabase Session restored exclusively from SecureStore.
 * 2. Cached Profile as UI Hint Only: Cached profile NEVER establishes authentication or authorizes routes.
 *    isLoading remains true until the Supabase session is verified.
 * 3. User Enumeration Defense: Failed password checks return generic errors. Status checks (inactive/pending)
 *    are evaluated only after cryptographic password authentication succeeds.
 * 4. Stored Tokens Purged on Logout: Sign out purges SecureStore tokens, query cache, and cached profile.
 * 5. Robust Timeout & Lifecycle Handling: Timeout timers are safely cleared, double-submit locks guaranteed reset.
 */

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../supabase';
import { queryClient } from '../queryClient';
import { offlineQueueManager } from '../offline';
import type { Session, User } from '@supabase/supabase-js';
import type { UserRole } from '@reachinternational/types';
import { roleHasPermission, hasAnyPermission, type PermissionCode } from '@reachinternational/permissions';
import { setRememberedEmail } from './savedEmails';
import { mapAuthError, formatAccountStatusNotice } from './authErrors';

export interface SignInResult {
  success: boolean;
  role?: UserRole | null;
  isProfileComplete?: boolean;
  error?: string;
  status?: string;
}

export interface AuthContextType {
  session: Session | null;
  user: User | null;
  role: UserRole | null;
  isLoading: boolean;
  isProfileComplete: boolean;
  userProfile: any | null;
  can: (permission: PermissionCode) => boolean;
  canAny: (permissions: PermissionCode[]) => boolean;
  signIn: (email: string, password: string, rememberMe?: boolean) => Promise<SignInResult>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  role: null,
  isLoading: true,
  isProfileComplete: true,
  userProfile: null,
  can: () => false,
  canAny: () => false,
  signIn: async () => ({ success: false, error: 'Auth not initialized' }),
  signOut: async () => {},
  refreshSession: async () => {},
});

const PROFILE_CACHE_PREFIX = '@reach_cached_profile_v1_';

/** How long a synced profile stays authoritative before a background re-read. */
const PROFILE_SYNC_TTL_MS = 1000 * 60 * 5;

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<UserRole | null>(null);
  const [isProfileComplete, setIsProfileComplete] = useState<boolean>(true);
  const [userProfile, setUserProfile] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // In-flight sync deduplication & throttle state
  const syncPromiseRef = useRef<Promise<any> | null>(null);
  const syncingUserIdRef = useRef<string | null>(null);
  const lastSyncTimestampRef = useRef<number>(0);
  const lastSyncUserIdRef = useRef<string | null>(null);
  const currentUserIdRef = useRef<string | null>(null);
  const isSigningInRef = useRef<boolean>(false);

  /**
   * Read cached profile as an initial UI hint ONLY if a valid Supabase session exists.
   * NEVER bypasses authentication or sets authenticated session independently.
   */
  const loadCachedProfileHint = async (userId: string) => {
    try {
      const raw = await AsyncStorage.getItem(`${PROFILE_CACHE_PREFIX}${userId}`);
      if (!raw) return false;
      const cached = JSON.parse(raw);
      if (cached?.role) {
        const sanitizedHint = cached.userProfile
          ? {
              id: cached.userProfile.id ?? userId,
              full_name: cached.userProfile.full_name ?? null,
              role: cached.userProfile.role ?? cached.role,
              status: cached.userProfile.status ?? 'active',
              complete_profile: cached.userProfile.complete_profile ?? cached.isProfileComplete,
            }
          : null;
        // Rewrite legacy cache entries containing statutory/financial PII immediately
        if (
          cached.userProfile &&
          ('aadhaar_number' in cached.userProfile ||
            'license_number' in cached.userProfile ||
            'monthly_salary' in cached.userProfile ||
            'street' in cached.userProfile ||
            'phone' in cached.userProfile)
        ) {
          persistUserProfileCache(userId, sanitizedHint || { id: userId, role: cached.role }, cached.isProfileComplete ?? true).catch(() => {});
        }
        setRole((current) => current || (cached.role as UserRole));
        setIsProfileComplete(cached.isProfileComplete ?? true);
        if (sanitizedHint) {
          setUserProfile((current: any) => current || sanitizedHint);
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  /**
   * Save minimal non-sensitive profile routing hint into cache for smooth subsequent loads.
   * Statutory & financial PII (Aadhaar, licence, salary, phone, address) NEVER touch AsyncStorage.
   */
  const persistUserProfileCache = async (userId: string, data: any, complete: boolean) => {
    try {
      const safeHint = {
        id: data?.id ?? userId,
        full_name: data?.full_name ?? null,
        role: data?.role ?? null,
        status: data?.status ?? null,
        complete_profile: data?.complete_profile ?? complete,
      };
      await AsyncStorage.setItem(
        `${PROFILE_CACHE_PREFIX}${userId}`,
        JSON.stringify({
          role: safeHint.role,
          isProfileComplete: complete,
          userProfile: safeHint,
          cachedAt: Date.now(),
        })
      );
    } catch {
      // Non-fatal
    }
  };

  const revokeUnusableSession = async (
    userId: string,
    status: 'inactive' | 'pending' | 'profile_not_found',
    errorMsg: string
  ) => {
    await supabase.auth.signOut();
    AsyncStorage.removeItem(`${PROFILE_CACHE_PREFIX}${userId}`).catch(() => {});
    lastSyncUserIdRef.current = null;
    lastSyncTimestampRef.current = 0;
    setSession(null);
    setUser(null);
    setRole(null);
    setIsProfileComplete(true);
    setUserProfile(null);
    return { status, error: errorMsg };
  };

  /**
   * Authoritative profile verification from database with in-flight deduplication.
   * If user status is inactive or pending, immediately revokes the session.
   */
  const syncUserProfile = async (currentSession: Session | null, forceFresh = false): Promise<any> => {
    if (!currentSession?.user) {
      setRole(null);
      setIsProfileComplete(true);
      setUserProfile(null);
      setIsLoading(false);
      return null;
    }

    const userId = currentSession.user.id;
    const now = Date.now();

 // In-flight dedupe: reuse the pending promise for the same user.
 if (!forceFresh && syncingUserIdRef.current === userId && syncPromiseRef.current) {
 return syncPromiseRef.current;
 }

 // TTL gate: a profile synced less than 5 minutes ago is authoritative enough for a token
 // refresh or a foreground resume. TOKEN_REFRESHED fires on every token rotation, which
 // previously re-read the users table each time.
 if (
 !forceFresh &&
 lastSyncUserIdRef.current === userId &&
 now - lastSyncTimestampRef.current < PROFILE_SYNC_TTL_MS
 ) {
 return { role: role ?? undefined, skipped: true };
 }

    // Load UI hint for perceived responsiveness while authoritative check runs
    loadCachedProfileHint(userId);

    const task = (async () => {
      syncingUserIdRef.current = userId;

      try {
        const { data, error } = await supabase
          .from('users')
          .select('id, full_name, phone, role, status, complete_profile, shift_start_time, shift_end_time, city, district, state, state_id, street, aadhaar_number, license_number, monthly_salary')
          .eq('id', userId)
          .single();

        if (error?.code === 'PGRST116' || (!error && !data)) {
          // Confirmed missing public.users row: fail closed just like Web
          return revokeUnusableSession(
            userId,
            'profile_not_found',
            'Profile not found. Contact administrator.'
          );
        }

        if (error || !data) {
          // Offline / transient network error: preserve verified SecureStore session & local profile hint
          return { error, role: role ?? undefined };
        }

        // Authoritative Account Status Check
        if (data.status === 'inactive' || data.status === 'pending') {
          return revokeUnusableSession(userId, data.status, `Account is ${data.status}`);
        }
        if (data.status !== 'active') {
          return revokeUnusableSession(userId, 'inactive', `Account is ${data.status}`);
        }

        const userRole = data.role as UserRole;
        const profileObj = {
          ...data,
          address: data.street || null,
        };

        let complete = true;
        if (data.complete_profile === true || data.complete_profile === 'yes') {
          complete = true;
        } else {
          const hasName = Boolean(data.full_name && data.full_name.trim().length >= 2);
          const hasPhone = Boolean(data.phone && data.phone.trim().replace(/\D/g, '').length >= 10);
          const hasRole = Boolean(data.role);
          const hasShift = Boolean(data.shift_start_time && data.shift_end_time);
          const hasLocation = Boolean(data.city && data.district && data.state);
          const hasAddress = Boolean(data.street && data.street.trim());
          const hasAadhaar = Boolean(data.aadhaar_number && data.aadhaar_number.replace(/\D/g, '').length === 12);
          complete = hasName && hasPhone && hasRole && hasShift && hasLocation && hasAddress && hasAadhaar;
        }

        setRole(userRole);
        setUserProfile(profileObj);
        setIsProfileComplete(complete);

        // Update persistent cache hint and record successful sync user for TOKEN_REFRESHED TTL gate
        persistUserProfileCache(userId, profileObj, complete);
        lastSyncUserIdRef.current = userId;
        lastSyncTimestampRef.current = Date.now();

        return { role: userRole, isProfileComplete: complete, userProfile: profileObj };
      } catch (err) {
        return { error: err, role: role ?? undefined };
      } finally {
        setIsLoading(false);
        syncPromiseRef.current = null;
      }
    })();

    syncPromiseRef.current = task;
    return task;
  };

  /**
   * Listen to Supabase Auth lifecycle.
   * Session is exclusively authorized by Supabase Auth (SecureStore tokens).
   */
  useEffect(() => {
    let isMounted = true;

    // 1. Authoritative Initial Session Restoration from SecureStore
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!isMounted) return;
      if (session) {
        currentUserIdRef.current = session.user.id;
        setSession(session);
        setUser(session.user);
        syncUserProfile(session);
      } else {
        // No valid session stored; unauthenticated
        currentUserIdRef.current = null;
        setSession(null);
        setUser(null);
        setRole(null);
        setUserProfile(null);
        setIsLoading(false);
      }
    }).catch(() => {
      if (isMounted) {
        currentUserIdRef.current = null;
        setSession(null);
        setUser(null);
        setRole(null);
        setUserProfile(null);
        setIsLoading(false);
      }
    });

    // 2. Auth State Change Listener (handles login, logout, token refresh)
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, newSession) => {
      if (!isMounted) return;

      if (event === 'SIGNED_OUT' || !newSession) {
        const activeUid = currentUserIdRef.current;
        currentUserIdRef.current = null;
        syncingUserIdRef.current = null;
        lastSyncUserIdRef.current = null;
        lastSyncTimestampRef.current = 0;
        if (activeUid) {
          AsyncStorage.removeItem(`${PROFILE_CACHE_PREFIX}${activeUid}`).catch(() => {});
        }
        try {
          queryClient.clear();
          const { clearPersistedCache } = await import('../optimistic/persist');
          await clearPersistedCache();
        } catch {
          // Best-effort cleanup
        }
        setSession(null);
        setUser(null);
        setRole(null);
        setIsProfileComplete(true);
        setUserProfile(null);
        setIsLoading(false);
        return;
      }

      currentUserIdRef.current = newSession.user.id;
      setSession(newSession);
      setUser(newSession.user);

 // INITIAL_SESSION is intentionally absent: the getSession() bootstrap above already synced.
 // TOKEN_REFRESHED still syncs but is TTL-gated inside syncUserProfile, so an hourly token
 // rotation no longer costs a users-table read.
 if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
 syncUserProfile(newSession, true);
 } else if (event === 'TOKEN_REFRESHED') {
 syncUserProfile(newSession);
 }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  /**
   * Atomic sign-in method:
   * - Double-submission mutex lock (guaranteed reset in finally block)
   * - 15-second timeout protection with safe timer cleanup
   * - User enumeration defense: generic message on failed credentials
   * - Post-authentication account status evaluation (inactive/pending)
   * - Saves non-sensitive email suggestions
   */
  const signIn = async (email: string, password: string, rememberMe = false): Promise<SignInResult> => {
    if (isSigningInRef.current) {
      return { success: false, error: 'Sign in already in progress' };
    }

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !password) {
      return { success: false, error: 'Email and password are required.' };
    }

    isSigningInRef.current = true;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      // 15-second timeout protection with explicit cleanup
      const timeoutPromise = new Promise<{ data: any; error: any }>((_, reject) => {
        timeoutTimer = setTimeout(() => {
          reject(new Error('Connection timed out. Check your connection.'));
        }, 15000);
      });

      const authPromise = supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      const { data, error } = await Promise.race([authPromise, timeoutPromise]);

      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
      }

      if (error) {
        // Enforce user enumeration defense: generic invalid credentials error
        const mapped = mapAuthError(error);
        return { success: false, error: mapped.message };
      }

      if (!data?.session || !data.user) {
        return { success: false, error: 'Unable to start session. Please try again.' };
      }

      // Cryptographic identity established; set session
      currentUserIdRef.current = data.user.id;
      setSession(data.session);
      setUser(data.user);

      // Now authoritatively verify account status from database
      const syncResult = await syncUserProfile(data.session, true);

      if (syncResult?.status === 'profile_not_found') {
        return {
          success: false,
          status: 'profile_not_found',
          error: syncResult.error || 'Profile not found. Contact administrator.',
        };
      }

      if (syncResult?.status === 'inactive' || syncResult?.status === 'pending') {
        const statusNotice = formatAccountStatusNotice(syncResult.status);
        return {
          success: false,
          status: syncResult.status,
          error: statusNotice.message,
        };
      }

      // Update remembered email and suggestion history (email string only; no passwords)
      await setRememberedEmail(trimmedEmail, rememberMe);

      return {
        success: true,
        role: syncResult?.role || null,
        isProfileComplete: syncResult?.isProfileComplete ?? true,
      };
    } catch (err: unknown) {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
      }
      const mapped = mapAuthError(err);
      return { success: false, error: mapped.message };
    } finally {
      // Guaranteed lock release: prevents permanent loading states
      isSigningInRef.current = false;
    }
  };

  const can = (permission: PermissionCode): boolean => {
    if (!role) return false;
    return roleHasPermission(role, permission);
  };

  const canAny = (permissions: PermissionCode[]): boolean => {
    if (!role) return false;
    return hasAnyPermission(role, permissions);
  };

  const signOut = async (): Promise<void> => {
    const activeUid = currentUserIdRef.current || user?.id;
    currentUserIdRef.current = null;

    try {
      queryClient.clear();
    } catch (err) {
      console.warn('[useAuth] Error clearing in-memory query cache on signout:', err);
    }

    try {
      const { clearPersistedCache } = await import('../optimistic/persist');
      await clearPersistedCache();
    } catch (err) {
      console.warn('[useAuth] Error purging persisted cache on signout:', err);
    }

    try {
      await offlineQueueManager.clearQueue();
    } catch (err) {
      console.warn('[useAuth] Error clearing offline mutation queue on signout:', err);
    }

    if (activeUid) {
      AsyncStorage.removeItem(`${PROFILE_CACHE_PREFIX}${activeUid}`).catch(() => {});
    }
    if (user?.id) {
      AsyncStorage.removeItem(`${PROFILE_CACHE_PREFIX}${user.id}`).catch(() => {});
    }

    try {
      const { unregisterPushNotifications } = await import('../notifications/registerPush');
      await unregisterPushNotifications();
    } catch (err) {
      console.warn('[useAuth] Error unregistering push notifications on signout:', err);
    }

    setSession(null);
    setUser(null);
    setRole(null);
    setIsProfileComplete(true);
    setUserProfile(null);

    await supabase.auth.signOut();
  };

  const refreshSession = async (): Promise<void> => {
    const { data: { session } } = await supabase.auth.getSession();
    currentUserIdRef.current = session?.user?.id ?? null;
    setSession(session);
    setUser(session?.user ?? null);
    await syncUserProfile(session, true);
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        role,
        isLoading,
        isProfileComplete,
        userProfile,
        can,
        canAny,
        signIn,
        signOut,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => useContext(AuthContext);
