# Builds the map's vehicles in Blender and renders them as sprite sheets for public/sprites/:
#   bus.png    a lush-green double-decker (Singapore's LTA livery), 16 headings
#   taxi.png   a gold saloon with a roof sign, 16 headings
#   train.png  a 3-car MRT train in silver with its line's stripe, 16 headings x 8 lines
# Each sprite is seen the way the map shows the city: an orthographic camera looking down 35 degrees (the map's
# default 55 degree pitch). Frame f is the vehicle turned f x 22.5 degrees clockwise from "away from the camera"
# (up the screen); the page picks the frame from the way the track runs on screen, and turns it the last few
# degrees to line it up (screenSprite in public/geo.js), so it holds at any map pitch or bearing.
# Run through the blender-mcp add-on (execute_code) or headless: blender -b -P tools/vehicles.py
import bpy, math, os, json
import numpy as np

OUT = globals().get("OUT") or os.path.join(os.path.dirname(os.path.abspath(globals().get("__file__", "tools/x"))), "..", "public", "sprites")   # exec() over the add-on socket has no __file__: set OUT
PREVIEW = globals().get("PREVIEW")   # set to a path to render just one frame there (for checking the look)
FRAMES, ELEV = 16, 35
LINES = {"NSL": "#d42e12", "EWL": "#009645", "NEL": "#9900aa", "CCL": "#fa9e0d", "DTL": "#005ec4", "TEL": "#9d5b25", "LRT": "#748477", "SE": "#e3007f"}

def srgb(h):
    h = h.lstrip("#"); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1]

def mat(name, colour, rough=0.5, metal=0.0, emit=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = srgb(colour)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = srgb(colour)
        b.inputs["Emission Strength"].default_value = emit
    return m

def box(parent, name, size, loc, material, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.object; o.name = name; o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        mod = o.modifiers.new("bevel", "BEVEL"); mod.width = bevel; mod.segments = 3
    o.data.materials.append(material); o.parent = parent
    return o

def wheel(parent, x, y, r, material):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=0.35, location=(x, y, r), rotation=(0, math.pi / 2, 0))
    o = bpy.context.object; o.data.materials.append(material); o.parent = parent
    return o

def empty(name):
    o = bpy.data.objects.new(name, None); bpy.context.scene.collection.objects.link(o); return o

def reset():
    bpy.ops.object.select_all(action="SELECT"); bpy.ops.object.delete()
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.cameras, bpy.data.lights):
        for x in list(block):
            if x.users == 0: block.remove(x)

# ---- the vehicles (metres, front along +Y, origin on the ground at the middle) ----
def build_bus():
    root = empty("Bus")
    L, W, H = 12.0, 2.55, 4.4
    green, lower, glass = mat("BusGreen", "#4c9e2a", 0.45), mat("BusLower", "#1f5a20", 0.5), mat("Glass", "#0b1117", 0.25)
    roof, tyre, sign, light = mat("BusRoof", "#b9beb6", 0.6), mat("Tyre", "#111111", 0.8), mat("Sign", "#ffb000", 0.4, emit=2.5), mat("Lamp", "#fffbe8", 0.2, emit=1.5)
    box(root, "body", (W, L, H - 0.35), (0, 0, 0.35 + (H - 0.35) / 2), green, 0.16)
    box(root, "skirt", (W + 0.02, L - 0.3, 0.55), (0, 0, 0.62), lower, 0.05)
    box(root, "lower-windows", (W + 0.03, L - 2.2, 1.05), (0, -0.6, 1.65), glass, 0.04)
    box(root, "upper-windows", (W + 0.03, L - 1.0, 1.1), (0, 0.15, 3.15), glass, 0.04)
    box(root, "windscreen", (W - 0.3, 0.06, 2.9), (0, L / 2 + 0.01, 2.35), glass, 0.03)
    box(root, "sign", (W - 0.6, 0.07, 0.3), (0, L / 2 + 0.03, 3.98), sign)
    box(root, "rear-window", (W - 0.5, 0.05, 0.8), (0, -L / 2 - 0.01, 3.2), glass)
    box(root, "roof", (W - 0.25, L - 0.5, 0.06), (0, 0, H + 0.02), roof, 0.02)
    box(root, "aircon", (1.6, 2.4, 0.28), (0, -L / 2 + 2.0, H + 0.16), roof, 0.08)
    for x in (-0.85, 0.85): box(root, "lamp", (0.35, 0.05, 0.18), (x, L / 2 + 0.03, 0.85), light)
    for y in (L / 2 - 2.6, -L / 2 + 3.2, -L / 2 + 4.6):
        for x in (-W / 2 + 0.12, W / 2 - 0.12): wheel(root, x, y, 0.5, tyre)
    return root, 14.5, 8   # ortho scale (m), render pixels per metre

