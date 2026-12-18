/**
 * ReachInternational Mobile — WhatsNewController
 * Headless controller coordinating automated post-update announcement presentation.
 * Mounts in protected AppLayout and triggers WhatsNewSheet when an unacknowledged release is eligible.
 */

import React, { useState, useEffect, useRef } from 'react';
import { useRouter, type Href } from 'expo-router';
import { useWhatsNew, type ReleaseItem } from '../../lib/whats-new';
import { WhatsNewSheet } from './WhatsNewSheet';

export interface WhatsNewControllerProps {
  /**
   * If true (e.g. while NotificationPermissionModal is active),
   * suppresses display until the primary modal is dismissed.
   */
  suppress?: boolean;
}

export function WhatsNewController({ suppress = false }: WhatsNewControllerProps) {
  const router = useRouter();
  const { isEligible, activeRelease, acknowledge, getFilteredHighlights } = useWhatsNew();
  const [sheetVisible, setSheetVisible] = useState(false);
  const [renderedRelease, setRenderedRelease] = useState<ReleaseItem | null>(null);
  const clearReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isEligible && activeRelease && !suppress) {
      if (clearReleaseTimerRef.current) {
        clearTimeout(clearReleaseTimerRef.current);
        clearReleaseTimerRef.current = null;
      }
      setRenderedRelease(activeRelease);
      // Delay presentation slightly so initial dashboard mount and navigation transitions complete smoothly
      const timer = setTimeout(() => {
        setSheetVisible(true);
      }, 750);
      return () => clearTimeout(timer);
    }

    setSheetVisible(false);
    return undefined;
  }, [isEligible, activeRelease, suppress]);

  useEffect(() => {
    if (!sheetVisible && renderedRelease && !activeRelease) {
      // Allow Sheet's 220ms exit animation and Modal teardown to finish before unmounting
      clearReleaseTimerRef.current = setTimeout(() => {
        setRenderedRelease(null);
        clearReleaseTimerRef.current = null;
      }, 280);
      return () => {
        if (clearReleaseTimerRef.current) {
          clearTimeout(clearReleaseTimerRef.current);
          clearReleaseTimerRef.current = null;
        }
      };
    }
    return undefined;
  }, [sheetVisible, renderedRelease, activeRelease]);

  useEffect(() => {
    return () => {
      if (clearReleaseTimerRef.current) clearTimeout(clearReleaseTimerRef.current);
      if (navigateTimerRef.current) clearTimeout(navigateTimerRef.current);
    };
  }, []);

  const handleClose = async () => {
    setSheetVisible(false);
    await acknowledge();
  };

  const handleViewAllChanges = () => {
    setSheetVisible(false);
    void acknowledge();
    if (navigateTimerRef.current) {
      clearTimeout(navigateTimerRef.current);
    }
    navigateTimerRef.current = setTimeout(() => {
      navigateTimerRef.current = null;
      router.push('/settings/about/whats-new' as Href);
    }, 180);
  };

  const displayRelease = activeRelease ?? renderedRelease;
  if (!displayRelease) return null;

  return (
    <WhatsNewSheet
      visible={sheetVisible}
      onClose={handleClose}
      release={displayRelease}
      highlights={getFilteredHighlights(displayRelease)}
      onViewAllChanges={handleViewAllChanges}
      testID="automated-whats-new-sheet"
    />
  );
}
