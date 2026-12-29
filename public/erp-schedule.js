const singapore = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Singapore", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function erpClock(now) {
  const fields = Object.fromEntries(singapore.formatToParts(now).map(({ type, value }) => [type, value]));
  return {
    date: `${fields.year}-${fields.month}-${fields.day}`,
    weekday: fields.weekday,
    minute: Number(fields.hour) * 60 + Number(fields.minute),
  };
}

// The table in force on a date. Past the last one it stays last, and erpToday then reports no rates.
export function erpTable(tables, date) {
  return tables.find((t) => date <= t.lastDate) || tables.at(-1);
}

export function erpToday(rates, id, clock) {
  if (!rates || clock.date < rates.firstDate || clock.date > rates.lastDate) return null;
  const weekdayBands = rates.weekday[id];
  if (!Array.isArray(weekdayBands)) return null;

  const freeDay = ["Sat", "Sun"].includes(clock.weekday) || rates.holidays.includes(clock.date);
  const close = rates.earlyClosures.includes(clock.date) ? 13 * 60 : 1440;
  const bands = [];
  let previousEnd = 0;
  for (const [from, to, cents] of freeDay ? [] : weekdayBands) {
    if (from >= close) break;
    if (from > previousEnd) bands.push([previousEnd, from, 0]);
    previousEnd = Math.min(to, close);
    bands.push([from, previousEnd, cents]);
  }
  if (previousEnd < 1440) bands.push([previousEnd, 1440, 0]);
  return { cents: bands.find(([, to]) => clock.minute < to)[2], bands };
}
