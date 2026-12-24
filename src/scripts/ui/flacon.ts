/** Bottles drawn in CSS, each in its real glass color (see src/data/glass.ts). */
import { CLEAR_GLASS, GLASS } from '../../data/glass';
import { catalogKey } from '../../lib/names';
import type { Fragrance } from '../../lib/types';
import { el } from './dom';

const glassByKey = new Map(Object.entries(GLASS).map(([name, g]) => [catalogKey(name), g]));
const glassFor = (f: Fragrance) => glassByKey.get(f.catalog_key) ?? CLEAR_GLASS;

export function paintGlass(node: HTMLElement, f: Fragrance): void {
  const g = glassFor(f);
  node.style.setProperty('--g1', g.top);
  node.style.setProperty('--g2', g.bottom);
  node.style.setProperty('--cap', g.cap);
}

/** An abstract Hawas flacon: ridged cap, rounded shoulders, thick base. Liquid fills when owned. */
export function makeFlacon(): HTMLSpanElement {
  return el('span', { class: 'flacon', 'aria-hidden': 'true' }, [
    el('span', { class: 'cap' }),
    el('span', { class: 'glass' }, [el('span', { class: 'liquid' }), el('span', { class: 'label' })]),
  ]);
}
