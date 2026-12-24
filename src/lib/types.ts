export const COMPARISON_CONFIDENCE = ['community', 'disputed', 'unconfirmed', 'none'] as const;
export type ComparisonConfidence = (typeof COMPARISON_CONFIDENCE)[number];

/** Does this product exist? (Says nothing about the "smells like" comparison.) */
export const VERIFICATION_STATUS = ['verified', 'third_party', 'unverified'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUS)[number];

export type PriceSource = 'manual' | 'api';

/** Catalog fields the user has hand-edited; refreshes will not touch these. */
export const CATALOG_FIELDS = [
  'name',
  'comparison_fragrance',
  'comparison_confidence',
  'scent_profile',
  'verification_status',
  'source_url',
] as const;
export type CatalogField = (typeof CATALOG_FIELDS)[number];

export interface Fragrance {
  id: number;
  brand: string;
  name: string;
  catalog_key: string;
  comparison_fragrance: string | null;
  comparison_confidence: ComparisonConfidence;
  scent_profile: string | null;
  price: number | null;
  price_source: PriceSource | null;
  price_updated_at: string | null;
  amazon_url: string | null;
  purchased: boolean;
  purchase_date: string | null;
  purchase_price: number | null;
  notes: string | null;
  /** Marked as wanted. Kept after buying, so unticking Owned brings it back; see `isWished`. */
  wishlist: boolean;
  /** Key of the user's own photo in the photo store (src/lib/photos.ts). */
  photo_id: string | null;
  verification_status: VerificationStatus;
  source_url: string | null;
  catalog_source: string | null;
  manual_fields: CatalogField[];
  created_at: string;
  updated_at: string;
  last_checked_at: string | null;
}

/** On the wishlist: wanted, and not bought yet. */
export const isWished = (f: Fragrance): boolean => f.wishlist && !f.purchased;

/**
 * A record read from a file. Backups made before the wishlist and photos existed don't have those
 * fields, and a missing field must leave the saved value alone rather than clear it.
 */
export type ImportedFragrance = Omit<Fragrance, 'wishlist' | 'photo_id'> & Partial<Pick<Fragrance, 'wishlist' | 'photo_id'>>;

export type SyncStatus = 'running' | 'success' | 'partial' | 'failed';
export type SyncTrigger = 'auto' | 'manual' | 'cron' | 'test';

export interface SyncDetails {
  added: string[];
  updated: { name: string; fields: string[] }[];
  providers: { id: string; ok: boolean; items: number; error?: string }[];
  pricing: string;
}

export interface SyncRecord {
  id: number;
  started_at: string;
  completed_at: string | null;
  status: SyncStatus;
  trigger: SyncTrigger;
  added_count: number;
  updated_count: number;
  error_message: string | null;
  details: SyncDetails | null;
}

export interface RefreshState {
  running: boolean;
  step: string | null;
  lastSuccessAt: string | null;
  lastRun: SyncRecord | null;
}
