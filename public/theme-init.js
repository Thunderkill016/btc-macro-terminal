(() => {
  try {
    const key = 'btc_terminal_theme_v1';
    const stored = localStorage.getItem(key);
    const meta = document.querySelector('meta[name="color-scheme"]');
    const systemDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;

    // Light Institutional default unless user explicitly chooses 'dark' or 'system'
    const effectiveMeta =
      stored === 'dark' ? 'dark' : stored === 'system' ? 'light dark' : 'light';
    if (meta) {
      meta.setAttribute('content', effectiveMeta);
    }

    const resolvedDark =
      stored === 'dark' ? true : stored === 'system' ? systemDark : false;
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedDark);
    root.classList.toggle('light', !resolvedDark);
    root.setAttribute('data-theme', resolvedDark ? 'dark' : 'light');

    const ssrEl = document.getElementById('btc-ssr-snapshot');
    if (ssrEl && ssrEl.textContent) {
      const parsed = JSON.parse(ssrEl.textContent);
      if (parsed && typeof parsed.price === 'number' && parsed.price > 1000) {
        window.__BTC_INITIAL_SNAPSHOT__ = parsed;
      }
    }

    const gf = document.getElementById('google-fonts-css');
    if (gf) {
      if (gf.sheet) {
        gf.media = 'all';
      } else {
        gf.addEventListener(
          'load',
          () => {
            gf.media = 'all';
          },
          { once: true }
        );
      }
    }
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
})();
