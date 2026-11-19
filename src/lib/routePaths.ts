import { ActiveTab, Locale } from '../types';

export type NavGroupId = 'market_action' | 'quant_risk' | 'portfolio_system';

export interface RouteDefinition {
  tab: ActiveTab;
  path: string;
  group: NavGroupId;
  labelVi: string;
  labelEn: string;
  shortLabelVi: string;
  shortLabelEn: string;
  titleVi: string;
  titleEn: string;
  descriptionVi: string;
  descriptionEn: string;
}

export const TERMINAL_ROUTES: readonly RouteDefinition[] = [
  {
    tab: 'valuation',
    path: '/',
    group: 'market_action',
    labelVi: 'Tổng Quan',
    labelEn: 'Overview',
    shortLabelVi: 'Tổng quan',
    shortLabelEn: 'Overview',
    titleVi: 'Tổng Quan & Hành Động Hôm Nay | BTC Quant Analytics',
    titleEn: 'Overview & Daily Action | BTC Quant Analytics',
    descriptionVi: 'Hôm nay Bitcoin đang đắt hay rẻ, và nên mua tích lũy bao nhiêu?',
    descriptionEn: 'Where Bitcoin stands today and how much to allocate with discipline.',
  },
  {
    tab: 'models',
    path: '/onchain',
    group: 'market_action',
    labelVi: 'Chu Kỳ & On-Chain',
    labelEn: 'Cycles & On-Chain',
    shortLabelVi: 'On-Chain',
    shortLabelEn: 'On-Chain',
    titleVi: 'Chu Kỳ 4 Năm & Dữ Liệu On-Chain | BTC Quant Analytics',
    titleEn: 'Cycles & On-Chain Analytics | BTC Quant Analytics',
    descriptionVi: 'Đang ở giai đoạn nào của chu kỳ Halving và nhà đầu tư dài hạn đang gom hay bán?',
    descriptionEn: '4-year Halving cycle clock, 5 market heat gauges, and live CoinMetrics on-chain data.',
  },
  {
    tab: 'candles',
    path: '/market',
    group: 'market_action',
    labelVi: 'Thị Trường & Biểu Đồ',
    labelEn: 'Market & Chart',
    shortLabelVi: 'Biểu đồ',
    shortLabelEn: 'Market',
    titleVi: 'Thị Trường & Biểu Đồ Kỹ Thuật | BTC Quant Analytics',
    titleEn: 'Market Analytics & Chart Studio | BTC Quant Analytics',
    descriptionVi: 'Biểu đồ giá tương tác, mốc hỗ trợ dài hạn và thanh khoản sổ lệnh thực.',
    descriptionEn: 'Interactive price chart, multi-exchange spread, and live orderbook walls.',
  },
  {
    tab: 'derivatives',
    path: '/derivatives',
    group: 'quant_risk',
    labelVi: 'Phái Sinh & Rủi Ro',
    labelEn: 'Derivatives & Risk',
    shortLabelVi: 'Rủi ro',
    shortLabelEn: 'Risk',
    titleVi: 'Phái Sinh, Đòn Bẩy & Quản Trị Rủi Ro | BTC Quant Analytics',
    titleEn: 'Derivatives & Risk Analytics | BTC Quant Analytics',
    descriptionVi: 'Thị trường đòn bẩy có quá nóng không và danh mục chịu sốc giá giảm sâu cỡ nào?',
    descriptionEn: 'Funding, Open Interest, Deribit Options, VaR/CVaR, and interactive crash stress test.',
  },
  {
    tab: 'quant',
    path: '/quant',
    group: 'quant_risk',
    labelVi: 'Mô Hình Định Lượng',
    labelEn: 'Quant Models',
    shortLabelVi: 'Mô hình',
    shortLabelEn: 'Models',
    titleVi: 'Mô Hình Định Lượng & Dự Báo 90 Ngày | BTC Quant Analytics',
    titleEn: 'Quantitative Models & 90D Forecast | BTC Quant Analytics',
    descriptionVi: 'Các mô hình toán học đánh giá xu hướng và vùng giá ước lượng 30–90 ngày tới ra sao?',
    descriptionEn: 'Composite Quant Score Q(t), 4-State Markov, 90D probabilistic cone, and 5 model families.',
  },
  {
    tab: 'research',
    path: '/research',
    group: 'quant_risk',
    labelVi: 'Nghiên Cứu & Vĩ Mô',
    labelEn: 'Research & Macro',
    shortLabelVi: 'Nghiên cứu',
    shortLabelEn: 'Research',
    titleVi: 'Backtest, Kiểm Định Thống Kê & Vĩ Mô | BTC Quant Analytics',
    titleEn: 'Backtesting, Statistical Lab & Macro | BTC Quant Analytics',
    descriptionVi: 'Kiểm chứng lịch sử chiến lược, 10 kiểm định thống kê, dòng tiền M2, ETF và tin tức.',
    descriptionEn: 'Historical DCA backtest, 10 hypothesis tests, forecast ledger, M2, ETFs, and news.',
  },
  {
    tab: 'verify',
    path: '/verify',
    group: 'quant_risk',
    labelVi: 'Xác Minh SHA-256',
    labelEn: 'Verify Proof',
    shortLabelVi: 'Xác minh',
    shortLabelEn: 'Verify',
    titleVi: 'Xác Minh Công Khai Proof-of-Forecast SHA-256 | BTC Quant Analytics',
    titleEn: 'Public Proof-of-Forecast SHA-256 Verification | BTC Quant Analytics',
    descriptionVi: 'Tự kiểm chứng chuỗi băm SHA-256, Merkle Root & độ chính xác dự báo 30D ngay trên trình duyệt.',
    descriptionEn: 'Zero-trust browser SHA-256 hash chain, Merkle Root, and causal 30D forecast audit.',
  },
  {
    tab: 'portfolio',
    path: '/portfolio',
    group: 'portfolio_system',
    labelVi: 'Danh Mục & Ví Lạnh',
    labelEn: 'Portfolio & Custody',
    shortLabelVi: 'Danh mục',
    shortLabelEn: 'Portfolio',
    titleVi: 'Danh Mục Tích Sản, Chốt Lời & Ví Lạnh | BTC Quant Analytics',
    titleEn: 'Spot Portfolio, Exit Plan & Cold Custody | BTC Quant Analytics',
    descriptionVi: 'Theo dõi giá vốn, kế hoạch chốt lời 5 tầng và thời điểm rút ví lạnh phí rẻ nhất.',
    descriptionEn: 'Cost-basis ledger, Binance read-only sync, 5-tier scale-out, and cold custody fee guide.',
  },
  {
    tab: 'settings',
    path: '/settings',
    group: 'portfolio_system',
    labelVi: 'Cài Đặt & Hệ Thống',
    labelEn: 'Settings & Health',
    shortLabelVi: 'Cài đặt',
    shortLabelEn: 'Settings',
    titleVi: 'Cài Đặt Cá Nhân & Sức Khỏe Dữ Liệu | BTC Quant Analytics',
    titleEn: 'Settings, Alerts & Data Health | BTC Quant Analytics',
    descriptionVi: 'Tùy chỉnh ngân sách, giao diện Sáng/Tối, cảnh báo Telegram và kiểm tra nguồn dữ liệu.',
    descriptionEn: 'Budget, theme, language, Telegram bot alerts, API health, and saved research archive.',
  },
] as const;

