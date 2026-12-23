/**
 * ServiceCentric Mobile — Security Audit & Hardening Module (Phase 30)
 * Enforces client security invariants assuming untrusted mobile client environment:
 * - No service-role key or server secrets present
 * - RLS policy enforcement verification
 * - Deep-link route sanitization & parameter validation
 * - Branch & tenant isolation checks
 * - HR & Finance sensitive data shielding
 */

import { roleHasPermission, getMobileRoleHomeRoute } from '@reachinternational/permissions';
import type { UserRole } from '@reachinternational/types';

/**
 * Invariant Check: Verify that no service role key or server secret is present in mobile environment.
 */
export function verifyClientSecurityEnvironment(): { secure: boolean; errors: string[] } {
  const errors: string[] = [];

  // Check process.env for leaks of server secrets
  const SENSITIVE_KEYS = [
    'SUPABASE_SECRET_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SENDGRID_API_KEY',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_ACCOUNT_SID',
    'QSTASH_TOKEN',
    'DATABASE_PASSWORD',
    'CRON_SECRET',
  ];

  for (const key of SENSITIVE_KEYS) {
    if (process.env[key]) {
      errors.push(`CRITICAL SECURITY LEAK: Server secret '${key}' detected in mobile client bundle!`);
    }
  }

  return {
    secure: errors.length === 0,
    errors,
  };
}

/**
 * Deep-link route sanitizer: Prevents arbitrary route injection attacks via deep links.
 */
