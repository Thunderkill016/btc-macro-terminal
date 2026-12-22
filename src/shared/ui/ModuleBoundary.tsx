import React, { useLayoutEffect, useRef } from 'react';

interface Props {
  children: React.ReactNode;
  vi: boolean;
  onClose?: () => void;
}

function Recovery({ vi, onClose }: Omit<Props, 'children'>) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  const message = (
    <div data-testid="module-recovery" className="space-y-3 p-4 text-sm">
      <p role="alert">{vi ? 'Không mở được phần này. Bạn có thể tải lại trang để thử lại.'
        : 'This section could not open. Reload the page to try again.'}</p>
      <div className="flex flex-wrap items-center gap-3">
        {onClose && <button className="rounded-lg border px-4 py-2" type="button" onClick={onClose}>
          {vi ? 'Đóng' : 'Close'}
        </button>}
        <button className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-white" type="button"
          onClick={() => window.location.reload()}>
          {vi ? 'Tải lại trang' : 'Reload page'}
        </button>
      </div>
    </div>
  );
  const style = 'rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] text-[var(--text-primary)]';
  return onClose ? (
    <dialog ref={dialog} className={style + ' m-auto max-w-sm backdrop:bg-slate-950/60'}
      aria-label={vi ? 'Lỗi tải nội dung' : 'Content unavailable'}
      onCancel={e => { e.preventDefault(); onClose(); }}>
      {message}
    </dialog>
  ) : <div className={style}>{message}</div>;
}

// Suspense covers pending imports. A rejected import also needs a render boundary.
// Remount on route change or close. Never auto-reload over an unsaved form.
export class ModuleBoundary extends React.Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed
      ? <Recovery vi={this.props.vi} onClose={this.props.onClose} />
      : this.props.children;
  }
}
