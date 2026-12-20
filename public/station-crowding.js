export const CROWD_FEEDS = ["NSL", "EWL", "CGL", "NEL", "CCL", "CEL", "DTL", "TEL", "BPL", "SLRT", "PLRT"];

export const CROWD_LEVELS = {
  light: { label: "Light", colour: "#08765e", rank: 1 },
  moderate: { label: "Moderate", colour: "#875300", rank: 2 },
  crowded: { label: "Crowded", colour: "#a71950", rank: 3 },
};

const LINE_CODES = {
  NSL: /^NS\d/, EWL: /^(?:EW|CG)\d/, NEL: /^NE\d/, CCL: /^(?:CC|CE)\d/,
  DTL: /^DT\d/, TEL: /^TE\d/, BPLRT: /^BP\d/, SKLRT: /^(?:STC|S[EW]\d)/, PGLRT: /^(?:PTC|P[EW]\d)/,
};
const LRT_FEEDS = { BPLRT: "BPL", SKLRT: "SLRT", PGLRT: "PLRT" };
const CIRCLE_EXTENSION = { CC34: "CE1", CC33: "CE2" };
// LTA station references missing from the map's OpenStreetMap data.
const NORTH_SOUTH_CODES = { "Choa Chu Kang": "NS4", "Yew Tee": "NS5", Marsiling: "NS8" };
// LTA publishes completed ten-minute windows. Keep one reporting interval for the next window to arrive.
const REPORTING_INTERVAL = 10 * 60_000;
const POLL_MS = 60_000;

export function crowdPlatforms(station) {
  return station.lines.filter((line) => Object.hasOwn(LINE_CODES, line)).map((line) => {
    const code = station.codes.find((ref) => LINE_CODES[line].test(ref)) ??
      (line === "NSL" ? NORTH_SOUTH_CODES[station.name] : undefined);
    const feed = code?.startsWith("CG") ? "CGL" : code?.startsWith("CE") ? "CEL" : LRT_FEEDS[line] ?? line;
    const sources = code ? [{ feed, code }] : [];
    if (line === "CCL" && CIRCLE_EXTENSION[code]) sources.push({ feed: "CEL", code: CIRCLE_EXTENSION[code] });
    return { line, code, sources };
  });
}

const expiresAt = (sample) => sample.endsAt + REPORTING_INTERVAL;

export function crowdReadings(platforms, byLine, now) {
  return platforms.map(({ line, code, sources }) => {
    let reading = null;
    for (const source of sources) {
      const sample = byLine.get(source.feed)?.[source.code];
      if (sample?.startsAt <= now && now < expiresAt(sample) && (!reading || sample.startsAt > reading.startsAt)) {
        reading = sample;
      }
    }
    return { line, code, reading: Object.hasOwn(CROWD_LEVELS, reading?.level) ? reading : null };
  });
}

export function watchCrowding(onChange) {
  const byLine = new Map(), controller = new AbortController();
  let pollTimer, windowTimer;

  function publish() {
    clearTimeout(windowTimer);
    const now = Date.now();
    let next = Infinity;
    for (const stations of byLine.values()) {
      for (const sample of Object.values(stations)) {
        if (sample.startsAt > now) next = Math.min(next, sample.startsAt);
        else if (expiresAt(sample) > now) next = Math.min(next, expiresAt(sample));
      }
    }
    onChange(byLine, now);
    if (next < Infinity) windowTimer = setTimeout(publish, Math.min(next - now, 2 ** 31 - 1));
  }

  async function poll() {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    await Promise.allSettled(CROWD_FEEDS.map(async (line) => {
      const response = await fetch(`/api/station-crowding?line=${line}`, { signal });
      if (!response.ok) return;
      const result = await response.json();
      if (result.line === line && result.stations && !controller.signal.aborted) byLine.set(line, result.stations);
    }));
    if (!controller.signal.aborted) {
      publish();
      pollTimer = setTimeout(poll, POLL_MS);
    }
  }

  function onVisible() {
    if (document.visibilityState === "visible" && byLine.size) publish();
  }
  document.addEventListener("visibilitychange", onVisible);
  poll();
  return () => {
    controller.abort();
    clearTimeout(pollTimer);
    clearTimeout(windowTimer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
