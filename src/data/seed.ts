import type { ComparisonConfidence, VerificationStatus } from '../lib/types';

export interface SeedFragrance {
  name: string;
  comparison: string | null;
  confidence: ComparisonConfidence;
  verification: VerificationStatus;
  source_url: string | null;
}

/**
 * Bump when adding entries. Seeding only inserts names that don't already exist,
 * and only runs once per version, so deleted fragrances are never resurrected.
 *
 * Comparisons are community "smells like" claims, NOT official clones:
 *   community   – widely repeated by reviewers/retailers
 *   disputed    – several competing comparisons
 *   unconfirmed – thin or single-source claim
 *   none        – no established comparison
 *
 * verification describes whether the product itself is listed:
 *   verified    – official Rasasi store listing (rasasistore.com / imrasasi.com)
 *   third_party – fragrance database or retailer listing only (checked Nov 2026)
 *   unverified  – weak or no evidence found
 */
export const SEED_VERSION = 2;

const RS = 'https://rasasistore.com/products/';
const IM = 'https://imrasasi.com/products/';

export const SEED_FRAGRANCES: SeedFragrance[] = [
  { name: 'Hawas for Him (Original)', comparison: 'Rabanne Invictus / Invictus Aqua', confidence: 'disputed', verification: 'verified', source_url: `${RS}hawas-for-him` },
  { name: 'Hawas for Her', comparison: 'Lancôme La Vie Est Belle', confidence: 'community', verification: 'verified', source_url: `${RS}hawas-for-her` },
  { name: 'Hawas Ice', comparison: 'Rabanne Invictus Aqua 2018', confidence: 'community', verification: 'verified', source_url: `${RS}hawas-ice` },
  { name: 'Hawas Black', comparison: 'Nishane Hacivat / Creed Aventus', confidence: 'disputed', verification: 'verified', source_url: `${IM}hawas-black-edp-100-ml` },
  { name: 'Hawas Elixir', comparison: 'JPG Le Male Elixir', confidence: 'community', verification: 'verified', source_url: `${IM}hawas-elixir-unisex-100-ml` },
  { name: 'Hawas Fire', comparison: 'Gissah Imperial Valley', confidence: 'community', verification: 'verified', source_url: `${RS}hawas-fire` },
  { name: 'Hawas Kobra', comparison: 'Louis Vuitton Imagination', confidence: 'community', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/rasasi/hawas-kobra' },
  { name: 'Hawas Verde', comparison: 'Xerjoff Torino21 / Torino22', confidence: 'disputed', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-verde' },
  { name: 'Hawas Tropical', comparison: 'JPG Le Beau Paradise Garden', confidence: 'community', verification: 'third_party', source_url: 'https://www.superdrug.com/fragrance/fragrance-for-him/mens-aftershave/rasasi-hawas-tropical-100ml-edp-spray/p/mp-00478192' },
  { name: 'Hawas Malibu', comparison: 'JPG Le Beau Le Parfum', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-malibu' },
  { name: 'Hawas Atlantis', comparison: 'Rabanne Invictus Legend', confidence: 'community', verification: 'verified', source_url: `${RS}hawas-atlantis-for-him` },
  { name: 'Hawas Viper', comparison: 'Nasomatto Black Afgano', confidence: 'community', verification: 'verified', source_url: `${RS}hawas-viper-for-him` },
  { name: 'Hawas Pink', comparison: "Kilian Love, Don't Be Shy", confidence: 'community', verification: 'verified', source_url: `${RS}hawas-pink` },
  { name: 'Hawas Diva', comparison: 'Valentino Donna Born in Roma Intense', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-diva-diva' },
  { name: 'Hawas For Her Éclat', comparison: 'Parfums de Marly Delina', confidence: 'community', verification: 'verified', source_url: `${IM}hawas-elixir-unisex-100-ml-copy` },
  { name: 'Hawas Chrome', comparison: 'Xerjoff Erba Gold / Erba Pura', confidence: 'disputed', verification: 'third_party', source_url: 'https://www.fragrancenet.com/cologne/rasasi/rasasi-hawas-chrome/eau-de-parfum' },
  { name: 'Hawas Gold Digger', comparison: 'JPG Ultra Male', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.gulftoday.ae/business/2026/08/23/rasasi-expands-hawas-collection-with-new-gold-digger-fragrance' },
  { name: 'Hawas London', comparison: 'Ex Nihilo Brompton Immortals', confidence: 'community', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-london-london' },
  { name: 'Hawas Sapphire', comparison: 'Ex Nihilo Blue Talisman', confidence: 'community', verification: 'verified', source_url: `${RS}hawas-sapphire` },
  { name: 'Hawas Nautilus', comparison: 'Xerjoff 40 Knots', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-nautilus-nautilus' },
  { name: 'Hawas La Mer', comparison: 'Louis Vuitton Pacific Chill', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.notino.co.uk/rasasi/hawas-la-mer-eau-de-parfum-for-men/' },
  { name: 'Hawas Overdose', comparison: 'Parfums de Marly Althaïr', confidence: 'community', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-overdose-overdose' },
  { name: 'Hawas Highness', comparison: 'Sospiro Vibrato / Bvlgari Tygar', confidence: 'disputed', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-highness-highness' },
  { name: 'Hawas Majestic', comparison: 'MFK Baccarat Rouge 540 Extrait', confidence: 'unconfirmed', verification: 'unverified', source_url: 'https://www.kruidvat.nl/rasasi-hawas-majestic-100-ml/p/mp-00068610' },
  { name: 'Hawas Lava Gold', comparison: 'Initio Oud for Greatness', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-lava-gold-lava-gold' },
  { name: 'Hawas Thunder', comparison: "YSL MYSLF L'Absolu", confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-thunder-thunder/reviews/688420' },
  { name: 'Hawas Exotic', comparison: 'JPG Le Male Elixir Absolu', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.fragrancenet.com/es/cologne/rasasi/rasasi-hawas-exotic/eau-de-parfum' },
  { name: 'Hawas Glitz', comparison: 'Amouage Guidance / BDK Impadia', confidence: 'disputed', verification: 'third_party', source_url: 'https://www.giftexpress.com/hawas-glitz-gxp-16862.html' },
  { name: 'Hawas Reina', comparison: "Rabanne Olympéa Absolu / Kilian Love, Don't Be Shy", confidence: 'disputed', verification: 'third_party', source_url: 'https://www.parfumo.com/Perfumes/Rasasi/hawas-reina-reina' },
  { name: 'Hawas Boa', comparison: null, confidence: 'none', verification: 'verified', source_url: `${RS}hawas-for-him-boa-limited-edition` },
  { name: 'Hawas Ice Freeze', comparison: 'Louis Vuitton Afternoon Swim', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.intenseoud.com/en-gb/products/hawas-ice-freeze-eau-de-parfum-spray-100ml-3-38-oz-by-rasasi' },
  { name: 'Hawas Crystelle', comparison: 'Viktor&Rolf Spicebomb family', confidence: 'unconfirmed', verification: 'verified', source_url: `${IM}im-rasasi-hawas-crystelle` },
  { name: 'Hawas Blanche', comparison: 'Hawas Ice / Dumont Nitro Red', confidence: 'disputed', verification: 'verified', source_url: `${IM}im-rasasi-hawas-blanche` },
  { name: 'Hawas Venom', comparison: 'Maison Crivelli Oud Maracujá', confidence: 'community', verification: 'verified', source_url: `${RS}hawas-venom` },
  { name: 'Hawas Rouge', comparison: null, confidence: 'none', verification: 'verified', source_url: `${IM}hawas-rouge` },
  { name: 'Hawas Private Terra', comparison: 'Parfums de Marly Carlisle', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.intenseoud.com/products/hawas-private-terra-luceo-dulce-extrait-de-parfum-spray-100ml-3-38-oz-by-rasasi' },
  { name: 'Hawas Private Luceo', comparison: 'Sospiro Vibrato', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.giftexpress.com/hawas-private-luceo-gxp-16850.html' },
  { name: 'Hawas Private Dulce', comparison: 'Escapade Gourmande (unconfirmed)', confidence: 'unconfirmed', verification: 'third_party', source_url: 'https://www.perfume.com/rasasi/rasasi-hawas-private-dulce/women-perfume' },
];