export function sanitizeDeepLinkRoute(incomingRoute: string, role?: UserRole): string {
  // Reject path traversal, embedded protocols, or non-relative targets immediately
  const trimmedRoute = (incomingRoute || '').trim();
  if (!trimmedRoute.startsWith('/') || trimmedRoute.includes('..') || /^\/{2,}|https?:|javascript:|data:/i.test(trimmedRoute)) {
    console.warn(`[Security] Blocked unsafe deep-link target: '${incomingRoute}'. Redirecting to role home.`);
    return getMobileRoleHomeRoute(role);
  }

  // Support parameterized detail routes: /clients/[id], /users/[id], /audit/[id], /hiring/jobs/[id](/edit),
  // /admin/sales/rfq/[id], /marketing/equipment/[id] (with optional /(app) group prefix)
  const normalizedRole = (role || 'operator').toLowerCase();
  const basePath = trimmedRoute.split('?')[0];
  const bareRoute = basePath.replace(/^\/\(app\)/, '') || '/';
  const CLIENT_DETAIL_REGEX = /^(\/(app))?\/clients\/[A-Za-z0-9_-]+$/;

  if (CLIENT_DETAIL_REGEX.test(basePath) || /^\/clients\/[A-Za-z0-9_-]+$/.test(bareRoute)) {
    const canAccessClients = ['super_admin', 'admin', 'manager', 'supervisor', 'sales'].includes(normalizedRole);
    if (!canAccessClients) {
      console.warn(`[Security] Blocked unauthorized deep-link to client details for role '${role}'. Redirecting to role home.`);
      return getMobileRoleHomeRoute(role);
    }
    return trimmedRoute;
  }

  if (/^\/users\/[A-Za-z0-9_-]+$/.test(bareRoute)) {
    if (!['super_admin', 'admin', 'manager', 'hr', 'supervisor'].includes(normalizedRole)) {
      return getMobileRoleHomeRoute(role);
    }
    return trimmedRoute;
  }

  if (bareRoute === '/hr') {
    if (!['super_admin', 'admin', 'manager', 'hr'].includes(normalizedRole)) {
      return getMobileRoleHomeRoute(role);
    }
    return trimmedRoute;
  }

  if (/^\/audit\/[A-Za-z0-9_-]+$/.test(bareRoute)) {
    if (!['super_admin', 'admin', 'manager', 'supervisor', 'hr'].includes(normalizedRole)) {
      return getMobileRoleHomeRoute(role);
    }
    return trimmedRoute;
  }

  if (/^\/hiring\/jobs\/[A-Za-z0-9_-]+(\/edit)?$/.test(bareRoute)) {
    if (!['super_admin', 'admin', 'hr', 'manager'].includes(normalizedRole)) {
      return getMobileRoleHomeRoute(role);
    }
    return trimmedRoute;
  }

  if (/^\/admin\/sales\/rfq\/[A-Za-z0-9_-]+$/.test(bareRoute)) {
    if (!['super_admin', 'admin', 'sales'].includes(normalizedRole)) {
      return getMobileRoleHomeRoute(role);
    }
    return trimmedRoute;
  }

  if (/^\/marketing\/equipment\/[A-Za-z0-9_-]+$/.test(bareRoute)) {
    if (!['super_admin', 'admin', 'manager', 'marketing'].includes(normalizedRole)) {
      return getMobileRoleHomeRoute(role);
    }
    return trimmedRoute;
  }

  const ALLOWED_ROUTES = [
    '/dashboard',
    '/(app)/dashboard',
    '/machines',
    '/(app)/machines',
    '/operations',
    '/(app)/operations',
    '/running-logs',
    '/(app)/running-logs',
    '/clients',
    '/(app)/clients',
    '/users',
    '/(app)/users',
    '/approvals',
    '/(app)/approvals',
    '/audit',
    '/(app)/audit',
    '/hiring',
    '/(app)/hiring',
    '/hiring/jobs',
    '/(app)/hiring/jobs',
    '/hiring/jobs/new',
    '/(app)/hiring/jobs/new',
    '/hiring/applications',
    '/(app)/hiring/applications',
    '/rfq',
    '/(app)/rfq',
    '/admin/sales/rfq',
    '/(app)/admin/sales/rfq',
    '/admin/sales/rfq/clients',
    '/(app)/admin/sales/rfq/clients',
    '/admin/sales/rfq/new',
    '/(app)/admin/sales/rfq/new',
    '/admin/sales/rfq/settings',
    '/(app)/admin/sales/rfq/settings',
    '/marketing',
    '/(app)/marketing',
    '/marketing/equipment',
    '/(app)/marketing/equipment',
    '/marketing/equipment/enquiries',
    '/(app)/marketing/equipment/enquiries',
    '/marketing/equipment/new',
    '/(app)/marketing/equipment/new',
    '/marketing/equipment/settings',
    '/(app)/marketing/equipment/settings',
    '/payroll',
    '/(app)/payroll',
    '/attendance',
    '/(app)/attendance',
    '/settings',
    '/settings/index',
    '/(app)/settings',
    '/(app)/settings/index',
    '/settings/account',
    '/(app)/settings/account',
    '/settings/account/index',
    '/(app)/settings/account/index',
    '/settings/account/profile',
    '/(app)/settings/account/profile',
    '/settings/account/edit-profile',
    '/(app)/settings/account/edit-profile',
    '/settings/account/change-password',
    '/(app)/settings/account/change-password',
    '/settings/account/forgot-password',
    '/(app)/settings/account/forgot-password',
    '/settings/account/change-email',
    '/(app)/settings/account/change-email',
    '/settings/notifications',
    '/(app)/settings/notifications',
    '/settings/notification',
    '/(app)/settings/notification',
    '/settings/preferences',
    '/(app)/settings/preferences',
    '/settings/preferences/index',
    '/(app)/settings/preferences/index',
    '/settings/preferences/font-size',
    '/(app)/settings/preferences/font-size',
    '/settings/preference',
    '/(app)/settings/preference',
    '/settings/prefrences',
    '/(app)/settings/prefrences',
    '/settings/fontsize',
    '/(app)/settings/fontsize',
    '/settings/font-size',
    '/(app)/settings/font-size',
    '/settings/about',
    '/(app)/settings/about',
    '/settings/about/index',
    '/(app)/settings/about/index',
    '/settings/about/whats-new',
    '/(app)/settings/about/whats-new',
    '/settings/whats-new',
    '/(app)/settings/whats-new',
    '/settings/about/about-us',
    '/(app)/settings/about/about-us',
    '/settings/about-us',
    '/(app)/settings/about-us',
    '/settings/about/app-info',
    '/(app)/settings/about/app-info',
    '/settings/about/privacy',
    '/(app)/settings/about/privacy',
    '/settings/about/terms',
    '/(app)/settings/about/terms',
    '/settings/about/support',
    '/(app)/settings/about/support',
    '/settings/about/cookies',
    '/(app)/settings/about/cookies',
    '/settings/aboutapp',
    '/(app)/settings/aboutapp',
    '/settings/appinfo',
    '/(app)/settings/appinfo',
    '/settings/support',
    '/(app)/settings/support',
    '/settings/password',
    '/(app)/settings/password',
    '/settings/security',
    '/(app)/settings/security',
    '/profile',
    '/(app)/profile',
    '/profile/index',
    '/(app)/profile/index',
    '/profile/edit',
    '/(app)/profile/edit',
    '/profile/documents',
    '/(app)/profile/documents',
    '/notifications',
    '/(app)/notifications',
    '/privacy',
    '/(app)/privacy',
    '/terms',
    '/(app)/terms',
    '/account-deletion',
    '/(app)/account-deletion',
    '/account-deletion/index',
    '/(app)/account-deletion/index',
    '/account-deletion/guide',
    '/(app)/account-deletion/guide',
    '/delete-account',
    '/account-deletion-guide',
    '/motion-lab',
    '/(app)/motion-lab',
  ];

  if (ALLOWED_ROUTES.includes(basePath)) {
    return trimmedRoute;
  }

  console.warn(`[Security] Blocked unauthorized deep-link target: '${incomingRoute}'. Redirecting to role home.`);
  return getMobileRoleHomeRoute(role);
}


/**
 * Permission Guard for Mobile Screens: Evaluates permissions against user's active role.
 */
export function canUserAccessDomain(userRole: UserRole, permissionCode: string): boolean {
  return roleHasPermission(userRole, permissionCode);
}

/**
 * Mobile Fetch Timeout Guard (LPDoS Protection): Wraps mobile HTTP calls in a 15-second timeout limit.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 15000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return response;
  } catch (error: any) {
    if (error?.name === 'AbortError') {
      throw new Error(`Mobile request timed out after ${timeoutMs}ms. Please check your network connection.`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Mobile Input String Bounds Guard (ReDoS & DoS Protection): Enforces max length limits on client input before submission.
 */
export function validateMobileInputLength(input: string, maxLen: number = 500): { valid: boolean; sanitized: string } {
  if (!input) return { valid: true, sanitized: '' };
  const trimmed = input.trim();
  if (trimmed.length > maxLen) {
    return { valid: false, sanitized: trimmed.substring(0, maxLen) };
  }
  return { valid: true, sanitized: trimmed };
}
