// The vehicle the camera is riding with: null, or { kind, id }.
// kind is "train", "sim-bus", "live-bus", or "plane". id is that vehicle's own id.

export function followStep(state, event) {
  if (event?.type === "start" && event.target) return event.target;
  if (event?.type === "stop" || event?.type === "gone") return null;
  return state;
}

// Blend toward the vehicle. A live position update moves the aim point; the
// camera catches up over about a quarter of a second instead of restarting an ease.
const CATCH_S = 0.25;

export function followEase(now, last, busy, here, there) {
  if (busy || !here || !there || !(last >= 0)) return null;
  const dt = (now - last) / 1000;
  if (!(dt > 0)) return null;
  if (Math.abs(here[0] - there[0]) < 1e-7 && Math.abs(here[1] - there[1]) < 1e-7) return null;
  const k = 1 - Math.exp(-dt / CATCH_S);
  return { center: [here[0] + (there[0] - here[0]) * k, here[1] + (there[1] - here[1]) * k] };
}