def build_train():
    root = empty("Train")
    CAR, W, GAP = 22.0, 3.2, 0.7
    silver, stripe, glass = mat("TrainSilver", "#c3c9ce", 0.4, 0.2), mat("Stripe", "#d42e12", 0.5), mat("Glass", "#0b1117", 0.25)
    roof, under = mat("TrainRoof", "#8d949a", 0.6, 0.1), mat("Under", "#2a2d30", 0.7)
    for i in (-1, 0, 1):
        y = i * (CAR + GAP)
        box(root, "car", (W, CAR, 3.0), (0, y, 0.75 + 1.5), silver, 0.25)
        box(root, "stripe", (W + 0.03, CAR - 0.6, 0.7), (0, y, 1.7), stripe, 0.03)
        box(root, "windows", (W + 0.04, CAR - 1.2, 0.75), (0, y, 2.6), glass, 0.04)
        box(root, "roof", (W - 0.5, CAR - 1.0, 0.12), (0, y, 3.78), roof, 0.05)
        box(root, "bogies", (W - 0.6, CAR - 3.0, 0.7), (0, y, 0.38), under, 0.1)
    for s in (1, -1):   # cabs at both ends
        box(root, "cab-glass", (W - 0.5, 0.08, 1.2), (0, s * (1.5 * CAR + GAP + 0.02), 2.6), glass, 0.03)
        box(root, "cab-stripe", (W - 0.2, 0.08, 0.7), (0, s * (1.5 * CAR + GAP + 0.03), 1.7), stripe)
    return root, 74.0, 3.0

def build_taxi():
    root = empty("Taxi")
    L, W = 4.6, 1.8
    gold, glass, tyre = mat("TaxiGold", "#c4a035", 0.35, 0.1), mat("Glass", "#0b1117", 0.25), mat("Tyre", "#111111", 0.8)
    sign, light, trim = mat("TaxiSign", "#1d1b18", 0.5), mat("Lamp", "#fffbe8", 0.2, emit=1.5), mat("TaxiTrim", "#2b2a27", 0.6)
    box(root, "body", (W, L, 0.75), (0, 0, 0.25 + 0.375), gold, 0.18)
    box(root, "cabin", (W - 0.2, 2.1, 0.55), (0, -0.25, 1.0 + 0.275), gold, 0.15)
    box(root, "side-glass", (W - 0.17, 1.8, 0.38), (0, -0.25, 1.28), glass, 0.06)
    box(root, "windscreen", (W - 0.35, 0.5, 0.45), (0, 1.0, 1.2), glass, 0.05)
    box(root, "rear-glass", (W - 0.4, 0.35, 0.4), (0, -1.45, 1.2), glass, 0.05)
    box(root, "sign", (0.7, 0.28, 0.2), (0, -0.25, 1.65), sign, 0.04)
    box(root, "bumper", (W + 0.02, 0.2, 0.25), (0, L / 2 - 0.05, 0.4), trim, 0.05)
    for x in (-0.6, 0.6): box(root, "lamp", (0.35, 0.05, 0.12), (x, L / 2 + 0.01, 0.72), light)
    for y in (1.45, -1.4):
        for x in (-W / 2 + 0.1, W / 2 - 0.1): wheel(root, x, y, 0.32, tyre)
    return root, 7.0, 16

