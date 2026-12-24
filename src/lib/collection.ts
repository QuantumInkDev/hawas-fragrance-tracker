/**
 * The collection, stored in the browser (localStorage). Pure TypeScript with an injectable
 * storage so the same code runs in tests.
 *
 * Durability rules:
 * - Every write is copy-on-write: the change is applied to a copy, saved, and only then becomes
 *   the live state. If the browser refuses the write, nothing changes and the caller gets a
 *   StorageError (the UI never shows an edit as saved when it wasn't).
 * - Before each write the latest saved copy is re-read, so two open tabs never overwrite each
 *   other's edits.
 * - Unreadable saved data is never discarded: it's copied to a side key before starting fresh.
 * - The stored format is versioned; older versions are migrated after a copy is kept.
 */
import { catalogKey } from './names';
import { SEED_FRAGRANCES, SEED_VERSION } from '../data/seed';
import { CATALOG_FIELDS } from './types';
import type {
  CatalogField,
  ComparisonConfidence,
  Fragrance,
  ImportedFragrance,
  PriceSource,
  SyncDetails,
  SyncRecord,
  SyncStatus,
  SyncTrigger,
  VerificationStatus,
} from './types';

export const STORAGE_KEY = 'hawas.collection';
export const BACKUP_FORMAT = 'hawas-tracker-backup';
const DATA_FORMAT = 'hawas-tracker-local';
export const DATA_VERSION = 2;
const HISTORY_LIMIT = 20;
/** A refresh "running" marker older than this is from a closed tab and no longer blocks. */
export const STALE_RUN_MS = 3 * 60 * 1000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** In-memory storage for tests, and the fallback when the browser blocks localStorage. */
export class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  failWrites = false;
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('QuotaExceededError');
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
}

export class StorageError extends Error {
  constructor(message = 'Your browser refused to save this change (storage full, or blocked in this mode). It was not saved.') {
    super(message);
    this.name = 'StorageError';
  }
}

export class DuplicateNameError extends Error {
  constructor(name: string) {
    super(`A fragrance named "${name}" already exists.`);
    this.name = 'DuplicateNameError';
  }
}

export interface Tombstone {
  brand: string;
  catalog_key: string;
  deleted_at: string;
}

export interface CollectionData {
  format: typeof DATA_FORMAT;
  version: number;
  /** Increments on every save. */
  rev: number;
  seed_version: number;
  next_id: number;
  fragrances: Fragrance[];
  /** Fragrances the user deleted; catalog refreshes won't add them back. */
  deleted: Tombstone[];
  sync_history: SyncRecord[];
  last_export_at: string | null;
  /** First personal change not yet covered by a backup (drives the backup reminder). */
  unbacked_since: string | null;
}

export type LoadIssue =
  | { kind: 'corrupt'; preservedAs: string }
  | { kind: 'newer'; version: number }
  | null;

/** Fields a user may set. */
export interface FragranceInput {
  name?: string;
  comparison_fragrance?: string | null;
  comparison_confidence?: ComparisonConfidence;
  scent_profile?: string | null;
  price?: number | null;
  amazon_url?: string | null;
  purchased?: boolean;
  purchase_date?: string | null;
  purchase_price?: number | null;
  notes?: string | null;
  wishlist?: boolean;
  photo_id?: string | null;
  verification_status?: VerificationStatus;
  source_url?: string | null;
}

/** The ONLY fields a catalog refresh may write. Personal fields are deliberately absent. */
export interface CatalogPatch {
  comparison_fragrance?: string | null;
  comparison_confidence?: ComparisonConfidence;
  scent_profile?: string | null;
  verification_status?: VerificationStatus;
  source_url?: string | null;
}
const CATALOG_PATCH_COLUMNS = [
  'comparison_fragrance',
  'comparison_confidence',
  'scent_profile',
  'verification_status',
  'source_url',
] as const satisfies readonly (keyof CatalogPatch & CatalogField)[];

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: 1;
  schema_version: number;
  exported_at: string;
  fragrances: Fragrance[];
  /** The user's photos as data URLs, by `photo_id`. */
  photos: Record<string, string>;
}

