// LTA BusArrival load codes. A missing or unknown code keeps the green the live buses already use.
const ROWS = [
  ["SEA", "#1a9b4b", "Seats available"],
  ["SDA", "#e8a317", "Standing available"],
  ["LSD", "#d42e12", "Limited standing"],
];
const GREEN = "#1a9b4b";

export function busLoad(code) {
  const row = ROWS.find((r) => r[0] === code);
  return row ? { color: row[1], label: row[2] } : { color: GREEN, label: "" };
}

// MapLibre paint for a feature's "load" property.
export function busLoadColor() {
  return ["match", ["get", "load"], ...ROWS.flatMap((r) => [r[0], r[1]]), GREEN];
}
