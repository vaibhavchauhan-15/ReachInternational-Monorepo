"use client";

import { useCallback, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { buildMonitorHref, type MonitorUrlState } from "./monitor-state";

export interface MonitorWriteOptions {
  /** Use `replace` for transient typing / filter tweaks so Back stays meaningful. */
  replace?: boolean;
  scroll?: boolean;
}

/**
 * The ONE URL writer for the shift monitor. Every date / filter / sort / page change
 * funnels through `write`, so React state is never allowed to shadow the URL.
 * Navigation runs inside `useTransition`, giving an immediate pending state while
 * the RSC payload streams in.
 */
export function useMonitorUrlWriter(current: MonitorUrlState) {
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();

  const write = useCallback(
    (patch: Partial<MonitorUrlState>, options: MonitorWriteOptions = {}) => {
      const keys = Object.keys(patch) as Array<keyof MonitorUrlState>;
      const changed = keys.some((key) => patch[key] !== current[key]);
      if (!changed) return;

      const href = buildMonitorHref(pathname, current, patch);
      const navigate = options.replace ? router.replace : router.push;

      startTransition(() => {
        navigate(href, { scroll: options.scroll ?? false });
      });
    },
    [current, pathname, router]
  );

  return { write, isPending };
}
