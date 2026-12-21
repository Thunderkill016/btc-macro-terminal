import React, { useState } from 'react';
import {
  Bell,
  BookOpen,
  Check,
  Copy,
  FileCheck2,
  Key,
  Moon,
  Monitor,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
} from 'lucide-react';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { useTerminalStore } from '../../store/useTerminalStore';
import { ExecutionFrequency, ThemePreference } from '../../types';
import { ResearchReportsAndHealthPanel } from '../../components/research/institutional/ResearchReportsAndHealthPanel';
import {
  PlainGuideBanner,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

export const SettingsSystemPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const setLocale = useTerminalStore((s) => s.setLocale);
  const currency = useTerminalStore((s) => s.currency);
  const setCurrency = useTerminalStore((s) => s.setCurrency);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const setExperienceMode = useTerminalStore((s) => s.setExperienceMode);
  const themePreference = useTerminalStore((s) => s.themePreference);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const setThemePreference = useTerminalStore((s) => s.setThemePreference);
  const userBaseBudget = useTerminalStore((s) => s.userBaseBudget);
  const setUserBaseBudget = useTerminalStore((s) => s.setUserBaseBudget);
  const dcaFrequency = useTerminalStore((s) => s.dcaFrequency);
  const setDcaFrequency = useTerminalStore((s) => s.setDcaFrequency);

  const setTelegramModalOpen = useTerminalStore((s) => s.setTelegramModalOpen);
  const setBinanceModalOpen = useTerminalStore((s) => s.setBinanceModalOpen);
  const setForecastLedgerModalOpen = useTerminalStore((s) => s.setForecastLedgerModalOpen);
  const setShareCardModalOpen = useTerminalStore((s) => s.setShareCardModalOpen);
  const setInstitutionalModalOpen = useTerminalStore((s) => s.setInstitutionalModalOpen);

  const isVi = locale === 'vi';
  const [budgetInput, setBudgetInput] = useState(String(userBaseBudget));
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const { livePrice, unified, v61HardGate } = useLiveV3Allocation();

  const mcpEndpointUrl = 'https://btc-macro-edge-worker.thunderkill016.workers.dev/api/v1/mcp';
  const publicSnapshotUrl = 'https://btc-macro-edge-worker.thunderkill016.workers.dev/api/v1/public/snapshot';
  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'btc-quant-analytics': {
          type: 'http',
          url: mcpEndpointUrl,
        },
      },
    },
    null,
    2
  );
  const aiAnalysisPrompt = isVi
    ? `Hãy đọc dữ liệu chỉ đọc từ BTC Quant MCP (${mcpEndpointUrl}) hoặc Snapshot JSON (${publicSnapshotUrl}). Dữ liệu hiện tại: Spot $${Math.round(livePrice).toLocaleString('en-US')}, MVRV ${unified.mvrv.toFixed(2)}×, Trạng thái Hard Gate v6.1: "${v61HardGate.labelVi}" (Hệ số ${v61HardGate.appliedMultiplier.toFixed(2)}×, Kelly lý thuyết ${v61HardGate.rawOptimalKelly.toFixed(2)}×). Hãy phân tích rủi ro bắt dao rơi và đề xuất kế hoạch DCA bảo toàn vốn cho 30 ngày tới.`
    : `Connect to BTC Quant read-only MCP (${mcpEndpointUrl}) or Public Snapshot (${publicSnapshotUrl}). Current reading: Spot $${Math.round(livePrice).toLocaleString('en-US')}, MVRV ${unified.mvrv.toFixed(2)}x, Hard Gate v6.1: "${v61HardGate.labelEn}" (Applied ${v61HardGate.appliedMultiplier.toFixed(2)}x vs Optimal Kelly ${v61HardGate.rawOptimalKelly.toFixed(2)}x). Evaluate 30-day downside risk and capital-preserving DCA pacing.`;

  const handleCopyPrompt = () => {
    navigator.clipboard.writeText(aiAnalysisPrompt);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const handleCopyMcp = () => {
    navigator.clipboard.writeText(mcpConfigJson);
    setCopiedMcp(true);
    setTimeout(() => setCopiedMcp(false), 2000);
  };

  const handleSaveBudget = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Math.max(10, Math.min(1_000_000, Number(budgetInput) || 500));
    setBudgetInput(String(num));
    setUserBaseBudget(num);
  };

  const themeOptions: Array<{
    id: ThemePreference;
    labelVi: string;
    labelEn: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'light', labelVi: 'Sáng (Mặc định)', labelEn: 'Light (Default)', icon: Sun },
    { id: 'dark', labelVi: 'Tối', labelEn: 'Dark', icon: Moon },
    {
      id: 'system',
      labelVi: `Theo hệ thống (${resolvedTheme === 'dark' ? 'Tối' : 'Sáng'})`,
      labelEn: `System (${resolvedTheme})`,
      icon: Monitor,
    },
  ];

  return (
    <div className="space-y-6" data-testid="settings-system-page">
      <PlainGuideBanner
        title={isVi ? 'Cài Đặt Cá Nhân, Tích Hợp & Giám Sát Nguồn Dữ Liệu' : 'Personalization, Integrations & Data Health Monitor'}
        description={
          isVi
            ? 'Tùy chỉnh ngân sách DCA, chế độ hiển thị Dễ hiểu / Chuyên sâu, giao diện Sáng / Tối, kết nối Bot Telegram @AtorynBot và kiểm tra tình trạng hoạt động của toàn bộ nguồn dữ liệu.'
            : 'Configure DCA budget, Simple/Pro display mode, 3-state color scheme, Telegram @AtorynBot alerts, and live provider data health.'
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Personal Preferences (7 cols) */}
        <SectionCard
          id="settings-preferences"
          className="lg:col-span-7 scroll-mt-20"
          title={isVi ? 'Tùy Chỉnh Ngân Sách & Hiển Thị' : 'Budget & Display Preferences'}
          action={
            <TrafficLightBadge tone="info" showDot={false}>
              <SlidersHorizontal className="w-3 h-3" /> Local Preferences
            </TrafficLightBadge>
          }
        >
          <div className="space-y-5">
            {/* Monthly Budget Form */}
            <form onSubmit={handleSaveBudget} className="space-y-2">
              <label
                htmlFor="settings-budget-input"
                className="block text-xs font-bold text-[var(--text-primary)]"
              >
                {isVi ? 'Ngân sách mua tích sản cơ sở mỗi kỳ (USD)' : 'Base Periodic DCA Budget (USD)'}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="settings-budget-input"
                  type="number"
                  min={10}
                  max={1000000}
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  className="w-44 px-3 py-2 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] font-mono text-sm font-bold text-[var(--text-primary)]"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
                >
                  {isVi ? 'Lưu ngân sách' : 'Save Budget'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {[100, 250, 500, 1000, 2500, 5000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setBudgetInput(String(preset));
                      setUserBaseBudget(preset);
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold border cursor-pointer ${
                      userBaseBudget === preset
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-card)]'
                    }`}
                  >
                    ${preset.toLocaleString('en-US')}
                  </button>
                ))}
              </div>
            </form>

            {/* DCA Cadence & Complexity Mode */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-card)]">
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-[var(--text-primary)]">
                  {isVi ? 'Chu kỳ giải ngân DCA' : 'DCA Execution Frequency'}
                </div>
                <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5">
                  {(
                    [
                      { id: 'daily', vi: 'Hằng ngày', en: 'Daily' },
                      { id: 'weekly', vi: 'Hằng tuần', en: 'Weekly' },
                      { id: 'monthly', vi: 'Hằng tháng', en: 'Monthly' },
                    ] as { id: ExecutionFrequency; vi: string; en: string }[]
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDcaFrequency(f.id)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                        dcaFrequency === f.id
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {isVi ? f.vi : f.en}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-bold text-[var(--text-primary)]">
                  {isVi ? 'Chế độ trình bày nội dung' : 'Content Explanation Mode'}
                </div>
                <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setExperienceMode('simple')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                      experienceMode === 'simple'
                        ? 'bg-[#16865C] text-white'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {isVi ? 'Dễ hiểu (Người mới)' : 'Simple (Beginner)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setExperienceMode('pro')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                      experienceMode === 'pro'
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {isVi ? 'Chuyên sâu (Quant)' : 'Pro (Quant)'}
                  </button>
                </div>
              </div>
            </div>

            {/* 3-State Theme Control (modern-web-guidance: dark-mode-toggle) + Language + Currency */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[var(--border-card)]">
              <div className="space-y-1.5 sm:col-span-2">
                <div className="text-xs font-bold text-[var(--text-primary)]">
                  {isVi ? 'Giao diện Màu sắc (Sáng / Tối / Hệ thống)' : 'Color Scheme (Light / Dark / System)'}
                </div>
                <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 gap-0.5">
                  {themeOptions.map((opt) => {
                    const Icon = opt.icon;
                    const active = themePreference === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setThemePreference(opt.id)}
                        className={`px-2.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          active
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{isVi ? opt.labelVi : opt.labelEn}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-bold text-[var(--text-primary)]">
                  {isVi ? 'Ngôn ngữ & Tiền tệ' : 'Language & Currency'}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLocale(isVi ? 'en' : 'vi')}
                    className="px-3 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-primary)] cursor-pointer"
                  >
                    {isVi ? 'Tiếng Việt (VI)' : 'English (EN)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrency(currency === 'USD' ? 'VND' : 'USD')}
                    className="px-3 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-xs font-mono font-bold text-[var(--text-primary)] cursor-pointer"
                  >
                    {currency}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </SectionCard>

        {/* Right: Integrations & Quick Tools (5 cols) */}
        <SectionCard
          id="settings-integrations"
          className="lg:col-span-5 scroll-mt-20"
          title={isVi ? 'Tích Hợp & Tiện Ích Nhanh' : 'Integrations & Institutional Tools'}
        >
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => setTelegramModalOpen(true)}
              className="w-full p-3 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 flex items-center justify-between text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Bell className="w-4 h-4 text-[#2563EB]" />
                <div>
                  <div className="text-xs font-bold text-[var(--text-primary)]">
                    {isVi ? 'Bot Cảnh Báo Telegram (@AtorynBot)' : 'Telegram Alert Bot (@AtorynBot)'}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {isVi ? 'Nhận báo động khi điểm mua ≥ 75 hoặc phí mạng rẻ' : 'Alerts when score ≥ 75 or mempool fees drop'}
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-[#2563EB] whitespace-nowrap shrink-0">{isVi ? 'Cấu hình →' : 'Configure →'}</span>
            </button>

            <button
              type="button"
              onClick={() => setBinanceModalOpen(true)}
              className="w-full p-3 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Key className="w-4 h-4 text-[#D97706] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--text-primary)]">
                    {isVi ? 'Đồng Bộ Ví Binance (Read-Only)' : 'Binance Read-Only Sync'}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {isVi ? 'Zero-Knowledge: khóa mã hóa cục bộ trên trình duyệt' : 'Zero-Knowledge client-side encrypted vault'}
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-[#2563EB] whitespace-nowrap shrink-0">{isVi ? 'Kết nối →' : 'Connect →'}</span>
            </button>

            <button
              type="button"
              onClick={() => setForecastLedgerModalOpen(true)}
              className="w-full p-3 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <FileCheck2 className="w-4 h-4 text-[#16865C] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--text-primary)]">
                    {isVi ? 'Sổ Cái Dự Báo & Kiểm Toán Chuỗi Hash' : 'Forecast Ledger & Hash Chain Audit'}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {isVi ? 'Kiểm tra tính toàn vẹn lịch sử dự báo' : 'Verify immutable daily forecast chain'}
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-[#2563EB] whitespace-nowrap shrink-0">{isVi ? 'Mở sổ →' : 'Inspect →'}</span>
            </button>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShareCardModalOpen(true)}
                className="p-2.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-[#2563EB]" />
                <span>{isVi ? 'Xuất Ảnh Báo Cáo' : 'Share Snapshot'}</span>
              </button>
              <button
                type="button"
                onClick={() => setInstitutionalModalOpen(true)}
                className="p-2.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#16865C]" />
                <span>{isVi ? 'Sổ Tay Phương Pháp' : 'Method Playbook'}</span>
              </button>
            </div>
          </div>
        </SectionCard>
      </div>

      {/* Row 1.5: Read-Only JSON API & MCP Server (Pro Integration) */}
      <SectionCard
        id="settings-mcp-api"
        className="scroll-mt-20"
        title={
          <span data-testid="mcp-api-panel" className="inline-flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
            <span>
              {isVi
                ? 'JSON API & MCP Server Đọc D1 Trực Tiếp (Chỉ Đọc · Pro)'
                : 'Read-Only JSON API & MCP Server (D1 Direct · Pro)'}
            </span>
          </span>
        }
        subtitle={
          isVi
            ? 'Kết nối trực tiếp Claude Desktop, Antigravity hoặc Cursor vào bộ nhớ đệm D1 của BTC Quant (100% chỉ đọc, không chứa khóa bí mật).'
            : 'Connect Claude, Antigravity, or Cursor directly to BTC Quant D1 read-only endpoints.'
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="copy-ai-prompt-btn"
              onClick={handleCopyPrompt}
              className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{copiedPrompt ? (isVi ? 'Đã chép Prompt!' : 'Copied Prompt!') : (isVi ? 'Copy Prompt cho AI' : 'Copy AI Prompt')}</span>
            </button>
            <button
              type="button"
              onClick={handleCopyMcp}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedMcp ? <Check className="w-3.5 h-3.5 text-[#16865C]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedMcp ? (isVi ? 'Đã chép JSON!' : 'Copied JSON!') : 'Copy MCP JSON'}</span>
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="space-y-2">
            <div className="font-bold text-[var(--text-primary)]">
              {isVi ? 'Điểm cuối công khai (Chỉ đọc GET/POST):' : 'Public Read-Only Endpoints:'}
            </div>
            <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] font-mono text-[11px] break-all space-y-1">
              <div>
                <span className="text-[#16865C] font-bold">MCP JSON-RPC:</span> {mcpEndpointUrl}
              </div>
              <div>
                <span className="text-[#2563EB] font-bold">Public Snapshot:</span> {publicSnapshotUrl}
              </div>
            </div>
          </div>
          <div className="space-y-2 min-w-0">
            <div className="font-bold text-[var(--text-primary)]">
              {isVi ? 'Cấu hình MCP Client:' : 'MCP Client Configuration:'}
            </div>
            <pre className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] font-mono text-[10.5px] whitespace-pre-wrap break-all text-[var(--text-secondary)]">
              {mcpConfigJson}
            </pre>
          </div>
        </div>
      </SectionCard>

      {/* Cloudflare Free-Tier & D1 Quota Telemetry Card (Spec v4 Hướng A) */}
      <SectionCard
        title={
          isVi
            ? 'Ngân Sách Miễn Phí $0 & Giám Sát Quota (Cloudflare D1 / Workers / Actions)'
            : 'Free-Tier $0 Budget & Quota Telemetry (Cloudflare D1 / Workers / Actions)'
        }
        subtitle={
          isVi
            ? 'Ước tính tiêu thụ theo kiến trúc 3-slot cron (*/10) & cache D1 SWR — số liệu billing thực đối chiếu trực tiếp trên Cloudflare Dashboard.'
            : 'Estimated daily usage from 3-slot cron (*/10) & D1 SWR caching — verify live billing figures in Cloudflare Dashboard.'
        }
        action={
          <div className="inline-flex items-center gap-2 text-[11px]">
            <a href="/status" className="font-semibold text-[#2563EB] hover:underline whitespace-nowrap">{isVi ? 'Trạng thái hệ thống' : 'System status'}</a>
            <a href="/methodology" className="font-semibold text-[#2563EB] hover:underline whitespace-nowrap">{isVi ? 'Phương pháp luận' : 'Methodology'}</a>
          </div>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            {
              label: isVi ? 'D1 Rows Read (ước tính)' : 'D1 Rows Read (est.)',
              val: '~12K / 5M ngày',
              pct: 2,
              tone: 'bg-emerald-500',
              note: isVi ? 'D1 SWR cache chặn quét bảng' : 'Protected by D1 SWR cache',
            },
            {
              label: isVi ? 'D1 Rows Written (ước tính)' : 'D1 Rows Written (est.)',
              val: '~11.5K / 100K ngày',
              pct: 12,
              tone: 'bg-emerald-500',
              note: isVi ? '3-slot cron */10 ghi theo lô' : 'Batched 3-slot */10 cron',
            },
            {
              label: isVi ? 'Workers Requests' : 'Workers Requests',
              val: '< 15K / 100K ngày',
              pct: 15,
              tone: 'bg-sky-500',
              note: isVi ? 'Assets tĩnh không giới hạn' : 'Unlimited static assets',
            },
            {
              label: isVi ? 'GitHub Actions (Public)' : 'GitHub Actions (Public)',
              val: 'Unlimited · 30m Watchdog',
              pct: 10,
              tone: 'bg-emerald-500',
              note: isVi ? 'CI/CD + Eval + Watchdog Telegram' : 'CI/CD + Eval + Telegram Watchdog',
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3 space-y-1.5"
            >
              <div className="text-[11px] font-semibold text-[var(--text-muted)]">{item.label}</div>
              <div className="font-mono font-bold text-[var(--text-primary)] tabular-nums">{item.val}</div>
              <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div className={`h-full rounded-full ${item.tone}`} style={{ width: `${item.pct}%` }} />
              </div>
              <div className="text-[10.5px] text-[var(--text-secondary)]">{item.note}</div>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Row 2: Live Provider Data Health & Persistent Research Reports Archive */}
      <ResearchReportsAndHealthPanel />
    </div>
  );
};
