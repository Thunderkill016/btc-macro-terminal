// Compare actual labels rendered by the two SPA routes in this tab. Never upload browser state.
(() => {
  const panel = document.getElementById('gate-parity');
  const result = document.getElementById('gate-result');
  const detail = document.getElementById('gate-detail');
  function check() {
    const {snapshot, expected, api, cutoff} = panel.dataset;
    const now = Date.now();
    function read(route) {
      try {
        const entry = JSON.parse(sessionStorage.getItem('btc.gate.' + route));
        if (snapshot && entry?.id === snapshot && Number.isFinite(entry.at) && entry.at <= now
            && entry.at >= Number(snapshot.slice(3)) && /^\d+\.\d{2}×$/.test(entry.text)) return entry.text;
      } catch { /* blocked or unreadable storage */ }
      return null;
    }
    const a = read('overview'), b = read('quant');
    const ready = expected && now <= Number(cutoff) && api !== 'null';
    const mismatch = ready && (api === 'false' || [a,b].some(v => v && v !== expected + '×'));
    const pass = ready && !mismatch && a && b;
    result.textContent = pass ? 'PASS' : mismatch ? 'MISMATCH' : 'CHECK';
    result.className = pass ? 'ok' : 'warn';
    detail.textContent = !ready ? 'Thiếu bản chụp hiện hành hoặc hệ số API.'
      : 'Tổng quan ' + (a || 'chưa đối chiếu') + ' · Quant ' + (b || 'chưa đối chiếu')
        + (api === 'false' ? ' · API lệch' : '') + ' · ' + snapshot
        + (!a || !b ? ' · Mở cả hai trang trong cùng thẻ rồi quay lại đây.' : '');
  }
  check();
  window.addEventListener('pageshow',check);
  window.setInterval(check,15000);
})();
