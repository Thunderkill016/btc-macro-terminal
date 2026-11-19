import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useTerminalStore } from '../store/useTerminalStore';

const LazyAiCommandDrawer = lazy(() =>
  import('./layout/AiCommandDrawer').then((m) => ({ default: m.AiCommandDrawer }))
);

/**
 * Lightweight Cmd+K / Ctrl+K listener shell that keeps the heavy AI Copilot,
 * Econometric Hypothesis Lab tools, and Command Drawer (~160 kB) completely out of
 * the critical initial `/` JS bundle until the user opens the drawer or requests AI.
 */
export const CommandPalette: React.FC = () => {
  const isOpen = useTerminalStore((s) => s.commandPaletteOpen);
  const setIsOpen = useTerminalStore((s) => s.setCommandPaletteOpen);
  const aiPendingPrompt = useTerminalStore((s) => s.aiPendingPrompt);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (isOpen || aiPendingPrompt) {
      setMounted(true);
    }
  }, [isOpen, aiPendingPrompt]);

  useEffect(() => {
    if (mounted) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setMounted(true);
        setIsOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mounted, setIsOpen]);

  if (!mounted) return null;

  return (
    <Suspense fallback={null}>
      <LazyAiCommandDrawer />
    </Suspense>
  );
};
