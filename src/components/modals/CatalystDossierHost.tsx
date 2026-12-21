import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { RealNewsItem } from '../../infrastructure/api/realDataService';
import { OPEN_CATALYST_EVENT } from '../../lib/catalystEvents';

const LazyCatalystAnalysisDrawer = lazy(() =>
  import('./CatalystAnalysisDrawer').then((m) => ({ default: m.CatalystAnalysisDrawer }))
);

export const CatalystDossierHost: React.FC = () => {
  const [selectedItem, setSelectedItem] = useState<RealNewsItem | null>(null);

  useEffect(() => {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<RealNewsItem>;
      if (custom.detail) {
        setSelectedItem(custom.detail);
      }
    };
    window.addEventListener(OPEN_CATALYST_EVENT, handler);
    return () => window.removeEventListener(OPEN_CATALYST_EVENT, handler);
  }, []);

  if (!selectedItem) return null;

  return (
    <Suspense fallback={null}>
      <LazyCatalystAnalysisDrawer item={selectedItem} onClose={() => setSelectedItem(null)} />
    </Suspense>
  );
};