export interface ImportResult {
  inserted: number;
  updated: number;
  removed: number;
}

/**
 * Upgrades from version N to N+1 live at index N-1. Append only; never edit a shipped one.
 * A copy of the pre-migration data is kept under `${key}.pre-v${N}`.
 */
const MIGRATIONS: ((d: Record<string, unknown>) => void)[] = [
  // v1 → v2: wishlist and photos.
  (d) => {
    d.fragrances = (d.fragrances as Record<string, unknown>[]).map((f) => ({ ...f, wishlist: false, photo_id: null }));
  },
];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nowIso = () => new Date().toISOString();

function emptyData(): CollectionData {
  return {
    format: DATA_FORMAT,
    version: DATA_VERSION,
    rev: 0,
    seed_version: 0,
    next_id: 1,
    fragrances: [],
    deleted: [],
    sync_history: [],
    last_export_at: null,
    unbacked_since: null,
  };
}

function looksValid(d: Record<string, unknown>): boolean {
  return (
    d.format === DATA_FORMAT &&
    typeof d.version === 'number' &&
    Array.isArray(d.fragrances) &&
    Array.isArray(d.deleted) &&
    Array.isArray(d.sync_history) &&
    typeof d.next_id === 'number'
  );
}

export class Collection {
  private data: CollectionData = emptyData();
  private lastRaw: string | null = null;
  /** Set when saved data came from a newer app version: we refuse to write over it. */
  readOnly = false;
  loadIssue: LoadIssue = null;
  /** True once the browser has refused a write (private mode, storage full or disabled). */
  writeFailed = false;

  constructor(
    private readonly storage: StorageLike,
    private readonly key = STORAGE_KEY,
  ) {}

  /* ---------------------------------------------------------------- */
  /* Loading / saving                                                  */
  /* ---------------------------------------------------------------- */

