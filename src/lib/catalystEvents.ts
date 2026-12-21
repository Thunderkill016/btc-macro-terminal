import type { RealNewsItem } from '../infrastructure/api/realDataService';

export const OPEN_CATALYST_EVENT = 'btc:open-catalyst-dossier';

export function openCatalystDossier(item: RealNewsItem): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<RealNewsItem>(OPEN_CATALYST_EVENT, { detail: item }));
}
