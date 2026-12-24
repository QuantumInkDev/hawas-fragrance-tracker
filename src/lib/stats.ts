import { isWished } from './types';
import type { Fragrance } from './types';

export interface MoneyTotal {
  total: number;
  /** Items with no usable price — the total excludes them, so it's a lower bound. */
  missing: number;
  /** Purchased items whose purchase price is missing, so the current price was used. */
  estimated: number;
}

export interface CollectionStats {
  tracked: number;
  purchased: number;
  remaining: number;
  spent: MoneyTotal;
  wished: number;
  wishlistCost: MoneyTotal;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Missing prices are never counted as $0. */
export function computeStats(list: readonly Fragrance[]): CollectionStats {
  const owned = list.filter((f) => f.purchased);
  const wished = list.filter(isWished);

  const spent: MoneyTotal = { total: 0, missing: 0, estimated: 0 };
  for (const f of owned) {
    if (f.purchase_price != null) spent.total += f.purchase_price;
    else if (f.price != null) {
      spent.total += f.price;
      spent.estimated++;
    } else spent.missing++;
  }

  const wishlistCost: MoneyTotal = { total: 0, missing: 0, estimated: 0 };
  for (const f of wished) {
    if (f.price != null) wishlistCost.total += f.price;
    else wishlistCost.missing++;
  }

  spent.total = round2(spent.total);
  wishlistCost.total = round2(wishlistCost.total);
  return { tracked: list.length, purchased: owned.length, remaining: list.length - owned.length, spent, wished: wished.length, wishlistCost };
}