  /** Read saved data (or start fresh), migrate, and seed. Call once at startup. */
  load(): this {
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      this.writeFailed = true;
    }
    if (raw === null) {
      this.data = emptyData();
    } else {
      const parsed = this.parse(raw);
      if (parsed === 'newer') return this;
      if (parsed === null) {
        const preservedAs = `${this.key}.unreadable.${Date.now()}`;
        try {
          this.storage.setItem(preservedAs, raw);
        } catch {
          /* best effort */
        }
        this.loadIssue = { kind: 'corrupt', preservedAs };
        this.data = emptyData();
      } else {
        this.data = parsed;
        this.lastRaw = raw;
      }
    }
    if (this.data.seed_version < SEED_VERSION) {
      try {
        this.mutate((d) => this.seedInto(d), { personal: false });
      } catch {
        // Storage refused the write: keep working in memory; the UI warns that nothing will be kept.
        this.seedInto(this.data);
        this.writeFailed = true;
      }
    }
    return this;
  }

  /** Returns parsed+migrated data, null if unreadable, or 'newer' (sets readOnly). */
  private parse(raw: string): CollectionData | null | 'newer' {
    let obj: unknown;
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!isRecord(obj) || !looksValid(obj)) return null;
    const version = obj.version as number;
    if (version > DATA_VERSION) {
      this.readOnly = true;
      this.loadIssue = { kind: 'newer', version };
      this.data = obj as unknown as CollectionData;
      this.lastRaw = raw;
      return 'newer';
    }
    if (version < DATA_VERSION) {
      try {
        this.storage.setItem(`${this.key}.pre-v${version}`, raw);
      } catch {
        /* best effort */
      }
      for (let v = version; v < DATA_VERSION; v++) MIGRATIONS[v - 1](obj);
      obj.version = DATA_VERSION;
    }
    return obj as unknown as CollectionData;
  }

  /**
   * Adopt changes another tab saved. Returns true when something changed.
   * Called before every write, and by the UI on the `storage` event.
   */
  syncFromStorage(): boolean {
    let raw: string | null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      return false;
    }
    if (raw === null || raw === this.lastRaw) return false;
    const parsed = this.parse(raw);
    if (parsed === null || parsed === 'newer') return parsed === 'newer';
    this.data = parsed;
    this.lastRaw = raw;
    return true;
  }

  private mutate<T>(fn: (d: CollectionData) => T, { personal = true } = {}): T {
    if (this.readOnly) {
      throw new StorageError('This browser has data from a newer version of the tracker. Reload the page to get the latest version.');
    }
    this.syncFromStorage();
    const draft = structuredClone(this.data);
    const result = fn(draft);
    draft.rev++;
    if (personal && !draft.unbacked_since) draft.unbacked_since = nowIso();
    const raw = JSON.stringify(draft);
    try {
      this.storage.setItem(this.key, raw);
    } catch {
      this.writeFailed = true;
      throw new StorageError();
    }
    this.writeFailed = false;
    this.data = draft;
    this.lastRaw = raw;
    return result;
  }

  /** The saved state, for undo. */
  snapshot(): CollectionData {
    return structuredClone(this.data);
  }

  /** Put back a snapshot (undo delete / undo import). Keeps refresh history. */
  restore(snap: CollectionData): void {
    this.mutate((d) => {
      const history = d.sync_history;
      const rev = d.rev;
      Object.assign(d, structuredClone(snap));
      d.sync_history = history;
      d.rev = rev;
    });
  }

  get rev(): number {
    return this.data.rev;
  }
  get lastExportAt(): string | null {
    return this.data.last_export_at;
  }
  get unbackedSince(): string | null {
    return this.data.unbacked_since;
  }

  /* ---------------------------------------------------------------- */
  /* Seeding                                                           */
  /* ---------------------------------------------------------------- */

  private seedInto(d: CollectionData): number {
    if (d.seed_version >= SEED_VERSION) return 0;
    const now = nowIso();
    let inserted = 0;
    for (const s of SEED_FRAGRANCES) {
      const key = catalogKey(s.name);
      if (findIn(d, 'Rasasi', key) || isTombstonedIn(d, 'Rasasi', key)) continue;
      d.fragrances.push({
        ...blank(d.next_id++, 'Rasasi', s.name, now),
        catalog_key: key,
        comparison_fragrance: s.comparison,
        comparison_confidence: s.confidence,
        verification_status: s.verification,
        source_url: s.source_url,
        catalog_source: 'seed',
      });
      inserted++;
    }
    d.seed_version = SEED_VERSION;
    return inserted;
  }

  /* ---------------------------------------------------------------- */
  /* Reading                                                           */
  /* ---------------------------------------------------------------- */

  list(): Fragrance[] {
    return [...this.data.fragrances].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  }

  get(id: number): Fragrance | null {
    return this.data.fragrances.find((f) => f.id === id) ?? null;
  }

  findByKey(brand: string, key: string): Fragrance | null {
    return findIn(this.data, brand, key);
  }

  isTombstoned(brand: string, key: string): boolean {
    return isTombstonedIn(this.data, brand, key);
  }

  /* ---------------------------------------------------------------- */
  /* User edits                                                        */
  /* ---------------------------------------------------------------- */

  create(input: FragranceInput & { name: string }, brand = 'Rasasi'): Fragrance {
    return this.mutate((d) => {
      const name = input.name.trim();
      const key = catalogKey(name);
      if (findIn(d, brand, key)) throw new DuplicateNameError(name);
      const now = nowIso();
      const f: Fragrance = {
        ...blank(d.next_id++, brand, name, now),
        catalog_key: key,
        comparison_fragrance: input.comparison_fragrance ?? null,
        comparison_confidence: input.comparison_confidence ?? (input.comparison_fragrance ? 'unconfirmed' : 'none'),
        scent_profile: input.scent_profile ?? null,
        price: input.price ?? null,
        price_source: input.price != null ? 'manual' : null,
        price_updated_at: input.price != null ? now : null,
        amazon_url: input.amazon_url ?? null,
        purchased: input.purchased ?? false,
        purchase_date: input.purchase_date ?? null,
        purchase_price: input.purchase_price ?? null,
        notes: input.notes ?? null,
        wishlist: input.wishlist ?? false,
        photo_id: input.photo_id ?? null,
        verification_status: input.verification_status ?? 'unverified',
        source_url: input.source_url ?? null,
        catalog_source: 'user',
        manual_fields: CATALOG_FIELDS.filter((c) => input[c] !== undefined && input[c] !== null),
      };
      d.fragrances.push(f);
      d.deleted = d.deleted.filter((t) => !(t.brand === brand && t.catalog_key === key));
      return f;
    });
  }

  /** Apply a user edit. Catalog fields edited by hand are locked against future refreshes. */
  update(id: number, patch: FragranceInput): Fragrance | null {
    if (!this.get(id)) return null;
    return this.mutate((d) => {
      const f = d.fragrances.find((x) => x.id === id);
      if (!f) return null;
      const now = nowIso();
      let changed = false;
      for (const [k, v] of Object.entries(patch) as [keyof FragranceInput, FragranceInput[keyof FragranceInput]][]) {
        if (v === undefined) continue;
        if (k === 'name') {
          const name = String(v).trim();
          const key = catalogKey(name);
          const clash = findIn(d, f.brand, key);
          if (clash && clash.id !== id) throw new DuplicateNameError(name);
          f.name = name;
          f.catalog_key = key;
        } else {
          (f as unknown as Record<string, unknown>)[k] = v;
        }
        changed = true;
      }
      if (patch.price !== undefined) {
        f.price_source = patch.price === null ? null : ('manual' satisfies PriceSource);
        f.price_updated_at = patch.price === null ? null : now;
      }
      const touched = CATALOG_FIELDS.filter((c) => patch[c] !== undefined);
      if (touched.length) f.manual_fields = Array.from(new Set([...f.manual_fields, ...touched]));
      if (changed) f.updated_at = now;
      return { ...f };
    });
  }

  delete(id: number): boolean {
    if (!this.get(id)) return false;
    return this.mutate((d) => {
      const f = d.fragrances.find((x) => x.id === id);
      if (!f) return false;
      d.fragrances = d.fragrances.filter((x) => x.id !== id);
      d.deleted = d.deleted.filter((t) => !(t.brand === f.brand && t.catalog_key === f.catalog_key));
      d.deleted.push({ brand: f.brand, catalog_key: f.catalog_key, deleted_at: nowIso() });
      return true;
    });
  }

  /* ---------------------------------------------------------------- */
  /* Catalog writes (refresh only)                                   */
  /* ---------------------------------------------------------------- */

  /**
   * Merge catalog data in one save. `apply` receives helpers that can only write catalog
   * columns or insert new catalog entries.
   */
  catalogBatch<T>(apply: (ops: CatalogOps) => T): T {
    return this.mutate((d) => apply(new CatalogOps(d)), { personal: false });
  }

  /* ---------------------------------------------------------------- */
  /* Refresh history / lock                                            */
  /* ---------------------------------------------------------------- */

  /** Claim the refresh lock. Returns the run id, or null if a run (maybe in another tab) is active. */
  beginSync(trigger: SyncTrigger, now = new Date()): number | null {
    return this.mutate(
      (d) => {
        const staleBefore = new Date(now.getTime() - STALE_RUN_MS).toISOString();
        for (const r of d.sync_history) {
          if (r.status === 'running' && r.started_at < staleBefore) {
            r.status = 'failed';
            r.completed_at = now.toISOString();
            r.error_message = 'Abandoned (the tab was closed before it finished)';
          }
        }
        if (d.sync_history.some((r) => r.status === 'running')) return null;
        const id = (d.sync_history.reduce((m, r) => Math.max(m, r.id), 0) || 0) + 1;
        d.sync_history.push({
          id,
          started_at: now.toISOString(),
          completed_at: null,
          status: 'running',
          trigger,
          added_count: 0,
          updated_count: 0,
          error_message: null,
          details: null,
        });
        d.sync_history = d.sync_history.slice(-HISTORY_LIMIT);
        return id;
      },
      { personal: false },
    );
  }

  finishSync(id: number, result: { status: Exclude<SyncStatus, 'running'>; details: SyncDetails; error: string | null }): void {
    this.mutate(
      (d) => {
        const r = d.sync_history.find((x) => x.id === id);
        if (!r) return;
        r.completed_at = nowIso();
        r.status = result.status;
        r.added_count = result.details.added.length;
        r.updated_count = result.details.updated.length;
        r.error_message = result.error;
        r.details = result.details;
      },
      { personal: false },
    );
  }

  lastSync(): SyncRecord | null {
    return this.data.sync_history.at(-1) ?? null;
  }

  lastSuccessfulSync(): SyncRecord | null {
    return (
      this.data.sync_history
        .filter((r) => (r.status === 'success' || r.status === 'partial') && r.completed_at)
        .sort((a, b) => (a.completed_at ?? '').localeCompare(b.completed_at ?? ''))
        .at(-1) ?? null
    );
  }

  isSyncRunning(now = Date.now()): boolean {
    const staleBefore = new Date(now - STALE_RUN_MS).toISOString();
    return this.data.sync_history.some((r) => r.status === 'running' && r.started_at >= staleBefore);
  }

  /* ---------------------------------------------------------------- */
  /* Backup / restore                                                  */
  /* ---------------------------------------------------------------- */

  exportBackup(photos: Record<string, string> = {}): BackupFile {
    return {
      format: BACKUP_FORMAT,
      version: 1,
      schema_version: DATA_VERSION,
      exported_at: nowIso(),
      fragrances: this.list(),
      photos,
    };
  }

  /** Record that the user downloaded a backup (clears the reminder). */
  markExported(at = nowIso()): void {
    this.mutate(
      (d) => {
        d.last_export_at = at;
        d.unbacked_since = null;
      },
      { personal: false },
    );
  }

  /**
   * Restore validated entries. `merge` upserts by name and keeps everything else; `replace`
   * makes the collection match the file exactly. With `columns` (one set per entry), matching
   * entries only take those fields (spreadsheet imports carry a subset of fields).
   */
  importEntries(entries: ImportedFragrance[], mode: 'merge' | 'replace', columns?: readonly ReadonlySet<keyof Fragrance>[]): ImportResult {
    return this.mutate((d) => {
      const result: ImportResult = { inserted: 0, updated: 0, removed: 0 };
      if (mode === 'replace') {
        const incoming = new Set(entries.map((f) => `${f.brand}\u0000${catalogKey(f.name)}`));
        const before = d.fragrances.length;
        d.fragrances = d.fragrances.filter((f) => incoming.has(`${f.brand}\u0000${f.catalog_key}`));
        result.removed = before - d.fragrances.length;
        d.deleted = [];
      }
      for (const [i, imported] of entries.entries()) {
        // Replacing resets fields the file doesn't have; merging leaves them as they are.
        const entry = mode === 'replace' ? withDefaults(imported) : imported;
        const key = catalogKey(entry.name);
        const existing = findIn(d, entry.brand, key);
        if (existing) {
          let changed: boolean;
          if (columns?.[i]) changed = copyColumns(existing, entry, columns[i]);
          else {
            const before = JSON.stringify(existing);
            Object.assign(existing, { ...entry, id: existing.id, catalog_key: key });
            changed = JSON.stringify(existing) !== before;
          }
          if (changed) result.updated++;
        } else {
          d.fragrances.push({ ...withDefaults(entry), id: d.next_id++, catalog_key: key });
          result.inserted++;
        }
        d.deleted = d.deleted.filter((t) => !(t.brand === entry.brand && t.catalog_key === key));
      }
      return result;
    });
  }
}

