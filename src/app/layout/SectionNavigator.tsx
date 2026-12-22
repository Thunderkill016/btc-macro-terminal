import { useRef, useState } from 'react';

// Resolve headings when the user opens the menu so lazily rendered panels and
// language changes are reflected without observing every live ticker update.
export function SectionNavigator({ vi }: { vi: boolean }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  return <>
    <button className="section-jump" data-testid="section-jump" type="button"
      aria-haspopup="dialog" onClick={() => {
        setHeadings(Array.from(document.querySelectorAll<HTMLElement>('#main-content h2'))
          .filter(h => h.getClientRects().length && h.textContent?.trim()));
        modal.current?.showModal();
      }}>
      <span className="sr-only sm:not-sr-only">{vi ? 'Đến mục' : 'Jump to'}</span> ↓
    </button>
    <dialog ref={modal} className="section-index" aria-label={vi ? 'Mục trên trang' : 'Page sections'}>
      <header>
        <strong>{vi ? 'Trên trang này' : 'On this page'}</strong>
        <button type="button" onClick={() => modal.current?.close()}>{vi ? 'Đóng' : 'Close'} · Esc</button>
      </header>
      {headings.map((heading, index) =>
        <button type="button" key={index} onClick={() => {
          modal.current?.close();
          if (!heading.isConnected) return;
          heading.tabIndex = -1;
          heading.focus({preventScroll: true});
          heading.scrollIntoView({block: 'start'});
        }}>
          <span>{String(index + 1).padStart(2, '0')}</span> {heading.textContent}
        </button>)}
      {!headings.length && <p>{vi ? 'Chưa có mục hiển thị' : 'No visible sections yet'}</p>}
    </dialog>
  </>;
}
