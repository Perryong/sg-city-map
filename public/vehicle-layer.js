// Moving vehicles drawn straight from a sprite sheet on every map frame. A GeoJSON source would make the map lay out
// its icons and labels again for each new position, which costs a phone most of its frame rate.
import { screenSprite, spriteDistance, symbolScale, clearLabels } from "./geo.js";

const VERTEX = `#version 300 es
in vec2 a_pos; in vec2 a_uv; out vec2 uv;
void main() { uv = a_uv; gl_Position = vec4(a_pos, 0.0, 1.0); }`;
const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D sheet; in vec2 uv; out vec4 color;
void main() { color = texture(sheet, uv); }`;
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

// Labels are drawn once each into slots of one texture: SLOT css px each, at the screen's own sharpness.
const SLOT = [64, 18], COLS = 16, ROWS = 32, SHARP = Math.max(2, globalThis.devicePixelRatio || 1);
const FONT = '"Noto Sans", "Helvetica Neue", Arial, sans-serif';

// sheet: { img, cell, frames, rows, size(zoom) }. vehicles() gives this moment's [{ at, back, front, row, label, properties }]:
// the position, a point just behind and one just ahead (for the heading), and the sheet row.
// flat: the picture lies on the map (a plane seen from above) in place of standing up to the viewer; a vehicle then
// gives its sheet `frame` and its `heading` in degrees, and no back or front.
// label: { text, color, halo }; labels: { size, haloWidth, dy, minzoom, hide } is how they are all drawn, dy css px below
// the vehicle's centre, and hide leaves out a label that would cover another.
// repaintIn() is the milliseconds until the next frame is worth drawing, or null to hold still.
export function vehicleLayer(map, { id, minzoom = 0, sheet, vehicles, repaintIn, flat = false, labels }) {
  let program, texture, buffer, vao, shown = [], timer = 0;
  let labelTexture, pen, slots = new Map();   // slots: label -> { i, w }

  function setUp(gl) {
    const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.error(id, gl.getProgramInfoLog(program));
    const picture = (...image) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ...image);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    texture = picture(gl.RGBA, gl.UNSIGNED_BYTE, sheet.img);
    if (labels) {
      const c = document.createElement("canvas");
      [c.width, c.height] = SLOT.map((n) => Math.round(n * SHARP));
      pen = c.getContext("2d", { willReadFrequently: true });
      labelTexture = picture(c.width * COLS, c.height * ROWS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      slots = new Map();
    }
    buffer = gl.createBuffer();
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const [name, offset] of [["a_pos", 0], ["a_uv", 8]]) {
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 16, offset);
    }
  }

  // the vehicles in view, placed on the screen; the nearest to the viewer last, so it is drawn on top
  function place(matrix) {
    const b = map.getBounds(), padX = (b.getEast() - b.getWest()) * 0.1, padY = (b.getNorth() - b.getSouth()) * 0.1;
    const W = b.getWest() - padX, E = b.getEast() + padX, S = b.getSouth() - padY, N = b.getNorth() + padY;
    const size = (sheet.cell / 2) * sheet.size(map.getZoom());   // the sheet is drawn at 2 px per CSS px
    const distance = ([lng, lat]) => {
      const x = (lng + 180) / 360, y = 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
      return matrix[3] * x + matrix[7] * y + matrix[15];
    };
    const centre = distance(map.getCenter().toArray());
    return vehicles().filter(({ at: [x, y] }) => x > W && x < E && y > S && y < N).map((v) => {
      const p = map.project(v.at), depth = distance(v.at) / centre;
      const px = size * symbolScale(depth, flat), scale = symbolScale(depth);   // scale: its label's, which always stands up
      if (flat) return { ...v, x: p.x, y: p.y, dx: 0, dy: 0, px, scale, rot: v.heading };
      const a = map.project(v.back), c = map.project(v.front), dx = c.x - a.x, dy = c.y - a.y;
      return { ...v, x: p.x, y: p.y, dx, dy, px, scale, ...screenSprite(dx, dy) };
    });
  }

  // a flat picture's corner, `east` and `south` css px from the vehicle along the ground
  function onGround([lng, lat], east, south) {
    const degrees = 360 / (512 * 2 ** map.getZoom());
    return map.project([lng + east * degrees, lat - south * degrees * Math.cos((lat * Math.PI) / 180)]);
  }

  // the slot holding this label, drawn the first time it is asked for
  function slot(gl, { text, color, halo }) {
    const key = [text, color, halo].join("|"), had = slots.get(key);
    if (had) return had;
    if (slots.size === COLS * ROWS) return null;
    const { canvas } = pen, i = slots.size;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.scale(SHARP, SHARP);
    pen.font = `bold ${labels.size}px ${FONT}`;
    pen.textAlign = "center"; pen.textBaseline = "alphabetic"; pen.lineJoin = "round";
    const at = [text, SLOT[0] / 2, SLOT[1] / 2 + labels.size * 0.36, SLOT[0] - 6];
    pen.strokeStyle = halo; pen.lineWidth = labels.haloWidth * 2; pen.strokeText(...at);
    pen.fillStyle = color; pen.fillText(...at);
    gl.bindTexture(gl.TEXTURE_2D, labelTexture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, (i % COLS) * canvas.width, Math.floor(i / COLS) * canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    const made = { i, w: Math.min(SLOT[0], pen.measureText(text).width + labels.haloWidth * 2) };
    slots.set(key, made);
    return made;
  }

  function placeLabels(gl) {
    // full: start again with the labels on screen now, all drawn afresh
    // ponytail: at most 512 different labels at once; the rest go unlabelled. A bigger texture if a view needs more
    if (slots.size === COLS * ROWS) slots = new Map();
    const all = shown.flatMap((s) => {
      const drawn = s.label?.text && slot(gl, s.label);
      return drawn ? [{ s, i: drawn.i, x: s.x, y: s.y + labels.dy * s.scale, w: drawn.w * s.scale, h: labels.size * 1.2 * s.scale }] : [];
    });
    const kept = labels.hide ? clearLabels(all) : all;
    for (const l of kept) l.s.tag = l;
    return kept;
  }

  // quads: [{ corners: 4 screen points (top left, top right, bottom left, bottom right), col, row }]
  function drawQuads(gl, tex, quads, cols, rows) {
    if (!quads.length) return;
    const { clientWidth: w, clientHeight: h } = map.getCanvas(), data = new Float32Array(quads.length * 24);
    let i = 0;
    for (const q of quads) for (const c of [0, 1, 2, 2, 1, 3]) {
      data[i++] = (q.corners[c].x / w) * 2 - 1;
      data[i++] = 1 - (q.corners[c].y / h) * 2;
      data[i++] = (q.col + (c & 1)) / cols;
      data[i++] = (q.row + (c >> 1)) / rows;
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, quads.length * 6);
  }

  function render(gl, { defaultProjectionData }) {
    if (map.getZoom() < minzoom) return void (shown = []);   // MapLibre ignores a custom layer's own minzoom
    if (!program) setUp(gl);
    shown = place(defaultProjectionData.mainMatrix);
    if (shown.length) {
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.activeTexture(gl.TEXTURE0);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      // labels before the sort: which of two overlapping ones shows must not change as vehicles pass each other
      const tags = labels && map.getZoom() >= (labels.minzoom ?? 0) ? placeLabels(gl) : [];
      shown.sort((a, b) => a.y - b.y);
      drawQuads(gl, texture, shown.map((s) => {
        const cos = Math.cos((s.rot * Math.PI) / 180) * s.px / 2, sin = Math.sin((s.rot * Math.PI) / 180) * s.px / 2;
        const corners = CORNERS.map(([u, v]) => {
          const x = u * cos - v * sin, y = u * sin + v * cos;
          return flat ? onGround(s.at, x, y) : { x: s.x + x, y: s.y + y };
        });
        return { corners, col: s.frame, row: s.row };
      }), sheet.frames, sheet.rows);
      drawQuads(gl, labelTexture, tags.map(({ s, i, x, y }) => ({
        corners: CORNERS.map(([u, v]) => ({ x: x + (u * SLOT[0] * s.scale) / 2, y: y + (v * SLOT[1] * s.scale) / 2 })),
        col: i % COLS, row: Math.floor(i / COLS),
      })), COLS, ROWS);
      gl.bindVertexArray(null);
    }
    const wait = shown.length ? repaintIn() : null;
    if (wait != null && !timer) timer = setTimeout(() => { timer = 0; map.triggerRepaint(); }, wait);
  }

  // the map cannot query a custom layer, so these stand in for queryRenderedFeatures
  const feature = (s) => ({ layer: { id }, properties: s.properties, geometry: { type: "Point", coordinates: s.at } });
  const drawn = () => (map.getZoom() >= minzoom ? shown : []);
  const onVehicle = (s, x, y) => spriteDistance(x - s.x, y - s.y, s.dx, s.dy, flat ? 0 : s.px * 0.46) <= 6 + s.px * (flat ? 0.3 : 0.04);
  const onLabel = ({ tag }, x, y) => tag && Math.abs(x - tag.x) <= tag.w / 2 + 4 && Math.abs(y - tag.y) <= tag.h / 2 + 4;
  function pick({ x, y }) {
    const s = drawn().findLast((s) => onVehicle(s, x, y) || onLabel(s, x, y));
    return s && feature(s);
  }
  const inView = () => {
    const { clientWidth: w, clientHeight: h } = map.getCanvas();
    return drawn().filter((s) => s.x >= 0 && s.x <= w && s.y >= 0 && s.y <= h).map(feature);
  };

  map.on("webglcontextrestored", () => { program = null; });
  return { layer: { id, type: "custom", render }, pick, inView };
}
