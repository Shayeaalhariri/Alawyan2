import { useCallback, useState } from 'react';
import {
  persistBannerDismissed,
  persistTripModeMeta,
  readStoredBannerDismissed,
  readStoredTripMode,
} from '../storage/musafirDb';
import type { MusafirTripMode } from '../types/musafir';

export function useMusafirTripMode() {
  const [tripMode, setTripModeState] = useState<MusafirTripMode>(() => readStoredTripMode());
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() => readStoredBannerDismissed());

  const setTripMode = useCallback((nextMode: MusafirTripMode) => {
    setTripModeState(nextMode);
    void persistTripModeMeta(nextMode);
  }, []);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    persistBannerDismissed();
  }, []);

  return {
    tripMode,
    setTripMode,
    bannerDismissed,
    dismissBanner,
  };
}
