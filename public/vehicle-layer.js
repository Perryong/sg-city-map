// Moving vehicles drawn straight from a sprite sheet on every map frame. A GeoJSON source would make the map lay out
// its icons and labels again for each new position, which costs a phone most of its frame rate.
import { screenSprite, spriteDistance } from "./geo.js";

const VERTEX = `#version 300 es
in vec2 a_pos; in vec2 a_uv; out vec2 uv;
void main() { uv = a_uv; gl_Position = vec4(a_pos, 0.0, 1.0); }`;
const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D sheet; in vec2 uv; out vec4 color;
void main() { color = texture(sheet, uv); }`;
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [-1, 1], [1, -1], [1, 1]];

// sheet: { img, cell, frames, rows, size(zoom) }. vehicles() gives this moment's [{ at, back, front, row, properties }]:
// the position, a point just behind and one just ahead (for the heading), and the sheet row.
// repaintIn() is the milliseconds until the next frame is worth drawing, or null to hold still.
export function vehicleLayer(map, { id, minzoom, sheet, vehicles, repaintIn }) {
  let program, texture, buffer, vao, shown = [], timer = 0;

  function setUp(gl) {
    const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.error(id, gl.getProgramInfoLog(program));
    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet.img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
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
  function place() {
    const b = map.getBounds(), padX = (b.getEast() - b.getWest()) * 0.1, padY = (b.getNorth() - b.getSouth()) * 0.1;
    const W = b.getWest() - padX, E = b.getEast() + padX, S = b.getSouth() - padY, N = b.getNorth() + padY;
    const px = (sheet.cell / 2) * sheet.size(map.getZoom());   // the sheet is drawn at 2 px per CSS px
    return vehicles().filter(({ at: [x, y] }) => x > W && x < E && y > S && y < N).map((v) => {
      const p = map.project(v.at), a = map.project(v.back), c = map.project(v.front), dx = c.x - a.x, dy = c.y - a.y;
      return { ...v, x: p.x, y: p.y, dx, dy, px, ...screenSprite(dx, dy) };
    }).sort((a, b) => a.y - b.y);
  }

  function render(gl) {
    if (!program) setUp(gl);
    shown = place();
    if (shown.length) {
      const { clientWidth: w, clientHeight: h } = map.getCanvas(), data = new Float32Array(shown.length * 24);
      let i = 0;
      for (const s of shown) {
        const cos = Math.cos((s.rot * Math.PI) / 180) * s.px / 2, sin = Math.sin((s.rot * Math.PI) / 180) * s.px / 2;
        for (const [u, v] of CORNERS) {
          data[i++] = ((s.x + u * cos - v * sin) / w) * 2 - 1;
          data[i++] = 1 - ((s.y + u * sin + v * cos) / h) * 2;
          data[i++] = (s.frame + (u + 1) / 2) / sheet.frames;
          data[i++] = (s.row + (v + 1) / 2) / sheet.rows;
        }
      }
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES, 0, shown.length * 6);
      gl.bindVertexArray(null);
    }
    const wait = shown.length ? repaintIn() : null;
    if (wait != null && !timer) timer = setTimeout(() => { timer = 0; map.triggerRepaint(); }, wait);
  }

  // the map cannot query a custom layer, so these stand in for queryRenderedFeatures
  const feature = (s) => ({ layer: { id }, properties: s.properties, geometry: { type: "Point", coordinates: s.at } });
  const drawn = () => (map.getZoom() >= minzoom ? shown : []);
  function pick({ x, y }) {
    const s = drawn().findLast((s) => spriteDistance(x - s.x, y - s.y, s.dx, s.dy, s.px * 0.46) <= 6 + s.px * 0.04);
    return s && feature(s);
  }
  const inView = () => {
    const { clientWidth: w, clientHeight: h } = map.getCanvas();
    return drawn().filter((s) => s.x >= 0 && s.x <= w && s.y >= 0 && s.y <= h).map(feature);
  };

  map.on("webglcontextrestored", () => { program = null; });
  return { layer: { id, type: "custom", minzoom, render }, pick, inView };
}
