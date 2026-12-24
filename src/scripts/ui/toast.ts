import { icons } from '../../lib/icons';
import { reduceMotion } from './browser';
import { byId, el } from './dom';

const toastsEl = byId<HTMLDivElement>('toasts');

/**
 * Short notices. A toast with an action (Undo) stays at least 10 s and never times out while it is
 * hovered, focused, or the page is hidden.
 */
export function toast(message: string, kind: 'ok' | 'error' = 'ok', action?: { label: string; run: () => void }): void {
  const glyph = el('span', { class: 'toast-icon', 'aria-hidden': 'true' });
  glyph.innerHTML = icons[kind === 'error' ? 'alert' : 'check'];
  const t = el('div', { class: `toast${kind === 'error' ? ' error' : ''}` }, [glyph, el('span', { class: 'toast-text', text: message })]);
  let remaining = action ? 10_000 : kind === 'error' ? 6000 : 3000;
  let gone = false;
  const dismiss = () => {
    if (gone) return;
    gone = true;
    clearInterval(tick);
    t.classList.add('leaving');
    setTimeout(() => t.remove(), reduceMotion.matches ? 0 : 180);
  };
  const tick = window.setInterval(() => {
    const held = document.hidden || t.matches(':hover') || t.contains(document.activeElement);
    if (!held) remaining -= 250;
    if (remaining <= 0) dismiss();
  }, 250);
  if (action) {
    const btn = el('button', { type: 'button', class: 'toast-action', text: action.label });
    btn.addEventListener('click', () => {
      action.run();
      dismiss();
    });
    t.append(btn);
  }
  toastsEl.append(t);
}
