/** The lit display case: one bottle per fragrance, filled with color when owned. */
import { isWished } from '../../lib/types';
import type { Fragrance } from '../../lib/types';
import { reduceMotion } from './browser';
import { byId, el, icon } from './dom';
import { makeFlacon, paintGlass } from './flacon';
import { shortDate } from './format';

interface Slot {
  button: HTMLButtonElement;
  flacon: HTMLSpanElement;
}

function shelfStatus(f: Fragrance): string {
  if (f.purchased) return f.purchase_date ? `on your shelf since ${shortDate(`${f.purchase_date}T12:00:00`)}` : 'on your shelf';
  return f.wishlist ? 'on your wishlist' : 'not on your shelf yet';
}

export function createShelf(onSelect: (id: number) => void): { render(list: Fragrance[]): void } {
  const shelf = byId<HTMLDivElement>('shelf');
  const caption = byId<HTMLSpanElement>('shelf-hover');
  const slots = new Map<number, Slot>();
  let current = new Map<number, Fragrance>();
  let painted = false;
  let filled = false;

  function makeSlot(id: number): Slot {
    const flacon = makeFlacon();
    const tag = el('span', { class: 'wish-tag' }, [icon('heart')]);
    const button = el('button', { type: 'button', class: 'shelf-slot', tabindex: '-1' }, [flacon, tag]);
    button.addEventListener('click', () => onSelect(id));
    button.addEventListener('mouseenter', () => {
      const f = current.get(id);
      if (f) caption.replaceChildren(el('strong', { text: f.name }), `, ${shelfStatus(f)}`);
    });
    button.addEventListener('mouseleave', () => caption.replaceChildren());
    return { button, flacon };
  }

  /** The one orchestrated moment: owned bottles fill with color, one after another. */
  function fillInTurn(): void {
    filled = true;
    let turn = 0;
    for (const f of current.values()) {
      if (!f.purchased) continue;
      const flacon = slots.get(f.id)?.flacon;
      flacon?.style.setProperty('--delay', `${reduceMotion.matches ? 0 : 250 + turn++ * 90}ms`);
      flacon?.classList.add('owned');
    }
  }

  return {
    render(list) {
      current = new Map(list.map((f) => [f.id, f]));
      for (const id of [...slots.keys()]) if (!current.has(id)) slots.delete(id);

      const buttons = list.map((f) => {
        const slot = slots.get(f.id) ?? makeSlot(f.id);
        slots.set(f.id, slot);
        paintGlass(slot.flacon, f);
        slot.button.title = f.name;
        slot.button.classList.toggle('wished', isWished(f));
        if (filled && slot.flacon.classList.contains('owned') !== f.purchased) {
          slot.flacon.style.setProperty('--delay', '0ms');
          slot.flacon.classList.toggle('owned', f.purchased);
        }
        return slot.button;
      });
      if (shelf.children.length !== buttons.length || buttons.some((b, i) => shelf.children[i] !== b)) shelf.replaceChildren(...buttons);

      if (!painted) {
        painted = true;
        requestAnimationFrame(() => requestAnimationFrame(fillInTurn));
      }
    },
  };
}
