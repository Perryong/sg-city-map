const MINUTE = 60_000;
export const REPLAY_WINDOW = 60 * MINUTE;
const MAX_AGE = 2 * MINUTE;
const FEEDS = { taxis: "taxis", planes: "planes", incidents: "traffic incidents" };
const TIME = new Intl.DateTimeFormat("en-SG", {
  timeZone: "Asia/Singapore", hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

export const replayTime = (at) => TIME.format(at) + " SGT";

// Each entry is { at: receipt time in ms, data: the successful feed snapshot }.
export function replayHistory() {
  const samples = [];
  function prune(now) {
    while (samples.length && samples[0].at < now - REPLAY_WINDOW) samples.shift();
  }
  return {
    capture(at, sample) {
      prune(at);
      if (samples.length && Math.floor(at / MINUTE) <= Math.floor(samples.at(-1).at / MINUTE)) return;
      samples.push({ at, data: sample() });
    },
    frame(at, now) {
      prune(now);
      if (at == null || at < now - REPLAY_WINDOW || at > now) return null;
      return samples.findLast((s) => s.at <= at && at - s.at <= MAX_AGE) ?? null;
    },
  };
}

export function initReplay(onChange) {
  const opened = Date.now();
  const history = Object.fromEntries(Object.keys(FEEDS).map((feed) => [feed, replayHistory()]));
  const controls = document.getElementById("time-controls");
  const panel = document.getElementById("replay");
  const toggle = document.getElementById("replay-toggle");
  const slider = document.getElementById("replay-time");
  const when = document.getElementById("replay-when");
  const nowButton = document.getElementById("replay-now");
  const gap = document.getElementById("replay-gap");
  let at = null, queued = 0;
  const earliest = (now) => Math.max(opened, now - REPLAY_WINDOW);
  const frame = (feed) => history[feed].frame(at, Date.now());

  function paint() {
    const label = at == null ? "Now" : replayTime(at);
    when.textContent = label;
    slider.setAttribute("aria-valuetext", label);
    nowButton.disabled = at == null;
    const missing = at == null ? [] : Object.entries(FEEDS).filter(([feed]) => !frame(feed)).map(([, label]) => label);
    const message = missing.length ? "No capture for " + missing.join(", ") + " at this time." : "";
    if (gap.textContent !== message) gap.textContent = message;
  }

  function select(next) {
    if (next === at) return;
    const modeChanged = (at == null) !== (next == null);
    at = next;
    document.body.classList.toggle("replaying", at != null);
    paint();
    onChange(modeChanged);
  }

  function updateRange() {
    const end = Date.now();
    const start = earliest(end);
    slider.min = Math.floor(start / 1000);
    slider.max = Math.ceil(end / 1000);
    if (at != null && at < start) select(start);
    slider.value = at == null ? slider.max : Math.floor(at / 1000);
    paint();
  }

  toggle.addEventListener("click", () => {
    const show = panel.hidden;
    panel.hidden = !show;
    controls.classList.toggle("vehicle-controls", show);
    toggle.setAttribute("aria-expanded", String(show));
    toggle.textContent = show ? "Weather" : "Vehicle replay";
    if (show) updateRange();
    else {
      cancelAnimationFrame(queued);
      queued = 0;
      select(null);
    }
  });
  slider.addEventListener("input", () => {
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      select(slider.value === slider.max ? null : Math.max(earliest(Date.now()), slider.valueAsNumber * 1000));
    });
  });
  nowButton.addEventListener("click", () => {
    cancelAnimationFrame(queued);
    queued = 0;
    select(null);
    updateRange();
    slider.focus();
  });
  setInterval(() => { if (!panel.hidden && !document.hidden && !queued) updateRange(); }, 15_000);
  document.addEventListener("visibilitychange", () => { if (!panel.hidden && !document.hidden) updateRange(); });

  return {
    at: () => at,
    capture: (feed, at, sample) => history[feed].capture(at, sample),
    frame,
  };
}