const PATH_TO_TAB: Record<string, ActiveTab> = {
  '/': 'valuation',
  '/home': 'valuation',
  '/overview': 'valuation',
  '/valuation': 'valuation',
  '/market': 'candles',
  '/chart': 'candles',
  '/candles': 'candles',
  '/onchain': 'models',
  '/cycles': 'models',
  '/models': 'models',
  '/derivatives': 'derivatives',
  '/risk': 'derivatives',
  '/quant': 'quant',
  '/quant-models': 'quant',
  '/research': 'research',
  '/macro': 'research',
  '/backtest': 'research',
  '/verify': 'verify',
  '/proof': 'verify',
  '/audit': 'verify',
  '/verify-proof': 'verify',
  '/portfolio': 'portfolio',
  '/settings': 'settings',
};

const TAB_TO_ROUTE: Record<ActiveTab, RouteDefinition> = {
  valuation: TERMINAL_ROUTES[0],
  models: TERMINAL_ROUTES[1],
  candles: TERMINAL_ROUTES[2],
  derivatives: TERMINAL_ROUTES[3],
  quant: TERMINAL_ROUTES[4],
  research: TERMINAL_ROUTES[5],
  verify: TERMINAL_ROUTES[6],
  portfolio: TERMINAL_ROUTES[7],
  settings: TERMINAL_ROUTES[8],
};

export function normalizePathname(pathname: string): string {
  if (!pathname) return '/';
  const cleaned = pathname.split('?')[0].split('#')[0].trim().toLowerCase();
  if (cleaned === '' || cleaned === '/') return '/';
  return cleaned.endsWith('/') ? cleaned.slice(0, -1) : cleaned;
}

export function getTabForPath(pathname: string): ActiveTab {
  const normalized = normalizePathname(pathname);
  return PATH_TO_TAB[normalized] ?? 'valuation';
}

export function getPathForTab(tab: ActiveTab): string {
  return TAB_TO_ROUTE[tab]?.path ?? '/';
}

export function getRouteDefinition(tab: ActiveTab): RouteDefinition {
  return TAB_TO_ROUTE[tab] ?? TERMINAL_ROUTES[0];
}

export function updateDocumentRouteMetadata(tab: ActiveTab, locale: Locale): void {
  if (typeof document === 'undefined') return;
  const meta = getRouteDefinition(tab);
  document.title = locale === 'vi' ? meta.titleVi : meta.titleEn;
  document.documentElement.lang = locale === 'vi' ? 'vi' : 'en';
}
