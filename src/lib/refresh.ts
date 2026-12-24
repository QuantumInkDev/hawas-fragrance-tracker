import type { Collection, CatalogOps, CatalogPatch } from './collection';
import { getDefaultProviders } from './catalog';
import type { CatalogItem, CatalogProvider } from './catalog';
import { catalogKey } from './names';
import type { RefreshState, SyncDetails, SyncStatus, SyncTrigger } from './types';

export const REFRESH_MAX_AGE_MS = 24 * 3600_000;
/** After a failed attempt, page loads wait this long before retrying automatically. */
export const AUTO_RETRY_BACKOFF_MS = 30 * 60 * 1000;

export interface RefreshOptions {
  trigger: SyncTrigger;
  providers?: CatalogProvider[];
  onStep?: (step: string) => void;
}

export type RefreshOutcome =
  | { kind: 'already_running' }
  | { kind: 'completed'; syncId: number; status: Exclude<SyncStatus, 'running'>; details: SyncDetails; error: string | null };

/** Merge one provider's items. Only catalog metadata is written, never personal fields. */
function mergeItems(ops: CatalogOps, provider: CatalogProvider, items: CatalogItem[], seen: Set<string>, details: SyncDetails, now: string): void {
  for (const item of items) {
    const key = `${item.brand}\u0000${catalogKey(item.name)}`;
    if (seen.has(key)) continue; // an earlier (higher-priority) provider already handled it
    seen.add(key);

    const patch: CatalogPatch = {};
    if (item.scent_profile) patch.scent_profile = item.scent_profile;
    if (item.comparison_fragrance !== undefined) patch.comparison_fragrance = item.comparison_fragrance;
    if (item.comparison_confidence) patch.comparison_confidence = item.comparison_confidence;
    if (provider.trust === 'official') {
      patch.verification_status = 'verified';
      patch.source_url = item.source_url;
    }

    const existing = ops.find(item.brand, item.name);
    if (existing) {
      const changed = ops.patch(existing.id, patch, provider.id, now);
      if (changed.length) details.updated.push({ name: existing.name, fields: changed });
    } else if (provider.trust === 'official') {
      const inserted = ops.insert({ brand: item.brand, name: item.name, comparison_fragrance: null, comparison_confidence: 'none', ...patch }, provider.id, now);
      if (inserted) details.added.push(inserted.name);
    }
  }
}

export async function runRefresh(collection: Collection, opts: RefreshOptions): Promise<RefreshOutcome> {
  const syncId = collection.beginSync(opts.trigger);
  if (syncId === null) return { kind: 'already_running' };

  const step = opts.onStep ?? (() => {});
  const details: SyncDetails = { added: [], updated: [], providers: [], pricing: '' };
  const errors: string[] = [];
  let status: Exclude<SyncStatus, 'running'> = 'failed';

  try {
    const providers = opts.providers ?? getDefaultProviders();
    const now = new Date().toISOString();
    const seen = new Set<string>();

    for (const provider of providers) {
      step(`Checking ${provider.label}…`);
      try {
        const items = await provider.fetchItems();
        collection.catalogBatch((ops) => mergeItems(ops, provider, items, seen, details, now));
        details.providers.push({ id: provider.id, ok: true, items: items.length });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push(`${provider.label}: ${message}`);
        details.providers.push({ id: provider.id, ok: false, items: 0, error: message });
      }
    }

    const okCount = details.providers.filter((p) => p.ok).length;
    if (providers.length === 0) errors.push('No catalog sources are enabled.');
    status = okCount === 0 ? 'failed' : okCount < providers.length || errors.length ? 'partial' : 'success';
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    status = 'failed';
  } finally {
    try {
      collection.finishSync(syncId, { status, details, error: errors.length ? errors.join(' | ') : null });
    } catch {
      /* storage refused; the stale marker expires on its own */
    }
    step(status === 'failed' ? 'Refresh failed' : 'Refresh complete');
  }
  return { kind: 'completed', syncId, status, details, error: errors.length ? errors.join(' | ') : null };
}

export type AutoDecision = { run: true } | { run: false; reason: 'running' | 'fresh' | 'backoff' };

/** Should opening the page trigger a refresh? Only when the catalog is older than 24 h. */
export function shouldAutoRefresh(collection: Collection, now = Date.now()): AutoDecision {
  if (collection.isSyncRunning(now)) return { run: false, reason: 'running' };
  const last = collection.lastSuccessfulSync();
  if (last?.completed_at && now - Date.parse(last.completed_at) < REFRESH_MAX_AGE_MS) return { run: false, reason: 'fresh' };
  const attempt = collection.lastSync();
  if (attempt?.status === 'failed' && now - Date.parse(attempt.started_at) < AUTO_RETRY_BACKOFF_MS) return { run: false, reason: 'backoff' };
  return { run: true };
}

export function getRefreshState(collection: Collection, localRun: { step: string | null } | null): RefreshState {
  const running = !!localRun || collection.isSyncRunning();
  return {
    running,
    step: localRun ? localRun.step : running ? 'Refreshing in another tab…' : null,
    lastSuccessAt: collection.lastSuccessfulSync()?.completed_at ?? null,
    lastRun: collection.lastSync(),
  };
}
