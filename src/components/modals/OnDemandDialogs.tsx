import { Suspense, lazy, type ReactNode } from 'react';
import { ModuleBoundary } from '../../shared/ui/ModuleBoundary';
import { useTerminalStore } from '../../store/useTerminalStore';

// Lazy-loaded on-demand dialogs & modals
const ShareCardModal = lazy(() =>
  import('./ShareCardModal').then((m) => ({ default: m.ShareCardModal }))
);
const TelegramAlertModal = lazy(() =>
  import('./TelegramAlertModal').then((m) => ({ default: m.TelegramAlertModal }))
);
const SelfCustodySwapModal = lazy(() =>
  import('./SelfCustodySwapModal').then((m) => ({ default: m.SelfCustodySwapModal }))
);
const BinanceApiModal = lazy(() =>
  import('./BinanceApiModal').then((m) => ({ default: m.BinanceApiModal }))
);
const AddTransactionModal = lazy(() =>
  import('./AddTransactionModal').then((m) => ({ default: m.AddTransactionModal }))
);
const InstitutionalPlaybookModal = lazy(() =>
  import('./InstitutionalPlaybookModal').then((m) => ({
    default: m.InstitutionalPlaybookModal,
  }))
);
const ForecastLedgerModal = lazy(() =>
  import('./ForecastLedgerModal').then((m) => ({
    default: m.ForecastLedgerModal,
  }))
);

function DialogSlot({ open, close, children }: { open: boolean; close: () => void; children: ReactNode }) {
  const vi = useTerminalStore(s => s.locale === 'vi');
  if (!open) return null;
  return (
    <ModuleBoundary vi={vi} onClose={close}>
      <Suspense fallback={<div role="status" className="fixed bottom-4 left-4 z-50 rounded-lg bg-slate-900 p-3 text-sm text-white">
        {vi ? 'Đang tải…' : 'Loading…'}
        <button className="ml-3 underline" onClick={close}>{vi ? 'Hủy' : 'Cancel'}</button>
      </div>}>
        {children}
      </Suspense>
    </ModuleBoundary>
  );
}

export function OnDemandDialogs() {
  const get = useTerminalStore.getState;
  const share = useTerminalStore(s => s.shareCardModalOpen);
  const telegram = useTerminalStore(s => s.telegramModalOpen);
  const custody = useTerminalStore(s => s.selfCustodyModalOpen);
  const binance = useTerminalStore(s => s.binanceModalOpen);
  const transaction = useTerminalStore(s => s.addTransactionModalOpen);
  const playbook = useTerminalStore(s => s.institutionalModalOpen);
  const ledger = useTerminalStore(s => s.forecastLedgerModalOpen);
  const closeLedger = () => get().setForecastLedgerModalOpen(false);

  return <>
    <DialogSlot open={share} close={() => get().setShareCardModalOpen(false)}>
      <ShareCardModal />
    </DialogSlot>
    <DialogSlot open={telegram} close={() => get().setTelegramModalOpen(false)}>
      <TelegramAlertModal />
    </DialogSlot>
    <DialogSlot open={custody} close={() => get().setSelfCustodyModalOpen(false)}>
      <SelfCustodySwapModal />
    </DialogSlot>
    <DialogSlot open={binance} close={() => get().setBinanceModalOpen(false)}>
      <BinanceApiModal />
    </DialogSlot>
    <DialogSlot open={transaction} close={() => get().setAddTransactionModalOpen(false)}>
      <AddTransactionModal />
    </DialogSlot>
    <DialogSlot open={playbook} close={() => get().setInstitutionalModalOpen(false)}>
      <InstitutionalPlaybookModal />
    </DialogSlot>
    <DialogSlot open={ledger} close={closeLedger}>
      <ForecastLedgerModal isOpen={ledger} onClose={closeLedger} />
    </DialogSlot>
  </>;
}
