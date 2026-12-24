/**
 * Glass and cap colors for the shelf, sampled from real product photos (never guessed).
 * Official: the bottle-only shot on rasasistore.com or imrasasi.com (products.json, 2026-11-26).
 * Supplied: product images collected by hand for bottles the official stores don't show (2026-11-27).
 * Anything not listed here is drawn as clear glass.
 */
export interface Glass {
  top: string;
  bottom: string;
  cap: string;
  source: 'official' | 'supplied';
}

export const GLASS: Record<string, Glass> = {
  'Hawas Atlantis': { top: '#1E7791', bottom: '#1D2C45', cap: '#837D77', source: 'official' },
  'Hawas Black': { top: '#474746', bottom: '#2B2C2B', cap: '#1D1E1C', source: 'official' },
  'Hawas Blanche': { top: '#E5E5E4', bottom: '#E4DFD0', cap: '#CDCDCD', source: 'official' },
  'Hawas Boa': { top: '#31433E', bottom: '#223731', cap: '#293B3C', source: 'official' },
  'Hawas Crystelle': { top: '#D8D3D3', bottom: '#CBC6C3', cap: '#8B898D', source: 'official' },
  'Hawas For Her Éclat': { top: '#EAC5CA', bottom: '#E3B6BD', cap: '#938C8A', source: 'official' },
  'Hawas Fire': { top: '#AF101C', bottom: '#261720', cap: '#181818', source: 'official' },
  'Hawas for Her': { top: '#EB820E', bottom: '#F4B35D', cap: '#897049', source: 'official' },
  'Hawas for Him (Original)': { top: '#BA92C6', bottom: '#D0BBD7', cap: '#231F1F', source: 'official' },
  'Hawas Ice': { top: '#A69FC0', bottom: '#282F46', cap: '#C1C0BE', source: 'official' },
  'Hawas Pink': { top: '#D70B13', bottom: '#D40334', cap: '#B8B5B3', source: 'official' },
  'Hawas Rouge': { top: '#B4463C', bottom: '#A63A33', cap: '#3F3D3C', source: 'official' },
  'Hawas Sapphire': { top: '#050384', bottom: '#090379', cap: '#D9D9D9', source: 'official' },
  'Hawas Venom': { top: '#1E1D1D', bottom: '#55463E', cap: '#272522', source: 'official' },
  'Hawas Viper': { top: '#B59167', bottom: '#AB8859', cap: '#8E6133', source: 'official' },
  'Hawas Elixir': { top: '#976334', bottom: '#F4C89A', cap: '#A27956', source: 'supplied' },
  'Hawas Kobra': { top: '#30312C', bottom: '#31322D', cap: '#262626', source: 'supplied' },
  'Hawas Nautilus': { top: '#009DED', bottom: '#A5FEF8', cap: '#747474', source: 'supplied' },
  'Hawas London': { top: '#7DA6F3', bottom: '#F0B6D6', cap: '#666666', source: 'supplied' },
  'Hawas Verde': { top: '#F8EE66', bottom: '#94ECAF', cap: '#C09A3E', source: 'supplied' },
  'Hawas Tropical': { top: '#74F2CC', bottom: '#53E0B5', cap: '#C9C8D1', source: 'supplied' },
  'Hawas Malibu': { top: '#181818', bottom: '#4FC8C6', cap: '#262324', source: 'supplied' },
  'Hawas Diva': { top: '#772945', bottom: '#843562', cap: '#E7BC82', source: 'supplied' },
  'Hawas Chrome': { top: '#B7BAC2', bottom: '#CCCDD1', cap: '#818286', source: 'supplied' },
  'Hawas Gold Digger': { top: '#2E61A3', bottom: '#0C2A6B', cap: '#6F6F6F', source: 'supplied' },
  'Hawas Highness': { top: '#D5D3D4', bottom: '#E3E3E5', cap: '#908D8B', source: 'supplied' },
  'Hawas La Mer': { top: '#B0DDF4', bottom: '#12DF99', cap: '#3F3F3F', source: 'supplied' },
  'Hawas Overdose': { top: '#CD673E', bottom: '#C45F3B', cap: '#080708', source: 'supplied' },
  'Hawas Love': { top: '#A00205', bottom: '#750206', cap: '#D2B47D', source: 'supplied' },
  'Hawas Majestic': { top: '#8D0000', bottom: '#9D0102', cap: '#C4A574', source: 'supplied' },
  'Hawas Thunder': { top: '#C7CED8', bottom: '#899BA9', cap: '#121621', source: 'supplied' },
  'Hawas Exotic': { top: '#EBC262', bottom: '#EBC978', cap: '#4A4640', source: 'supplied' },
  'Hawas Private Dulce': { top: '#BE3F08', bottom: '#A93A08', cap: '#58544B', source: 'supplied' },
  'Hawas Private Luceo': { top: '#0A6266', bottom: '#073B3A', cap: '#4A4841', source: 'supplied' },
  'Hawas Private Terra': { top: '#54453B', bottom: '#362C26', cap: '#141414', source: 'supplied' },
  'Hawas Glitz': { top: '#E4CBC8', bottom: '#E6CAC8', cap: '#9A7A4E', source: 'supplied' },
  'Hawas Ice Freeze': { top: '#BDE6FD', bottom: '#ADDEFE', cap: '#7FC2E6', source: 'supplied' },
  'Hawas Lava Gold': { top: '#F4E3B9', bottom: '#D2B68A', cap: '#8A7F69', source: 'supplied' },
  'Hawas Reina': { top: '#0C0509', bottom: '#DB28CA', cap: '#828282', source: 'supplied' },
};

export const CLEAR_GLASS: Omit<Glass, 'source'> = { top: '#E7E3EE', bottom: '#CFC8DA', cap: '#B9B5BF' };
