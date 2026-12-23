// The info card: one at a time; whoever opened it gets told when it closes. showCard returns the card's id, and
// updateCard/isOpen take it, so a slow request for a card that has since been replaced changes nothing.
const card = document.getElementById("card"), body = card.querySelector(".body");
let onClose = null, current = 0, currentSel = null, opener = null;

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let opened = null;
// showCard and hideCard call this once the card is shown or closed, so the address can record what is open
export function onCardOpen(fn) { opened = fn; }
export function cardSel() { return currentSel; }

const copyBtn = document.createElement("button");
copyBtn.type = "button";
copyBtn.className = "copy-link";
copyBtn.textContent = "Copy link";
card.insertBefore(copyBtn, card.querySelector(".x"));
let copyTimer = 0;
copyBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    copyBtn.textContent = "Copied";
  } catch {
    copyBtn.textContent = "Couldn't copy";
  }
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { copyBtn.textContent = "Copy link"; }, 1000);
});

export function followButton(kind, id) {
  return `<button type="button" class="follow" data-follow-kind="${esc(kind)}" data-follow-id="${esc(id)}" aria-label="Follow" aria-pressed="false">Follow</button>`;
}

export function showCard(html, closeFn, sel) {
  const focused = document.activeElement;
  if (card.hidden || !card.contains(focused)) opener = focused;
  const prev = onClose; onClose = null; prev?.();
  body.innerHTML = html; card.hidden = false; card.scrollTop = 0; onClose = closeFn || null;
  currentSel = sel?.kind && sel.id != null && String(sel.id) !== "" ? { kind: sel.kind, id: String(sel.id) } : null;
  copyBtn.hidden = !currentSel;   // only a card the link reopens offers the link
  const heading = body.querySelector("h2");
  heading.id = "card-heading";
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  opened?.(true);
  return ++current;
}
export const isOpen = (id) => id === current && !card.hidden;
export function refreshCardContent(container, html) {
  const active = document.activeElement;
  const hadFocus = container.contains(active);
  const key = active?.dataset.focusKey;
  container.innerHTML = html;
  if (!hadFocus) return;
  const next = key && container.querySelector(`[data-focus-key="${CSS.escape(key)}"]`);
  (next || document.getElementById("card-heading")).focus({ preventScroll: !!next });
}
export function updateCard(id, html) {
  if (isOpen(id)) refreshCardContent(body.querySelector(".card-details"), html);
}
export function hideCard() {
  if (card.hidden) return false;
  const restoreFocus = card.contains(document.activeElement);
  card.hidden = true; current++; const f = onClose; onClose = null; currentSel = null; f?.(); opened?.(false);
  if (restoreFocus) {
    const layers = document.getElementById("layers-btn");
    if (opener?.getClientRects().length && opener !== document.body) opener.focus({ preventScroll: true });
    else if (opener?.closest("#layer-panel") && layers?.getClientRects().length) layers.focus({ preventScroll: true });
    else document.querySelector(".maplibregl-canvas")?.focus({ preventScroll: true });
  }
  opener = null;
  return true;
}
card.querySelector(".x").addEventListener("click", hideCard);

// room to leave round a fitted view for the card: beside it on wide screens, above it on phones (it sits at the bottom)
export const fitPadding = () => (innerWidth <= 640
  ? { top: 80, bottom: Math.round(innerHeight * 0.5) + 50, left: 20, right: 20 }
  : { top: 90, bottom: 60, left: 60, right: Math.min(400, innerWidth / 2) });
