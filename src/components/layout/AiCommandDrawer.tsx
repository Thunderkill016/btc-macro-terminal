import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  BookOpen,
  CandlestickChart,
  Command,
  Compass,
  DollarSign,
  FileText,
  Globe,
  Home,
  Lock,
  Monitor,
  Moon,
  Pickaxe,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Send,
  Share2,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { navigateToTab } from '../../lib/router';
import { useUnifiedMetrics } from '../../lib/metricsSelector';
import { formatUSD } from '../../lib/formatters';
import { ThemePreference } from '../../types';
import { QuantAiCopilotPanel } from './QuantAiCopilotPanel';

interface PaletteCommand {
  id: string;
  categoryVi: string;
  categoryEn: string;
  titleVi: string;
  titleEn: string;
  subtitleVi: string;
  subtitleEn: string;
  keywords: string;
  shortcut?: string;
  icon: React.ReactNode;
  action: () => void;
}

export const AiCommandDrawer: React.FC = () => {
  const isOpen = useTerminalStore((s) => s.commandPaletteOpen);
  const storeDrawerMode = useTerminalStore((s) => s.commandPaletteMode);
  const setIsOpen = useTerminalStore((s) => s.setCommandPaletteOpen);
  const aiPendingPrompt = useTerminalStore((s) => s.aiPendingPrompt);
  const clearAiPendingPrompt = useTerminalStore((s) => s.clearAiPendingPrompt);
  const locale = useTerminalStore((s) => s.locale);
  const setLocale = useTerminalStore((s) => s.setLocale);
  const currency = useTerminalStore((s) => s.currency);
  const setCurrency = useTerminalStore((s) => s.setCurrency);
  const themePreference = useTerminalStore((s) => s.themePreference);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const setThemePreference = useTerminalStore((s) => s.setThemePreference);
  const setActiveRadarSubTab = useTerminalStore((s) => s.setActiveRadarSubTab);
  const setBinanceModalOpen = useTerminalStore((s) => s.setBinanceModalOpen);
  const fetchBinancePortfolio = useTerminalStore((s) => s.fetchBinancePortfolio);
  const fetchOrderbookLiquidity = useTerminalStore((s) => s.fetchOrderbookLiquidity);
  const setShareCardModalOpen = useTerminalStore((s) => s.setShareCardModalOpen);
  const setTelegramModalOpen = useTerminalStore((s) => s.setTelegramModalOpen);
  const setAddTransactionModalOpen = useTerminalStore((s) => s.setAddTransactionModalOpen);
  const setInstitutionalModalOpen = useTerminalStore((s) => s.setInstitutionalModalOpen);
  const setForecastLedgerModalOpen = useTerminalStore((s) => s.setForecastLedgerModalOpen);
  const setSelfCustodyModalOpen = useTerminalStore((s) => s.setSelfCustodyModalOpen);
  const setBudgetModalOpen = useTerminalStore((s) => s.setBudgetModalOpen);
  const metrics = useUnifiedMetrics();
  const isVi = locale === 'vi';

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [mode, setMode] = useState<'commands' | 'ai'>('commands');
  const [externalPromptRequest, setExternalPromptRequest] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [isCopilotGenerating, setIsCopilotGenerating] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const aiTextareaRef = useRef<HTMLTextAreaElement>(null);
  const headingId = useId();
  const inputId = useId();

  const commands = useMemo<PaletteCommand[]>(
    () => [
      {
        id: 'route-home',
        categoryVi: 'Điều Hướng 8 Trang',
        categoryEn: '8-Route Navigation',
        titleVi: 'Tổng Quan & Lệnh Tích Sản V3 (/)',
        titleEn: 'Overview & V3 Execution Desk (/)',
        subtitleVi: 'Điểm định giá Contrarian, kế hoạch 3 tầng & đường cong giá vốn',
        subtitleEn: 'Contrarian valuation score, 3-tier execution plan & cost-basis curve',
        keywords: 'home valuation overview dca bang dieu khien trang chu',
        shortcut: 'G 1',
        icon: <Home className="w-4 h-4 text-violet-500" />,
        action: () => navigateToTab('valuation'),
      },
      {
        id: 'route-market',
        categoryVi: 'Điều Hướng 8 Trang',
        categoryEn: '8-Route Navigation',
        titleVi: 'Thị Trường & Biểu Đồ Chu Kỳ (/market)',
        titleEn: 'Market & Cycle Chart Studio (/market)',
        subtitleVi: 'TradingView Lightweight 15 năm, dải Power Law & độ sâu sổ lệnh',
        subtitleEn: '15-year multi-timeframe chart studio, Power Law bands & orderbook',
        keywords: 'market chart candles bieu do nen ky thuat tradingview power law',
        shortcut: 'G 2',
        icon: <CandlestickChart className="w-4 h-4 text-amber-500" />,
        action: () => navigateToTab('candles'),
      },
      {
        id: 'route-onchain',
        categoryVi: 'Điều Hướng 8 Trang',
        categoryEn: '8-Route Navigation',
        titleVi: 'On-Chain & Chu Kỳ Cointime (/onchain)',
        titleEn: 'On-Chain & Cointime Cycles (/onchain)',
        subtitleVi: 'True Market Mean UTXO, STH/LTH Realized Price, MVRV & 5 chỉ báo đỉnh',
        subtitleEn: 'Cointime UTXO True Market Mean, STH/LTH Realized, MVRV & peak signals',
        keywords: 'onchain cycles models radar peak bottom dinh day mo hinh utxo',
        shortcut: 'G 3',
        icon: <Radar className="w-4 h-4 text-purple-500" />,
        action: () => navigateToTab('models'),
      },
      {
        id: 'route-derivatives',
        categoryVi: 'Điều Hướng 8 Trang',
        categoryEn: '8-Route Navigation',
        titleVi: 'Phái Sinh, Quyền Chọn & Rủi Ro Đuôi (/derivatives)',
        titleEn: 'Derivatives, Options & Tail Risk (/derivatives)',
        subtitleVi: '13 sàn OI/Funding, Deribit DVOL/Skew, Liquidation Heatmap & VaR/CVaR',
        subtitleEn: '13-venue OI/Funding, Deribit DVOL/Skew, Liquidation Heatmap & VaR/CVaR',
        keywords: 'derivatives futures options deribit dvol skew liquidation var cvar stress',
        shortcut: 'G 4',
        icon: <Activity className="w-4 h-4 text-rose-500" />,
        action: () => navigateToTab('derivatives'),
      },
      {
        id: 'route-quant',
        categoryVi: 'Điều Hướng 8 Trang',
        categoryEn: '8-Route Navigation',
        titleVi: 'Mô Hình Định Lượng & Kiểm Định (/quant)',
        titleEn: 'Quant Models & Calibration (/quant)',
        subtitleVi: 'Điểm xu hướng Q(t), 5 họ ML Walk-Forward, HMM, GJR-GARCH & Nón OU 90D',
        subtitleEn: 'Short-term momentum Q(t), 5 ML families, HMM, GJR-GARCH & 90D OU Cone',
        keywords: 'quant models hmm garch kalman ml calibration walk forward brier aci',
        shortcut: 'G 5',
        icon: <Sparkles className="w-4 h-4 text-indigo-500" />,
        action: () => navigateToTab('quant'),
      },
      {
        id: 'route-research',
        categoryVi: 'Điều Hướng 8 Trang',
        categoryEn: '8-Route Navigation',
        titleVi: 'Nghiên Cứu, Backtest & Vĩ Mô ETF (/research)',
        titleEn: 'Research Lab, Backtest & Macro ETF (/research)',
        subtitleVi: 'Phòng Lab 10 kiểm định kinh tế lượng, Backtester XIRR, Sổ cái SHA-256 & FRED/ETF',
        subtitleEn: '10 econometric tests, XIRR backtester, SHA-256 ledger & FRED/ETF flows',
        keywords: 'research macro etf m2 liquidity vi mo tin tuc backtest ledger lab adf',
        shortcut: 'G 6',
        icon: <Globe className="w-4 h-4 text-sky-500" />,
        action: () => navigateToTab('research'),
      },
      {
        id: 'route-verify',
        categoryVi: 'Điều Hướng 9 Trang',
        categoryEn: '9-Route Navigation',
        titleVi: 'Xác Minh Proof-of-Forecast SHA-256 (/verify)',
        titleEn: 'Public SHA-256 Proof Verification (/verify)',
        subtitleVi: 'Kiểm chứng độc lập chuỗi băm SHA-256, Merkle Root & OpenTimestamps ngay trên trình duyệt',
        subtitleEn: 'Zero-trust browser WebCrypto SHA-256 chain & Merkle Root audit',
        keywords: 'verify proof sha256 merkle opentimestamps audit ledger xac minh so cai',
        shortcut: 'G 7',
        icon: <Shield className="w-4 h-4 text-emerald-600" />,
        action: () => navigateToTab('verify'),
      },
      {
        id: 'route-portfolio',
        categoryVi: 'Điều Hướng 9 Trang',
        categoryEn: '9-Route Navigation',
        titleVi: 'Danh Mục Spot & Ví Lạnh (/portfolio)',
        titleEn: 'Spot Portfolio & Custody (/portfolio)',
        subtitleVi: 'Sổ cái giá vốn WAC, theo dõi địa chỉ ví lạnh & thang chốt lời',
        subtitleEn: 'WAC spot cost-basis ledger, cold wallet watch & scale-out plan',
        keywords: 'portfolio binance spot vi tai san so du wac custody',
        shortcut: 'G 8',
        icon: <Wallet className="w-4 h-4 text-emerald-500" />,
        action: () => navigateToTab('portfolio'),
      },
      {
        id: 'route-settings',
        categoryVi: 'Điều Hướng 9 Trang',
        categoryEn: '9-Route Navigation',
        titleVi: 'Cài Đặt & Sức Khỏe Dữ Liệu (/settings)',
        titleEn: 'Settings & Data Health (/settings)',
        subtitleVi: 'Cấu hình vốn DCA, cảnh báo Telegram, Data Health 6 kiểm định & Báo cáo D1',
        subtitleEn: 'DCA budget config, Telegram alerts, 6-check Data Health & D1 reports',
        keywords: 'settings system data health telegram api config cai dat he thong',
        shortcut: 'G 9',
        icon: <SlidersHorizontal className="w-4 h-4 text-slate-500" />,
        action: () => navigateToTab('settings'),
      },
      {
        id: 'radar-tab-a',
        categoryVi: 'Trạm Radar Chu Kỳ',
        categoryEn: 'Cycle Radar Sub-Tabs',
        titleVi: 'Radar Tab A: 5 Chỉ Số Chốt Đỉnh Chu Kỳ',
        titleEn: 'Radar Tab A: 5 Cycle Peak Signals',
        subtitleVi: 'Pi Cycle Top, MVRV Z-Score, Mayer Multiple, AHR999, RSI',
        subtitleEn: 'Pi Cycle Top, MVRV Z-Score, Mayer Multiple, AHR999, RSI',
        keywords: 'tab a peak radar pi cycle mvrv mayer ahr999',
        shortcut: 'R 1',
        icon: <Activity className="w-4 h-4 text-rose-500" />,
        action: () => {
          navigateToTab('models');
          setActiveRadarSubTab('peak');
        },
      },
      {
        id: 'radar-tab-d',
        categoryVi: 'Trạm Radar Chu Kỳ',
        categoryEn: 'Cycle Radar Sub-Tabs',
        titleVi: 'Radar Tab D: Thợ Đào & Halving 4',
        titleEn: 'Radar Tab D: Miners & 4th Halving',
        subtitleVi: 'Puell Multiple, Hash Ribbons 30D/60D, BTC/PAXG & NUPL',
        subtitleEn: 'Puell Multiple, Hash Ribbons 30D/60D, BTC/PAXG & NUPL',
        keywords: 'tab d chu ky tho dao halving 4 puell hash ribbons nupl',
        shortcut: 'R 4',
        icon: <Pickaxe className="w-4 h-4 text-cyan-500" />,
        action: () => {
          navigateToTab('models');
          setActiveRadarSubTab('halving_miners');
        },
      },
      {
        id: 'budget-config',
        categoryVi: 'Công Cụ Thực Thi',
        categoryEn: 'Execution & Tools',
        titleVi: 'Cấu Hình Ngân Sách DCA Hàng Tháng',
        titleEn: 'Configure Monthly Base DCA Budget',
        subtitleVi: 'Điều chỉnh vốn nền để tính lại quy mô lệnh Half-Kelly',
        subtitleEn: 'Adjust monthly baseline capital to recalibrate Half-Kelly sizing',
        keywords: 'budget dca ngan sach von',
        shortcut: 'B',
        icon: <SlidersHorizontal className="w-4 h-4 text-violet-500" />,
        action: () => setBudgetModalOpen(true),
      },
      {
        id: 'vault-unlock',
        categoryVi: 'Công Cụ Thực Thi',
        categoryEn: 'Execution & Tools',
        titleVi: 'Kết Nối Binance API Read-Only Vault',
        titleEn: 'Unlock / Configure Binance API Vault',
        subtitleVi: 'Mã hóa PBKDF2 600,000 vòng trên trình duyệt',
        subtitleEn: 'Client-side PBKDF2 600,000-iteration AES-GCM encryption',
        keywords: 'vault pin binance api key unlock lock',
        shortcut: 'V',
        icon: <Lock className="w-4 h-4 text-amber-500" />,
        action: () => setBinanceModalOpen(true),
      },
      {
        id: 'sync-binance',
        categoryVi: 'Công Cụ Thực Thi',
        categoryEn: 'Execution & Tools',
        titleVi: 'Làm Mới Số Dư & Quét Orderbook ±3%',
        titleEn: 'Refresh Balances & Scan ±3% Orderbook Walls',
        subtitleVi: 'Đồng bộ Spot/Earn & tường thanh khoản cá voi',
        subtitleEn: 'Sync live balances and whale bid/ask liquidity walls',
        keywords: 'refresh sync binance orderbook depth',
        shortcut: 'S',
        icon: <RefreshCw className="w-4 h-4 text-emerald-500" />,
        action: () => {
          fetchBinancePortfolio();
          fetchOrderbookLiquidity();
        },
      },
      {
        id: 'add-tx',
        categoryVi: 'Công Cụ Thực Thi',
        categoryEn: 'Execution & Tools',
        titleVi: 'Ghi Chép Lệnh Mua Spot Mới (Local Ledger)',
        titleEn: 'Record New Spot Accumulation Buy',
        subtitleVi: 'Cập nhật giá vốn WAC trong danh mục',
        subtitleEn: 'Update weighted average cost basis in local ledger',
        keywords: 'add transaction buy sell them giao dich',
        shortcut: 'N',
        icon: <Plus className="w-4 h-4 text-sky-500" />,
        action: () => setAddTransactionModalOpen(true),
      },
      {
        id: 'forecast-ledger',
        categoryVi: 'Công Cụ Thực Thi',
        categoryEn: 'Execution & Tools',
        titleVi: 'Mở Sổ Kịch Bản & Kiểm Định Dự Báo',
        titleEn: 'Open Forecast Scenarios & Calibration Ledger',
        subtitleVi: 'Xem các vùng đáy/đỉnh xác suất và độ tin cậy quá khứ',
        subtitleEn: 'Inspect cycle probability scenarios and historical calibration',
        keywords: 'forecast ledger scenario kich ban du bao',
        icon: <FileText className="w-4 h-4 text-blue-500" />,
        action: () => setForecastLedgerModalOpen(true),
      },
      {
        id: 'self-custody',
        categoryVi: 'Công Cụ Thực Thi',
        categoryEn: 'Execution & Tools',
        titleVi: 'Bảo Mật Ví Lạnh & Quản Lý Khóa',
        titleEn: 'Cold Storage Vault & Self-Custody Audit',
        subtitleVi: 'Checklist lưu ký an toàn & kế hoạch chuyển về ví lạnh',
        subtitleEn: 'Hardware wallet security checklist & UTXO sweep guide',
        keywords: 'cold storage self custody vi lanh bao mat',
        icon: <Shield className="w-4 h-4 text-indigo-500" />,
        action: () => setSelfCustodyModalOpen(true),
      },
      {
        id: 'formula-glassnode',
        categoryVi: 'Tài Liệu Định Chế',
        categoryEn: 'Institutional Formulas',
        titleVi: 'Cẩm Nang Toán Học: Glassnode, Power Law & Kelly',
        titleEn: 'Quant Playbook: Glassnode, Power Law & Kelly',
        subtitleVi: 'MVRV, 200W MA Floor, Pi Cycle Top & ATR-14D Sniper',
        subtitleEn: 'MVRV, 200W MA Floor, Pi Cycle Top & ATR-14D Sniper math',
        keywords: 'formula playbook mvrv power law kelly glassnode',
        icon: <BookOpen className="w-4 h-4 text-emerald-500" />,
        action: () => setInstitutionalModalOpen(true, 'glassnode'),
      },
      {
        id: 'telegram-alert',
        categoryVi: 'Tiện Ích Hệ Thống',
        categoryEn: 'System Utilities',
        titleVi: 'Cấu Hình Cảnh Báo Telegram Real-Time',
        titleEn: 'Configure Real-Time Telegram Alerts',
        subtitleVi: 'Chống lặp thông báo 6h khi chạm hỗ trợ hoặc quá nóng',
        subtitleEn: 'Deduplicated alerts on support tests or leverage extremes',
        keywords: 'telegram alert thong bao bao dong',
        icon: <Bell className="w-4 h-4 text-cyan-500" />,
        action: () => setTelegramModalOpen(true),
      },
      {
        id: 'export-png',
        categoryVi: 'Tiện Ích Hệ Thống',
        categoryEn: 'System Utilities',
        titleVi: 'Xuất Báo Cáo Alpha Report Card (PNG)',
        titleEn: 'Export High-Res Alpha Report Card (PNG)',
        subtitleVi: 'Lưu ảnh báo cáo định lượng chu kỳ & danh mục',
        subtitleEn: 'Generate shareable cycle & portfolio report snapshot',
        keywords: 'export png report share card',
        icon: <Share2 className="w-4 h-4 text-purple-500" />,
        action: () => setShareCardModalOpen(true),
      },
      {
        id: 'toggle-currency',
        categoryVi: 'Tiện Ích Hệ Thống',
        categoryEn: 'System Utilities',
        titleVi: currency === 'USD' ? 'Đổi Đơn Vị Hiển Thị Sang VND (₫)' : 'Switch Display Currency to USD ($)',
        titleEn: currency === 'USD' ? 'Switch Display Currency to VND (₫)' : 'Switch Display Currency to USD ($)',
        subtitleVi: 'Chuyển đổi nhanh giá Spot & ngân sách DCA theo tỷ giá P2P',
        subtitleEn: 'Convert spot prices & DCA figures using live P2P rate',
        keywords: 'currency usd vnd tien te',
        icon: <DollarSign className="w-4 h-4 text-emerald-500" />,
        action: () => setCurrency(currency === 'USD' ? 'VND' : 'USD'),
      },
      {
        id: 'toggle-locale',
        categoryVi: 'Tiện Ích Hệ Thống',
        categoryEn: 'System Utilities',
        titleVi: isVi ? 'Chuyển Ngôn Ngữ Sang English (EN)' : 'Switch Language to Tiếng Việt (VI)',
        titleEn: isVi ? 'Switch Language to English (EN)' : 'Switch Language to Tiếng Việt (VI)',
        subtitleVi: 'Đổi ngôn ngữ giao diện toàn hệ thống tức thì',
        subtitleEn: 'Switch interface language immediately across routes',
        keywords: 'language locale tieng viet english vi en',
        shortcut: 'L',
        icon: <Compass className="w-4 h-4 text-sky-500" />,
        action: () => setLocale(isVi ? 'en' : 'vi'),
      },
    ],
    [
      isVi,
      currency,
      setLocale,
      setCurrency,
      setActiveRadarSubTab,
      setBudgetModalOpen,
      setBinanceModalOpen,
      fetchBinancePortfolio,
      fetchOrderbookLiquidity,
      setAddTransactionModalOpen,
      setForecastLedgerModalOpen,
      setSelfCustodyModalOpen,
      setInstitutionalModalOpen,
      setTelegramModalOpen,
      setShareCardModalOpen,
    ]
  );

  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (cmd) =>
        cmd.titleVi.toLowerCase().includes(q) ||
        cmd.titleEn.toLowerCase().includes(q) ||
        cmd.subtitleVi.toLowerCase().includes(q) ||
        cmd.subtitleEn.toLowerCase().includes(q) ||
        cmd.keywords.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    if (isOpen && aiPendingPrompt) {
      setMode('ai');
      setExternalPromptRequest({ id: Date.now() + Math.random(), text: aiPendingPrompt });
      clearAiPendingPrompt();
    }
  }, [isOpen, aiPendingPrompt, clearAiPendingPrompt]);

  const handleAskAi = (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed) return;
    setMode('ai');
    setExternalPromptRequest({ id: Date.now() + Math.random(), text: trimmed });
    setQuery('');
  };

  // Synchronize native <dialog>.showModal() / close() with store state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      const nextMode = aiPendingPrompt ? 'ai' : storeDrawerMode;
      setMode(nextMode);
      if (!dialog.open) {
        dialog.showModal();
      }
      requestAnimationFrame(() => {
        if (nextMode === 'ai') {
          aiTextareaRef.current?.focus();
        } else {
          inputRef.current?.focus();
        }
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, storeDrawerMode, aiPendingPrompt]);

  // Safari fallback for <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close('backdrop');
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  // Global Cmd+K / Ctrl+K shortcut listener (uses native dialog.open as source of truth against queued close events)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const dialog = dialogRef.current;
        const isCurrentlyOpen = Boolean(dialog?.open);
        if (!isCurrentlyOpen) {
          setMode('commands');
          if (dialog && !dialog.open) {
            dialog.showModal();
            requestAnimationFrame(() => inputRef.current?.focus());
          }
          setIsOpen(true, 'commands');
        } else {
          setIsOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [setIsOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, isOpen]);

  const handleCloseDialog = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
      if (dialog.open) return;
    }
    setQuery('');
    if (useTerminalStore.getState().commandPaletteOpen) {
      setIsOpen(false);
    }
  };

  const executeQuerySubmission = () => {
    if (mode === 'ai' || (filteredCommands.length === 0 && query.trim().length > 0)) {
      handleAskAi(query);
      return;
    }
    const targetCmd = filteredCommands[selectedIndex];
    if (targetCmd) {
      setIsOpen(false);
      targetCmd.action();
    }
  };

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    executeQuerySubmission();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && mode === 'commands' && filteredCommands.length > 0) {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filteredCommands.length);
      return;
    }
    if (e.key === 'ArrowUp' && mode === 'commands' && filteredCommands.length > 0) {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + filteredCommands.length) % filteredCommands.length);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      executeQuerySubmission();
    }
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      if (!isCopilotGenerating && query.trim().length > 0) {
        executeQuerySubmission();
      }
    }
  };

  const themeOptions: { value: ThemePreference; labelVi: string; labelEn: string; icon: React.ReactNode }[] = [
    {
      value: 'system',
      labelVi: `Hệ thống (${resolvedTheme === 'dark' ? 'Tối' : 'Sáng'})`,
      labelEn: `System (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`,
      icon: <Monitor className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      value: 'light',
      labelVi: 'Sáng',
      labelEn: 'Light',
      icon: <Sun className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    {
      value: 'dark',
      labelVi: 'Tối',
      labelEn: 'Dark',
      icon: <Moon className="w-3.5 h-3.5" aria-hidden="true" />,
    },
  ];

  return (
    <dialog
      ref={dialogRef}
      data-testid="ai-command-drawer"
      aria-labelledby={headingId}
      onClose={handleCloseDialog}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="ai-drawer-dialog fixed m-0 ml-auto inset-y-0 right-0 h-[100dvh] max-h-[100dvh] w-full sm:w-[33rem] max-w-full bg-[var(--bg-surface)] text-[var(--text-primary)] border-l border-[var(--border-card)] shadow-2xl p-0 open:flex flex-col overflow-hidden"
    >
      {/* Drawer Header */}
      <div className="px-4 py-3.5 border-b border-[var(--border-card)] flex items-center justify-between gap-3 bg-[var(--bg-elevated)]">
        <div className="flex items-center gap-2.5 min-inline-0">
          <div className="w-8 h-8 rounded-xl bg-violet-600 text-white flex items-center justify-center shrink-0 shadow-xs">
            <Sparkles className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-inline-0">
            <h2 id={headingId} className="text-sm font-extrabold tracking-tight text-[var(--text-primary)] truncate">
              {isVi ? 'Trợ Lý Quant AI & Bảng Lệnh ⌘K' : 'Quant AI & ⌘K Command Drawer'}
            </h2>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              BTC {formatUSD(metrics.livePrice, 0)} • MVRV {metrics.mvrv.toFixed(2)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsOpen(false)}
          className="min-w-9 min-h-9 px-2 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-accent-hover)] flex items-center justify-center transition-colors cursor-pointer"
          aria-label={isVi ? 'Đóng ngăn lệnh' : 'Close command drawer'}
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Mode Switch + Search / Prompt Form */}
      <div className="p-4 border-b border-[var(--border-card)] space-y-3 bg-[var(--bg-surface)]">
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-card)]">
          <button
            type="button"
            onClick={() => setMode('commands')}
            aria-pressed={mode === 'commands'}
            className={`min-h-[34px] rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mode === 'commands'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Command className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isVi ? 'Lệnh Nhanh (⌘K)' : 'Commands (⌘K)'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('ai')}
            aria-pressed={mode === 'ai'}
            className={`min-h-[34px] rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mode === 'ai'
                ? 'bg-[var(--bg-surface)] text-[var(--brand-accent)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isVi ? 'Hỏi Trợ Lý AI' : 'Quant AI Copilot'}</span>
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
          <label htmlFor={inputId} className="visually-hidden">
            {mode === 'ai'
              ? isVi
                ? 'Nhập câu hỏi định lượng Bitcoin'
                : 'Ask a quantitative Bitcoin question'
              : isVi
                ? 'Tìm lệnh điều hướng hoặc công cụ'
                : 'Search navigation routes or terminal commands'}
          </label>
          <div className="relative flex-1 min-inline-0">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-3.5 pointer-events-none"
              aria-hidden="true"
            />
            {mode === 'ai' ? (
              <textarea
                ref={aiTextareaRef}
                id={inputId}
                rows={2}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                placeholder={
                  isVi
                    ? 'Hỏi AI về MVRV, 200W Floor, rủi ro... (Enter gửi · Shift+Enter xuống dòng)'
                    : 'Ask AI about MVRV, 200W floor, risk... (Enter to send · Shift+Enter newline)'
                }
                className="w-full min-h-[44px] max-h-[120px] resize-none pl-9 pr-3 py-2 text-sm rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-accent)]"
              />
            ) : (
              <input
                ref={inputRef}
                id={inputId}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={
                  isVi
                    ? 'Tìm trang (/onchain, /portfolio) hoặc lệnh...'
                    : 'Search pages (/onchain, /portfolio) or actions...'
                }
                className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-accent)]"
              />
            )}
          </div>
          <button
            type="submit"
            aria-label={mode === 'ai' ? (isVi ? 'Gửi câu hỏi AI' : 'Ask AI') : isVi ? 'Thực thi lệnh' : 'Run command'}
            className="min-w-10 min-h-10 px-3 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            {mode === 'ai' ? (
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </form>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className={mode === 'ai' ? 'block' : 'hidden'}>
          <QuantAiCopilotPanel
            externalPromptRequest={externalPromptRequest}
            onPromptConsumed={() => setExternalPromptRequest(null)}
            onGeneratingChange={setIsCopilotGenerating}
          />
        </div>
        {mode === 'commands' && (filteredCommands.length === 0 ? (
          <div className="py-8 text-center space-y-3">
            <p className="text-xs text-[var(--text-muted)]">
              {isVi
                ? `Không có lệnh khớp "${query}". Bấm Enter hoặc nút dưới để hỏi AI.`
                : `No command matching "${query}". Ask Quant AI instead:`}
            </p>
            {query.trim() && (
              <button
                type="button"
                onClick={() => handleAskAi(query)}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isVi ? 'Phân tích bằng Quant AI' : 'Analyze with Quant AI'}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-1">
            {filteredCommands.map((cmd, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  data-testid={`cmd-item-${cmd.id}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    setIsOpen(false);
                    cmd.action();
                  }}
                  className={`w-full min-h-[48px] text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 transition-colors cursor-pointer border ${
                    isSelected
                      ? 'bg-[var(--bg-elevated)] border-[var(--brand-accent)] shadow-xs'
                      : 'border-transparent hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-inline-0">
                    <div className="w-8 h-8 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-card)] flex items-center justify-center shrink-0">
                      {cmd.icon}
                    </div>
                    <div className="min-inline-0">
                      <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                        {isVi ? cmd.titleVi : cmd.titleEn}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        {isVi ? cmd.subtitleVi : cmd.subtitleEn}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {cmd.shortcut && (
                      <kbd className="px-1.5 py-0.5 text-[10px] font-mono text-[var(--text-muted)] bg-[var(--bg-subtle)] border border-[var(--border-card)] rounded">
                        {cmd.shortcut}
                      </kbd>
                    )}
                    <ArrowRight
                      className={`w-3.5 h-3.5 ${
                        isSelected ? 'text-[var(--brand-accent)]' : 'text-[var(--text-muted)]'
                      }`}
                      aria-hidden="true"
                    />
                  </div>
                </button>
              );
            })}
          </div>
        ))}

        {/* 3-State Theme Control in Commands Mode */}
        {mode === 'commands' && (
          <div className="pt-3 border-t border-[var(--border-card)] space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Giao Diện & Chủ Đề (Theme Mode)' : 'Appearance & Theme Mode'}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {themeOptions.map((opt) => {
                const active = themePreference === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setThemePreference(opt.value)}
                    aria-pressed={active}
                    className={`min-h-[36px] px-2 py-1.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-elevated)] border-[var(--brand-accent)] text-[var(--brand-accent)]'
                        : 'bg-[var(--bg-surface)] border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.icon}
                    <span className="truncate">{isVi ? opt.labelVi : opt.labelEn}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Footer Hints */}
      <div className="px-4 py-2.5 border-t border-[var(--border-card)] bg-[var(--bg-elevated)] flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
        <span>
          {isVi ? '↑↓ Chọn • Enter Chạy • Esc Đóng' : '↑↓ Navigate • Enter Run • Esc Close'}
        </span>
        <span className="font-mono">⌘K / Ctrl+K</span>
      </div>
    </dialog>
  );
};
