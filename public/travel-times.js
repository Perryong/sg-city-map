import { esc, isOpen, showCard, updateCard } from "./ui.js";

function segments({ segments: rows }) {
  return `<table aria-label="Estimated time per segment">
    <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Time</th></tr></thead>
    <tbody>${rows.map(({ from, to, minutes }) =>
      `<tr><td>${esc(from)}</td><td>${esc(to)}</td><td>${minutes} min</td></tr>`).join("")}</tbody>
  </table>`;
}

export function initTravelTimes() {
  const button = document.getElementById("travel-times-btn");
  button.addEventListener("click", async () => {
    const cardId = showCard(`<h2>Expressway travel times</h2>
      <div class="card-details" aria-live="polite"><p>Loading estimates…</p></div>`);
    try {
      const response = await fetch("/api/travel-times", { signal: AbortSignal.timeout(12_000) });
      if (!response.ok) throw new Error("Travel times unavailable");
      const { directions } = await response.json();
      if (!isOpen(cardId)) return;
      if (!directions.length) {
        updateCard(cardId, "<p>LTA is currently reporting no estimates.</p>");
        return;
      }
      const choices = directions.map(({ road, toward }, index) =>
        `<option value="${index}">${esc(road)} towards ${esc(toward)}</option>`).join("");
      updateCard(cardId, `<label for="travel-direction">Expressway and direction</label>
        <select id="travel-direction">${choices}</select>
        <div id="travel-segments">${segments(directions[0])}</div>
        <p class="note">Segment estimates from <a href="https://datamall.lta.gov.sg/content/datamall/en/dynamic-data.html">LTA DataMall</a>, refreshed about every five minutes.</p>`);
      const select = document.getElementById("travel-direction");
      select.addEventListener("change", () => {
        document.getElementById("travel-segments").innerHTML = segments(directions[select.value]);
      });
    } catch {
      updateCard(cardId, "<p>LTA estimates are unavailable. Reopen this card to try again.</p>");
    }
  });
  return (visible) => { button.hidden = !visible; };
}
