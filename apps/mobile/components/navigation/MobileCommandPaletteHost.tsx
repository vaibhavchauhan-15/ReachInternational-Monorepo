/**
 * ReachInternational Mobile — Global Command Palette Host
 *
 * Mounted ONCE at the `(app)` shell root (`app/(app)/_layout.tsx`).
 * Keeps `<MobileCommandPalette />` completely unmounted until opened via `commandPaletteStore`
 * or `⌘K` / `Ctrl+K` (web), eliminating 53-item registry/filter computation on every screen mount.
 */

import React, { memo, useEffect } from 'react';
import { Platform } from 'react-native';
import { useAuth } from '../../lib/auth/useAuth';
import {
  closeCommandPalette,
  toggleCommandPalette,
  useIsCommandPaletteOpen,
} from '../../lib/navigation/commandPaletteStore';
import { MobileCommandPalette } from './MobileCommandPalette';

export const MobileCommandPaletteHost: React.FC = memo(function MobileCommandPaletteHost() {
  const isOpen = useIsCommandPaletteOpen();
  const { role } = useAuth();

  // Single global ⌘K / Ctrl+K shortcut listener on web
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggleCommandPalette();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  if (!isOpen) {
    return null;
  }

  return (
    <MobileCommandPalette
      isOpen={isOpen}
      onClose={closeCommandPalette}
      userRole={role || 'operator'}
    />
  );
});

export default MobileCommandPaletteHost;
