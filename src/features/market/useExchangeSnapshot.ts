import { useEffect, useRef, useState } from 'react';
import {
  fetchExchangeSpread,
  readCachedExchangeSpread,
  type MarketCrossExchangeResponse,
} from '../../infrastructure/api/institutionalQuantClient';

export function useExchangeSnapshot() {
  const [crossEx, setCrossEx] = useState<MarketCrossExchangeResponse | null>(() =>
    readCachedExchangeSpread()
  );
  const [loadingHealth, setLoadingHealth] = useState(false);

  const request = useRef(0);
  const refreshCrossExchange = async (force = false) => {
    const id = ++request.current;
    setLoadingHealth(true);
    try {
      const data = await fetchExchangeSpread(force);
      if (id === request.current) setCrossEx(data);
    } finally {
      if (id === request.current) setLoadingHealth(false);
    }
  };

  useEffect(() => {
    void refreshCrossExchange();
    const timer = window.setInterval(() => void refreshCrossExchange(), 60_000);
    return () => { request.current++; window.clearInterval(timer); };
  }, []);

  return { crossEx, loadingHealth, refreshCrossExchange };
}
