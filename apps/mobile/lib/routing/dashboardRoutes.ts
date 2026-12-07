/**
 * Dashboard navigation helper.
 *
 * Dashboard payloads carry web routes (for example `/operations?tab=entry`). This module is the
 * single place that converts one into an Expo Router href: route groups are stripped and the
 * string is narrowed to `Href` ONCE, so no dashboard component needs an `as any` cast.
 */
import type { Href } from 'expo-router';

export function toHref(route: string): Href {
  return route.replace(/^\/\(app\)/, '') as Href;
}