# ---- stage: transparent film, a shadow catcher, a soft sun, an orthographic camera ----
def stage(scale, ppm):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"; sc.cycles.samples = 48; sc.cycles.use_denoising = True
    sc.render.film_transparent = True
    sc.render.resolution_x = sc.render.resolution_y = int(math.ceil(scale * ppm / 2) * 2)
    sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"
    sc.view_settings.view_transform = "Standard"
    bpy.ops.mesh.primitive_plane_add(size=400); ground = bpy.context.object; ground.name = "ShadowCatcher"; ground.is_shadow_catcher = True
    sun = bpy.data.lights.new("Sun", "SUN"); sun.energy = 3.0; sun.angle = math.radians(8)
    so = bpy.data.objects.new("Sun", sun); sc.collection.objects.link(so); so.rotation_euler = (math.radians(40), 0, math.radians(-35))
    w = sc.world or bpy.data.worlds.new("World"); sc.world = w; w.use_nodes = True
    w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.75, 0.8, 0.9, 1); w.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.6
    cam = bpy.data.cameras.new("Cam"); cam.type = "ORTHO"; cam.ortho_scale = scale
    co = bpy.data.objects.new("Cam", cam); sc.collection.objects.link(co); sc.camera = co
    d = 200; e = math.radians(ELEV)
    co.location = (0, -d * math.cos(e), d * math.sin(e)); co.rotation_euler = (math.radians(90 - ELEV), 0, 0)
    cam.clip_end = 1000

def render_sheet(build, name, variants=None):
    reset()
    root, scale, ppm = build()
    stage(scale, ppm)
    sc = bpy.context.scene; size = sc.render.resolution_x
    tmp = os.path.join(bpy.app.tempdir or "/tmp", "sprite.png")
    if PREVIEW:
        root.rotation_euler = (0, 0, math.radians(-45)); sc.render.filepath = PREVIEW; bpy.ops.render.render(write_still=True); return
    rows = list(variants or {"": None})
    sheet = np.zeros((len(rows) * size, FRAMES * size, 4), dtype=np.float32)
    for r, key in enumerate(rows):
        if variants: bpy.data.materials["Stripe"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = srgb(variants[key])
        for f in range(FRAMES):
            root.rotation_euler = (0, 0, -math.radians(f * 360 / FRAMES))
            sc.render.filepath = tmp; bpy.ops.render.render(write_still=True)
            img = bpy.data.images.load(tmp, check_existing=False)
            px = np.empty(size * size * 4, dtype=np.float32); img.pixels.foreach_get(px); bpy.data.images.remove(img)
            y0 = (len(rows) - 1 - r) * size   # Blender images run bottom-up: row 0 ends up on top
            sheet[y0:y0 + size, f * size:(f + 1) * size] = px.reshape(size, size, 4)
    out = bpy.data.images.new(name, FRAMES * size, len(rows) * size, alpha=True)
    out.pixels.foreach_set(sheet.ravel()); out.filepath_raw = os.path.join(OUT, name + ".png"); out.file_format = "PNG"; out.save()
    bpy.data.images.remove(out)
    return {"cell": size, "frames": FRAMES, "rows": [k for k in rows if k], "pxPerMetre": ppm}

os.makedirs(OUT, exist_ok=True)
if PREVIEW:
    render_sheet(build_taxi if "taxi" in PREVIEW else build_bus if "bus" in PREVIEW else build_train, "preview")
elif os.environ.get("ONLY") == "taxi":   # add the taxi sheet without re-rendering the bus and train
    path = os.path.join(OUT, "sprites.json"); meta = json.load(open(path))
    meta["taxi"] = render_sheet(build_taxi, "taxi")
    json.dump(meta, open(path, "w"), indent=1)
    print(json.dumps(meta["taxi"]))
else:
    meta = {"elevation": ELEV, "bus": render_sheet(build_bus, "bus"), "train": render_sheet(build_train, "train", LINES), "taxi": render_sheet(build_taxi, "taxi")}
    json.dump(meta, open(os.path.join(OUT, "sprites.json"), "w"), indent=1)
    print(json.dumps(meta))