/** Refresh-only writes. Exposes no way to touch personal fields. */
export class CatalogOps {
  constructor(private readonly d: CollectionData) {}

  find(brand: string, name: string): Fragrance | null {
    return findIn(this.d, brand, catalogKey(name));
  }

  /** Write catalog metadata, skipping fields the user edited by hand. Returns changed fields. */
  patch(id: number, patch: CatalogPatch, providerId: string, checkedAt: string): string[] {
    const f = this.d.fragrances.find((x) => x.id === id);
    if (!f) return [];
    const changed: string[] = [];
    for (const col of CATALOG_PATCH_COLUMNS) {
      const v = patch[col];
      if (v === undefined || f.manual_fields.includes(col)) continue;
      if ((f[col] ?? null) !== (v ?? null)) {
        (f as unknown as Record<string, unknown>)[col] = v ?? null;
        changed.push(col);
      }
    }
    f.last_checked_at = checkedAt;
    if (changed.length) {
      f.updated_at = checkedAt;
      f.catalog_source = providerId;
    }
    return changed;
  }

  insert(data: { name: string; brand: string } & CatalogPatch, providerId: string, now: string): Fragrance | null {
    const key = catalogKey(data.name);
    if (findIn(this.d, data.brand, key) || isTombstonedIn(this.d, data.brand, key)) return null;
    const f: Fragrance = {
      ...blank(this.d.next_id++, data.brand, data.name, now),
      catalog_key: key,
      comparison_fragrance: data.comparison_fragrance ?? null,
      comparison_confidence: data.comparison_confidence ?? 'none',
      scent_profile: data.scent_profile ?? null,
      verification_status: data.verification_status ?? 'unverified',
      source_url: data.source_url ?? null,
      catalog_source: providerId,
      last_checked_at: now,
    };
    this.d.fragrances.push(f);
    return f;
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function blank(id: number, brand: string, name: string, now: string): Fragrance {
  return {
    id,
    brand,
    name,
    catalog_key: catalogKey(name),
    comparison_fragrance: null,
    comparison_confidence: 'none',
    scent_profile: null,
    price: null,
    price_source: null,
    price_updated_at: null,
    amazon_url: null,
    purchased: false,
    purchase_date: null,
    purchase_price: null,
    notes: null,
    wishlist: false,
    photo_id: null,
    verification_status: 'unverified',
    source_url: null,
    catalog_source: null,
    manual_fields: [],
    created_at: now,
    updated_at: now,
    last_checked_at: null,
  };
}

function withDefaults(entry: ImportedFragrance): Fragrance {
  return { wishlist: false, photo_id: null, ...entry };
}

function findIn(d: CollectionData, brand: string, key: string): Fragrance | null {
  return d.fragrances.find((f) => f.brand === brand && f.catalog_key === key) ?? null;
}

function isTombstonedIn(d: CollectionData, brand: string, key: string): boolean {
  return d.deleted.some((t) => t.brand === brand && t.catalog_key === key);
}

/** Spreadsheet import: copy only the columns the file had, locking hand-changed catalog fields. */
function copyColumns(target: Fragrance, src: ImportedFragrance, columns: ReadonlySet<keyof Fragrance>): boolean {
  const now = nowIso();
  let changed = false;
  for (const col of columns) {
    if (col === 'id' || col === 'catalog_key' || col === 'brand' || col === 'name') continue;
    const before = target[col];
    const after = src[col];
    if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) continue;
    (target as unknown as Record<string, unknown>)[col] = after;
    changed = true;
    if ((CATALOG_FIELDS as readonly string[]).includes(col) && !target.manual_fields.includes(col as CatalogField)) {
      target.manual_fields = [...target.manual_fields, col as CatalogField];
    }
    if (col === 'price') {
      target.price_source = after === null ? null : 'manual';
      target.price_updated_at = after === null ? null : now;
    }
  }
  if (changed) target.updated_at = now;
  return changed;
}
