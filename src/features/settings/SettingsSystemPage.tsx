import React, { useState } from 'react';
import {
  Bell,
  BookOpen,
  FileCheck2,
  Key,
  Moon,
  Monitor,
  Share2,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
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
          className="lg:col-span-7"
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
                    ${preset.toLocaleString()}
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
          className="lg:col-span-5"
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
              <span className="text-xs font-semibold text-[#2563EB]">{isVi ? 'Cấu hình →' : 'Configure →'}</span>
            </button>

            <button
              type="button"
              onClick={() => setBinanceModalOpen(true)}
              className="w-full p-3 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 flex items-center justify-between text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Key className="w-4 h-4 text-[#D97706]" />
                <div>
                  <div className="text-xs font-bold text-[var(--text-primary)]">
                    {isVi ? 'Đồng Bộ Ví Binance (Read-Only)' : 'Binance Read-Only Sync'}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {isVi ? 'Zero-Knowledge: khóa mã hóa cục bộ trên trình duyệt' : 'Zero-Knowledge client-side encrypted vault'}
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-[#2563EB]">{isVi ? 'Kết nối →' : 'Connect →'}</span>
            </button>

            <button
              type="button"
              onClick={() => setForecastLedgerModalOpen(true)}
              className="w-full p-3 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 flex items-center justify-between text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <FileCheck2 className="w-4 h-4 text-[#16865C]" />
                <div>
                  <div className="text-xs font-bold text-[var(--text-primary)]">
                    {isVi ? 'Sổ Cái Dự Báo & Kiểm Toán Chuỗi Hash' : 'Forecast Ledger & Hash Chain Audit'}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {isVi ? 'Kiểm tra tính toàn vẹn lịch sử dự báo' : 'Verify immutable daily forecast chain'}
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-[#2563EB]">{isVi ? 'Mở sổ →' : 'Inspect →'}</span>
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

      {/* Row 2: Live Provider Data Health & Persistent Research Reports Archive */}
      <ResearchReportsAndHealthPanel />
    </div>
  );
};
