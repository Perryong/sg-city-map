// The info card: one at a time; whoever opened it gets told when it closes. showCard returns the card's id, and
// updateCard/isOpen take it, so a slow request for a card that has since been replaced changes nothing.
const card = document.getElementById("card"), body = card.querySelector(".body");
let onClose = null, current = 0;

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function showCard(html, closeFn) {
  const prev = onClose; onClose = null; prev?.();
  body.innerHTML = html; card.hidden = false; card.scrollTop = 0; onClose = closeFn || null;
  return ++current;
}
export const isOpen = (id) => id === current && !card.hidden;
// refresh an open card in place; ignored when that card is no longer the one showing
export const updateCard = (id, html) => { if (isOpen(id)) body.innerHTML = html; };
export function hideCard() { card.hidden = true; current++; const f = onClose; onClose = null; f?.(); }
card.querySelector(".x").addEventListener("click", hideCard);
addEventListener("keydown", (e) => { if (e.key === "Escape") hideCard(); });

// room to leave round a fitted view for the card: beside it on wide screens, above it on phones (it sits at the bottom)
export const fitPadding = () => (innerWidth <= 640
  ? { top: 80, bottom: Math.round(innerHeight * 0.5) + 50, left: 20, right: 20 }
  : { top: 90, bottom: 60, left: 60, right: Math.min(400, innerWidth / 2) });
