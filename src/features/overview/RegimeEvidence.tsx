import { useState } from 'react';
import results from './regimeAudit.json';

export function RegimeEvidence({ vi }: { vi: boolean }) {
  const [selected, setSelected] = useState(0);
  const row = results[selected];
  const locale = vi ? 'vi-VN' : 'en-US';
  const score = (v: number) => v.toLocaleString(locale, { minimumFractionDigits: 5, maximumFractionDigits: 5 });
  const models = [
    [vi ? 'Mốc cố định 50%' : 'Constant 50%', .25],
    [vi ? 'C · Định giá' : 'C · Valuation', row.c],
    [vi ? 'D · Định giá và thanh khoản' : 'D · Valuation and liquidity', row.d],
    [vi ? 'E · Trạng thái và phái sinh' : 'E · Regime and derivatives', row.e],
    [vi ? 'R · Chỉ trạng thái' : 'R · Regime only', row.r],
    [vi ? 'U · Tần suất tăng' : 'U · Historical up rate', row.u],
  ] as const;
  return (
    <section data-testid="regime-evidence" className="space-y-3">
      <h3 className="font-bold text-sm text-[var(--text-primary)]">
        {vi ? 'Trạng thái thị trường và phái sinh' : 'Market regimes and derivatives'}
      </h3>
      <p>{vi ? 'Kiểm định lịch sử xác suất BTC/USD tăng sau kỳ đã chọn. Không dùng cho quyết định giao dịch.' :
        'Historical probability of BTC/USD rising over the selected horizon. Excluded from trading decisions.'}</p>
      <div role="group" aria-label={vi ? 'Kỳ dự báo' : 'Forecast horizon'} className="grid grid-cols-3 gap-1 rounded-xl p-1 bg-[var(--bg-elevated)]">
        {results.map(({h}, i) => (
          <button type="button" key={h} aria-pressed={i === selected} onClick={() => setSelected(i)}
            className={'rounded-lg min-h-10 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ' +
              (i === selected ? 'bg-blue-600 text-white' : 'hover:underline')}>
            {h}{vi ? ' ngày' : ' days'}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="space-y-3">
        <p>{row.first} – {row.last} · {row.n.toLocaleString(locale)} {vi ? 'dự báo' : 'forecasts'} · {row.disjoint} {vi ? 'kỳ không chồng lấn' : 'non-overlapping windows'}</p>
        <table className="w-full text-left tabular-nums">
          <caption className="text-left pb-2">{vi ? 'Brier càng thấp, sai số xác suất càng nhỏ.' : 'Lower Brier scores mean smaller probability errors.'}</caption>
          <thead><tr><th scope="col">{vi ? 'Phương pháp' : 'Method'}</th><th scope="col" className="text-right">Brier</th></tr></thead>
          <tbody>{models.map(([label, value]) => (
            <tr key={label} className="border-t border-[var(--border-card)] text-[var(--text-primary)]">
              <th scope="row" className="py-1.5 pr-2 font-medium">{label}</th>
              <td className="text-right font-semibold">{score(value)}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="border-l-2 border-amber-500 pl-3">
          {row.e < .25
            ? vi ? 'E có sai số thấp hơn mốc 50%, nhưng cao hơn tần suất tăng lịch sử.' : 'E beats the 50% benchmark but trails the historical up rate.'
            : vi ? 'E có sai số cao hơn cả mốc 50% và tần suất tăng lịch sử.' : 'E trails both 50% and the historical up rate.'}
          {' '}{row.ci
            ? (vi ? 'Khoảng 95% của chênh lệch Brier E trừ mốc 50%' : '95% interval for E minus 50% Brier loss') +
              ' [' + row.ci.map(score).join(' / ') + '].'
            : vi ? 'Dưới 10 kỳ rời, chưa ước lượng khoảng 95%.' : 'Fewer than 10 non-overlapping windows. No 95% interval.'}
        </p>
      </div>
      <details>
        <summary className="cursor-pointer font-semibold py-2 text-blue-700 dark:text-blue-300">{vi ? 'Phương pháp, nguồn và giới hạn' : 'Method, sources and limits'}</summary>
        <div className="space-y-2">
          <p>{vi ? 'Sáu trạng thái kết hợp hướng giá so với MA200 và giá 90 ngày trước với biến động 30/90 ngày. E xét thêm funding 7 ngày, DVOL so với biến động thực hiện, chênh giá futures quý và thay đổi hợp đồng mở 7 ngày.' :
            'Six states combine price versus the 200-day average and the 90-day price change with 30/90-day volatility. E adds weekly funding, DVOL versus realized volatility, quarterly futures basis and weekly open interest changes.'}</p>
          <p>{vi ? 'Giả định dữ liệu phái sinh trễ 2 ngày. Mỗi dự báo chỉ học từ kết quả đã biết trước ngày dự báo. Chấm cùng ngày với ít nhất 365 kết quả đủ dữ liệu. U dùng lịch sử giá dài hơn. Lịch sử có thể được sửa và đã dùng trong nghiên cứu trước.' :
            'Assumed derivatives lag of two days. Training uses only earlier matured labels. Comparisons require 365 complete labels and identical scoring dates. U uses longer price history. Historical data may be revised and were used in previous research.'}</p>
          <p>Coin Metrics PriceUSD · {vi ? 'Đối soát đến' : 'Settled through'} {row.until} UTC · Deribit · Bybit BTCUSD</p>
          <p>C/D · BGeometrics · Fed H.6 · DefiLlama · <a className="underline" href="https://alternative.me/crypto/fear-and-greed-index/">Alternative.me</a> · <a className="underline" href="https://bitview.space/dev/">Bitview</a> ({vi ? 'dữ liệu đã biến đổi' : 'modified data'}, <a className="underline" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>)</p>
        </div>
      </details>
    </section>
  );
}
