// Decorative redraws pause when the phone should save battery, and while the user's finger is zooming or panning the
// map: rebuilding trains, buses, planes and taxis several times a second competes with the zoom itself (on a phone,
// 37 fps with them vs 73 fps frozen). Animation loops call eased(); they catch up when the gesture ends.

export function easeOff({ hidden, saveData, level, charging, idleMs, gesture }) {
  if (hidden || saveData || gesture) return true;
  if (typeof level === "number" && level < 0.2 && !charging) return true;
  return idleMs >= 45000;
}

const resume = new Set();
let lastInput = Date.now();
let battery = null;
let gesture = false;

export function eased() {
  const connection = typeof navigator === "undefined" ? null : navigator.connection;
  return easeOff({
    hidden: typeof document !== "undefined" && document.hidden,
    saveData: !!(connection && connection.saveData),
    level: battery && typeof battery.level === "number" ? battery.level : undefined,
    charging: !!(battery && battery.charging),
    idleMs: Date.now() - lastInput,
    gesture,
  });
}

// Loops that stopped their timer register here. A pointer, wheel, key, visibility change, battery change, or data-saver change calls fn.
export function onActivity(fn) {
  resume.add(fn);
}

// A move the user started (wheel, drag, pinch) has an originalEvent; Follow's own camera steps do not, so a followed
// vehicle keeps moving.
export function watchGestures(map) {
  map.on("movestart", (e) => { if (e.originalEvent) gesture = true; });
  map.on("moveend", () => { if (gesture) { gesture = false; notify(); } });
}

function notify() {
  for (const fn of resume) fn();
}

function mark() {
  lastInput = Date.now();
  notify();
}

function readBattery(manager) {
  battery = { level: manager.level, charging: manager.charging };
  notify();
}

if (typeof document !== "undefined") {
  lastInput = Date.now();
  document.addEventListener("pointerdown", mark, { capture: true, passive: true });
  document.addEventListener("wheel", mark, { capture: true, passive: true });
  document.addEventListener("keydown", mark, { capture: true });
  document.addEventListener("visibilitychange", notify);
  const connection = navigator.connection;
  if (connection) connection.addEventListener("change", notify);
  if (typeof navigator.getBattery === "function") {
    navigator.getBattery().then((manager) => {
      readBattery(manager);
      manager.addEventListener("levelchange", () => readBattery(manager));
      manager.addEventListener("chargingchange", () => readBattery(manager));
    }).catch(() => {});
  }
}
