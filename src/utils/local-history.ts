import type { SavedAudit } from '../types';
import { removeRevisionProgress } from './qa-revisions';

export const historyKey = 'thumbmaster_audits';

// Legacy records stay on this device in the signed-out view. Never claim them on login.
export function belongsTo(audit: SavedAudit, userId: string | null) {
  return (audit.ownerUserId ?? null) === userId;
}

type Change = { add: SavedAudit } | { remove: readonly string[] };

// Re-read at the point of mutation. Never serialize a filtered React snapshot over
// another account's records, or evict old images if a new write exceeds quota.
export function updateHistory(storage: Storage, userId: string | null, change: Change) {
  const records: SavedAudit[] = JSON.parse(storage.getItem(historyKey) ?? '[]');
  if (!Array.isArray(records)) throw new Error('history_unavailable');
  if ('add' in change) {
    if (!belongsTo(change.add,userId) || records.some(r => r?.id === change.add.id)) throw new Error('invalid_owner_or_id');
    storage.setItem(historyKey, JSON.stringify([change.add,...records]));
    return;
  }
  const removed = new Set<string>();
  const remaining = records.filter(r => {
    if (!r || !change.remove.includes(r.id) || !belongsTo(r,userId)) return true;
    removed.add(r.id);
    return false;
  });
  if (remaining.length) storage.setItem(historyKey,JSON.stringify(remaining));
  else storage.removeItem(historyKey);
  for (const id of removed) if (!remaining.some(r => r?.id === id)) removeRevisionProgress(storage,id);
}
