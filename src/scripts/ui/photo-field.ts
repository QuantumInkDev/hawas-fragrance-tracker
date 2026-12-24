/** The photo slot in a fragrance's drawer: the drawn bottle until the user adds their own photo. */
import { getPhoto, savePhotos } from '../../lib/photos';
import type { Fragrance } from '../../lib/types';
import { el } from './dom';
import { makeFlacon } from './flacon';
import { toast } from './toast';

const MAX_SIDE = 900;
const JPEG_QUALITY = 0.82;

/**
 * Shrink a picked image to a small JPEG. Redrawing it also drops everything the camera embedded
 * in the file, including the location.
 */
async function shrink(file: File): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('That image couldn’t be read. Try a JPEG or PNG.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser couldn’t process the image.');
  ctx.fillStyle = '#fff'; // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
}

export interface PhotoField {
  node: HTMLElement;
  /** Show the fragrance's current photo. Does nothing if it's already showing. */
  show(f: Fragrance): void;
}

/** `save` links a photo (or null) to the fragrance, and returns false if that couldn't be saved. */
export function makePhotoField(save: (photoId: string | null) => boolean): PhotoField {
  const image = el('img', { class: 'photo-image', alt: '' });
  const flacon = makeFlacon();
  const frame = el('div', { class: 'photo-frame' }, [flacon, image]);
  const input = el('input', { type: 'file', accept: 'image/*', tabindex: '-1', 'aria-hidden': 'true' });
  const pick = el('button', { type: 'button', class: 'btn' });
  const remove = el('button', { type: 'button', class: 'btn btn-ghost', text: 'Remove' });
  image.hidden = input.hidden = remove.hidden = true;

  let name = '';
  let shown: string | null | undefined; // undefined until the first `show`

  function render(data: string | null): void {
    image.hidden = !data;
    flacon.hidden = !!data;
    if (data) image.src = data;
    else image.removeAttribute('src');
    image.alt = data ? `Your photo of ${name}` : '';
  }

  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    pick.disabled = true;
    try {
      const id = crypto.randomUUID();
      const data = await shrink(file);
      await savePhotos(new Map([[id, data]]));
      if (save(id)) toast(`Photo added to ${name}`);
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : 'The photo couldn’t be saved.', 'error');
    } finally {
      pick.disabled = false;
    }
  });
  remove.addEventListener('click', () => {
    const previous = shown ?? null;
    if (!save(null)) return;
    pick.focus();
    toast('Photo removed', 'ok', { label: 'Undo', run: () => save(previous) });
  });

  return {
    node: el('div', { class: 'photo' }, [
      frame,
      el('div', { class: 'photo-side' }, [
        el('div', { class: 'photo-actions' }, [pick, remove, input]),
        el('p', { class: 'hint', text: 'Kept in this browser and in your backup file. Never uploaded.' }),
      ]),
    ]),
    show(f) {
      name = f.name;
      flacon.classList.toggle('owned', f.purchased);
      pick.textContent = f.photo_id ? 'Replace photo' : 'Add photo';
      pick.setAttribute('aria-label', `${pick.textContent}: ${name}`);
      remove.setAttribute('aria-label', `Remove photo: ${name}`);
      remove.hidden = !f.photo_id;
      if (f.photo_id === shown) return;
      const wanted = (shown = f.photo_id);
      if (!wanted) return render(null);
      void getPhoto(wanted)
        .catch(() => null)
        .then((data) => {
          if (shown === wanted) render(data); // ignore a slow read that's been overtaken
        });
    },
  };
}
