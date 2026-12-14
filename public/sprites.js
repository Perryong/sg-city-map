// The Blender-rendered vehicles (tools/vehicles.py → sprites/*.png): each sheet is cut into map images named
// bus-<frame>, taxi-<frame> and train-<line>-<frame>, frame 0..15 = the vehicle turned that many 22.5° steps clockwise from heading
// up the screen. Sprites are drawn upright to the viewer (they were rendered from the map's own 35° look-down).
const LAT = 1.35;
// metres per CSS pixel at zoom z (512 px tiles)
const mpp = (z) => (40075016.686 * Math.cos((LAT * Math.PI) / 180)) / (512 * 2 ** z);

export async function loadSprites(map) {
  const meta = await fetch("sprites/sprites.json").then((r) => r.json());
  const sheet = async (name) => {
    const img = new Image(); img.src = `sprites/${name}.png`; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0);
    return g;
  };
  const [bus, train, taxi] = await Promise.all([sheet("bus"), sheet("train"), meta.taxi && sheet("taxi")]);
  const add = (g, cell, row, f, id) => map.addImage(id, g.getImageData(f * cell, row * cell, cell, cell), { pixelRatio: 2 });
  for (let f = 0; f < meta.bus.frames; f++) add(bus, meta.bus.cell, 0, f, `bus-${f}`);
  if (taxi) for (let f = 0; f < meta.taxi.frames; f++) add(taxi, meta.taxi.cell, 0, f, `taxi-${f}`);
  meta.train.rows.forEach((line, r) => { for (let f = 0; f < meta.train.frames; f++) add(train, meta.train.cell, r, f, `train-${line}-${f}`); });

  // icon-size: true size at zoom z is trueSize(z); at mid zooms vehicles are drawn `boost` times life size so they can be
  // seen, easing to true size by zoom `real`
  const trueSize = (ppm, z) => 2 / (ppm * mpp(z));
  const size = (ppm, min, mid, boost, real) => ["interpolate", ["exponential", 2], ["zoom"], 10, min, mid, Math.max(min, boost * trueSize(ppm, mid)), real, trueSize(ppm, real), 22, trueSize(ppm, 22)];
  return {
    trainSize: size(meta.train.pxPerMetre, 0.16, 14, 2.2, 18),
    busSize: size(meta.bus.pxPerMetre, 0.28, 15, 3, 19),
    taxiSize: taxi ? size(meta.taxi.pxPerMetre, 0.3, 15, 3, 19) : null,
    lines: new Set(meta.train.rows),
  };
}
