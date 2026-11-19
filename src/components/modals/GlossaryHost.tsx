import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  OPEN_GLOSSARY_EVENT,
  type OpenGlossaryEventDetail,
} from '../../lib/glossaryEvents';

const LazyMetricGlossaryDrawer = lazy(() =>
  import('./MetricGlossaryDrawer').then((m) => ({ default: m.MetricGlossaryDrawer }))
);

/**
 * Lightweight listener shell mounted once at App root so `MetricGlossaryDrawer`
 * and `metricGlossary.ts` remain 0 bytes in the initial `/` JS bundle until opened.
 */
export const GlossaryHost: React.FC = () => {
  const [mounted, setMounted] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [focusedMetricId, setFocusedMetricId] = useState<string | null>(null);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<OpenGlossaryEventDetail>).detail;
      setMounted(true);
      setFocusedMetricId(detail?.metricId ?? null);
      setIsOpen(true);
    };
    window.addEventListener(OPEN_GLOSSARY_EVENT, handler);
    return () => window.removeEventListener(OPEN_GLOSSARY_EVENT, handler);
  }, []);

  if (!mounted) return null;

  return (
    <Suspense fallback={null}>
      <LazyMetricGlossaryDrawer
        isOpen={isOpen}
        focusedMetricId={focusedMetricId}
        onClose={() => setIsOpen(false)}
      />
    </Suspense>
  );
};
