// Decorative redraws pause when the phone should save battery. Animation loops call eased().

export function easeOff({ hidden, saveData, level, charging, idleMs }) {
  if (hidden || saveData) return true;
  if (typeof level === "number" && level < 0.2 && !charging) return true;
  return idleMs >= 45000;
}

const resume = new Set();
let lastInput = Date.now();
let battery = null;

export function eased() {
  const connection = typeof navigator === "undefined" ? null : navigator.connection;
  return easeOff({
    hidden: typeof document !== "undefined" && document.hidden,
    saveData: !!(connection && connection.saveData),
    level: battery && typeof battery.level === "number" ? battery.level : undefined,
    charging: !!(battery && battery.charging),
    idleMs: Date.now() - lastInput,
  });
}

// Loops that stopped their timer register here. A pointer, wheel, key, visibility change, battery change, or data-saver change calls fn.
export function onActivity(fn) {
  resume.add(fn);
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
