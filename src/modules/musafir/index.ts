import { lazy } from 'react';

export { MusafirErrorBoundary } from './components/MusafirErrorBoundary';
export { MusafirModeSwitch } from './components/MusafirModeSwitch';
export { MusafirWelcomeBanner } from './components/MusafirWelcomeBanner';
export { useMusafirTripMode } from './hooks/useMusafirTripMode';
export type { MusafirTripMode } from './types/musafir';

export const MusafirLazyScreen = lazy(() => import('./components/MusafirScreen'));
