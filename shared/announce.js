// Shared by the admin modal and server.js so both apply the same limits.
export const MAX_WORDS = 30;
export const countWords = (s) => (String(s || '').match(/\S+/g) || []).length;
/** Cuts off everything after the 30th word. */
export function limitWords(s, max = MAX_WORDS) {
  const words = [...String(s).matchAll(/\S+/g)];
  return words.length > max ? s.slice(0, words[max - 1].index + words[max - 1][0].length) : s;
}
export const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
export const MAX_IMAGE_CHARS = 400_000;   // about 290 KB, safely inside Firestore's 1 MB document limit
