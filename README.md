# Stage

**Camera-move previsualization for AI video generation.**
Build cinematic camera movements around a neutral mannequin in a 3D scene, then export them as a
**guide video (MP4)** plus an **English text prompt** to drive the camera in models such as
**MiniMax H3**.

[Italiano](README.it.md) · [Try it online](#use-it-online) · [Install locally](#run-it-locally) · [How to use](#how-to-use)

---

## Why

Video models follow a reference video's camera motion far more reliably than a text description.
Stage lets you design that motion precisely — orbit, dolly, crane, zoom, easing, timing — and render
a clean guide clip in seconds. The gray mannequin and the floor grid give the model clear parallax
and scale cues without leaking into the result.

## Features

- **Real camera moves**: orbit, dolly / push-in, truck, pedestal, crane, pan, tilt, roll and
  optical zoom (12–200 mm, full-frame equivalent). Roll goes up to ±360° for barrel rolls.
- **Two views**: the *camera view* (the final framing, 16:9 or 9:16) and a free *director view*
  showing the camera, its field of view, target and path.
- **Keyframe timeline**: 2–15 s, 24/25/30 fps, per-segment easing (Linear, Ease In, Ease Out,
  Ease In-Out, Hold), arc, linear or pan paths (with full turns beyond 180°), draggable keyframes,
  loop playback.
- **11 presets**: orbit 90°/180°, pan 90°/180°/360°, push-in, pull-out, crane reveal,
  arc shot + push, lateral tracking, zoom in.
- **Handheld camera**: deterministic shake with intensity, frequency and variant — the preview and
  the export match frame by frame.
- **Camera in the director view**: click it (or pick it in the scene list) to move it with the gizmo,
  together with its aim point like a dolly, or rotate it on its own axis (pan, tilt, roll, horizon
  kept level). The aim point can be selected and moved on its own.
- **Scene blocking**: mannequins, cubes, spheres, cylinders and panels you can add, move, rotate,
  scale, hide and color (gray, white, black, red, blue, yellow, green, orange). A scene can also have
  no mannequin at all. Mannequins have their own height; the other objects show their size in meters. Every object can be renamed.
- **Scenes from Blender**: import a GLB/glTF set as separate objects, in neutral gray or with its
  own colors, embedded in the project. See [Scenes from Blender](#scenes-from-blender).
- **Environment photo**: a photo of the real place under the camera view; Stage works out focal
  length, height and tilt of the camera from the floor lines. See [Environment photo](#environment-photo).
- **Undo / redo** for keyframes, objects, scene and style.
- **Guide-video styles**: bold/light grid or checkerboard floor, light/medium/dark background,
  mannequin color.
- **Overlays** (preview only): rule of thirds, center cross, action/title safe areas.
- **Export**: H.264 MP4 at 720p or 1080p, rendered frame by frame (independent of your computer's
  speed), with an optional **silent AAC audio track** for samplers that require an audio input.
- **Prompt generator**: describes the opening/closing framing and every segment of the move in
  English, ready to paste into your video model. A **MiniMax Compiler** version and a collapsed **Ref2VA** example show
  ready-made pieces for a structured MiniMax H3 prompt.
- **Projects**: save/open `.stage.json` files (move them between PC and Mac) plus automatic saving
  in the browser.
- **Italian and English interface**.
- **Animated objects**: every object has its own keyframe track (position, rotation, scale, same
  curves as the camera). One object can be the **main subject**, used by quick framing, presets, the
  prompt. The camera target can optionally be locked to any object (head, chest or waist of a
  mannequin, or any point, also moved with the gizmo in the director view).
- **Follow shots**: the camera can travel with an object, keeping its distance, from any side
  (*Travels with the object*) or also turning when it turns (*Travels and turns with it*). Keyframes then set how the framing changes
  relative to the object, and the prompt describes the follow shot.
- **Subject in the guide video**: mannequin, cylinder, block (position, size and facing only) or
  none (floor and reference columns only).

## Use it online

Open **https://aledige63.github.io/Stage/** in Chrome or Edge.
Nothing to install; your work is auto-saved in the browser.

> Video export uses the browser's WebCodecs API. Use an up-to-date **Chrome** or **Edge**
> (Windows or macOS). Safari and Firefox may lack H.264/AAC encoding.

## Run it locally

Requirements: [Node.js](https://nodejs.org) 20 or newer (LTS recommended) and Chrome or Edge.

1. Download the repository (**Code → Download ZIP**, then unzip) or clone it:
   ```bash
   git clone https://github.com/aledige63/Stage.git
   ```
2. Start Stage:
   - **Windows**: double-click `Start-Stage.bat`.
   - **macOS**: double-click `Start-Stage.command`. The first time, if macOS refuses to open it,
     right-click it → **Open**. If you downloaded the ZIP, make it executable once in Terminal:
     ```bash
     chmod +x Start-Stage.command
     ```
   - **Any system**, from a terminal:
     ```bash
     cd app
     npm install
     npm run dev
     ```
     then open http://localhost:5173.

The launchers install the dependencies on first run, start the local server and open Stage in
Chrome. To stop Stage, close the "Stage - server" window (Windows) or the Terminal window (macOS).

## How to use

### 1. Frame the shot
Click the **camera view** to give it keyboard focus, then hold the keys (or the buttons in the left
panel). Hold **Shift** to move faster with the keyboard, or for finer mouse moves.

| Move | Keys | Mouse (camera view) |
|------|------|---------------------|
| Orbit | ← → ↑ ↓ | left drag |
| Dolly / push | W / S | wheel |
| Truck | A / D | middle drag |
| Pedestal | R / F | middle drag |
| Crane | T / G | Ctrl + wheel |
| Pan | J / L | right drag |
| Tilt | I / K | right drag |
| Roll | U / O | Alt + wheel |
| Zoom | Z / X | Shift + wheel |

**Frame the mannequin** gives you a full shot, medium shot or close-up in one click.
In the **director view**, click an object to select it and move it with the gizmo. **M**, **R** and **S**
switch the gizmo to move, rotate and scale (not while the camera view has the keyboard, where R and S
move the camera); hold **Shift** while dragging for fine movement. **Scale from one side** keeps the
opposite side in place, to stretch a block toward a wall or a sofa. Shadows can be turned off for one
object (**Casts a shadow**) or for all of them (**Object shadows** in the guide-video style).
**Right-click** (without dragging) on an object opens a menu with all these functions; on empty floor
it adds an object at that point.
**Duplicate** with **Ctrl+D**: the copy lands next to the original (a second cushion beside the first);
a whole group is copied as a new group, a piece copied from inside its group stays in it. Copies do not
keep the name you gave, so they stay out of the prompts until you name them (handy for walls and repeated blocks).
**Groups**: Shift+click several objects (in the director view or in the list) to move them together,
**Ctrl+G** to group them (a sofa made of blocks, for example). A click on a member selects the whole
group, a double-click the piece alone; **Ctrl+Shift+G** ungroups. **A group you name** ("sofa") is one
object in the prompts and in the package: "The gray blocks represent a sofa …", with the size of the whole
shape; its pieces go in the manifest as `parts`. Groups with an automatic name ("Group 3") stay out of the texts.
**Extrude a face** of a cube or panel: mouse on the face and **E**. The new part follows the mouse and the
block stays one object, with an edge where the extrusion happened; any face can be extruded again, for L
shapes, steps or a headboard. **Ctrl+E** (or Shift+E) makes a separate block instead. **G** moves the face
under the mouse, to lengthen or shorten that part without scaling the whole object. In both you can type
the size in centimeters; click or **Enter** confirms, **Esc** cancels.
The buttons at the top right of the director view show the scene from the **top, bottom, left, right,
front or back**.
**Choose the light direction** (same place) moves the sun: azimuth and height, shown as a yellow sphere
in the director view. A light you set goes into the Compiler package as data only, never into the prompts.

### 2. Build the move
Move the playhead, position the camera and press **Enter** (or **◆ Keyframe**). Repeat for every pose.
**Shift+click** selects several keyframes, also across the camera and object tracks: drag one to move
them all by the same time, or press **Delete** to remove them together.
Click a keyframe ◆ or a segment to choose its curve and path:
**Arc** circles around the subject (orbits), **Linear** goes straight (dolly, truck, crane).
Or start from a **Preset**.

To animate an object, select it, press **Shift+Enter** (or the **●** button with its name), move the
playhead, move the object and press it again. Each animated object gets its own track under the
camera one. Optionally tick **Lock the target** in the Camera panel and pick an object (the main
subject by default): the camera then stays aimed at the chosen point and follows it. In **Camera
follows** choose *Travels with the object* (from any side: in front, beside or behind) or *Travels
and turns with it* to make the camera travel with that object. The prompt names
the other objects by their name if you set one (type it in English, e.g. "the red car"), otherwise by
color and shape ("the red cube moves 2.0 m to the right of the frame").

| Shortcut | Action |
|----------|--------|
| Space | Play / pause |
| Enter | Save keyframe (or update the one at the playhead) |
| Shift + Enter | Save a keyframe of the selected object |
| Home / End | Start / end |
| Page Up / Page Down | Previous / next keyframe |
| Delete | Delete the selected keyframe |
| Right-click on a keyframe | Menu: interpolation, path, go to, duplicate at playhead, update, delete |

### 3. Export
Click **Export…**, choose 720p or 1080p and press **Export MP4**. Then **Copy prompt** and use the
video and the prompt together in your video model (for example as the camera/motion reference in
MiniMax H3).

The dialog shows three prompts:
- **Original prompt**: a description of the camera move, to use as it is or to give to an LLM that
  fits it into a larger prompt.
- **Prompt for MiniMax Compiler**: only the narrative body, to paste into the Compiler's guide prompt
  field with the camera + Subject guide role. The mannequin is named by color (to map it to the
  character of the cut), with no sections and no `<Subject 1>`/`<Video 1>` tokens.
  Every other shape has a **role** in its properties ("In the final video it is"):
  - **Subject**: a subject with its own reference (the hero car, an animal): it becomes another figure
    to map, named by color, shape and name (`the white box named "Hero car"`).
  - **Scene object** (default): something in the final scene, described by its name. Rename the shape
    with what it stands for, in English: a red box called `car` becomes "The red box represents a car
    in the final scene (about 4.4 m long…). Replace it with the intended car…; do not reproduce the red
    box." Without a name it
    stays a set block to leave out, and the Compiler checks warn about it.
  - **Reference only**: a helper, left out ("Exclude … the simple 3D blocks"), and its movements are
    not described.
  In the Compiler prompt scene objects are mentioned only when the guide also carries the figures,
  and their movements are not described (the Compiler transfers only the camera and mapped subjects):
  a scene object that moves, like a passing car, must be a Subject to have its movement transferred.
  Projects saved before this version keep their named, unticked shapes as *Reference only*.
  > **Note:** meshes imported from Blender work the same way; without a name they stay the layout of
  > the scene. If you replace a shape (say, the car's box) with an imported model, set the role and
  > the name again on the new object.
  Under the prompt, **Compiler checks** flag figures with the same label, names with forbidden
  characters, figures that look the same, and shots shorter than the Compiler's 4-second cut.
- **Ref2VA prompt (example)**, collapsed below it: pieces labeled `subject_definitions`,
  `retention_analysis` and `detailed_description`, using the placeholders you set (default
  `<Subject 1>` and `<Video 1>`).

### Scenes from Blender
Build a simple set in Blender (also through the Blender MCP), then use *File → Export → glTF 2.0*
with the **glTF Binary (.glb)** format and **Cameras** enabled under *Include*. In Stage, use
**Import GLB…** in the **Scene from Blender** section.

- Each top-level Blender object becomes a Stage object you can select, move, rotate, scale or hide.
  The whole scene can also be moved and rotated together.
- **Neutral gray / Blender colors** chooses how the scene looks in the guide video.
- The file is embedded in the `.stage.json` project. **Reimport** replaces the scene and keeps
  subject, camera and keyframes.
- Optional names, applied by the first import: **`Stage_Subject`** (an empty with its origin on the
  floor, or a mesh standing on it, facing Blender's −Y) places the mannequin; **`Stage_Camera`**
  sets the starting view and focal length, if there are no keyframes yet. Neither is rendered.

To ask the Blender MCP for a set: "use simple primitives, 1 unit = 1 m, floor at Z = 0, one named
object per element, no lights needed; add `Stage_Subject` and `Stage_Camera`".

### Environment photo
To place the blocks where the real objects are, load a photo of the place (a living room, say) with
**Load photo…** in the **Environment photo** section, then press **Match the camera to the photo**:

- drag the two **red** lines onto two parallel edges on the floor (the sides of a rug, tile joints,
  the base of a sofa) and the two **blue** lines onto two edges at right angles to them;
- put the **yellow cross** on the point of the floor that becomes the origin of the scene;
- give the scale with the **orange segment** (a known distance on the floor) or with the camera height.
- optional, **Get the light from a shadow**: white point at the base of an upright object, yellow point at
  its top, purple point at the tip of its shadow on the floor; Stage's sun turns to match the photo.

For a **frontal photo** (the camera looks straight at a wall, so the crosswise edges stay parallel)
choose **1 vanishing point**: the two red lines go into depth, the blue line follows one horizontal edge,
and the focal length comes from the green rectangle placed on a floor shape of known size (a tile, the
rug), or from a focal length you type.

While you drag a point, a **magnifier** shows the photo enlarged around it; hold **Shift** for fine moves.

The camera follows the lines as you drag them (focal length, height, tilt and roll), and the floor grid
lines up with the photo. Then place the blocks on the real objects. The photo is only shown in the
camera view: it is not in the guide video, the guide images or the package, and the photo is assumed
to be uncropped (optical center in the middle). It is saved in the project.

## Project structure

```
app/                  the Stage application (Vite + TypeScript + React + Three.js)
  src/engine/         3D scene, camera operations, interpolation, handheld shake
  src/export/         MP4 encoding (WebCodecs + mp4-muxer), prompt generator, file saving
  src/ui/             panel, timeline, export dialog, project bar
  src/i18n.ts         Italian / English texts
Start-Stage.bat       Windows launcher
Start-Stage.command   macOS launcher
CHANGELOG.md          changes by version
```

## Development

```bash
cd app
npm install
npm run dev      # development server on http://localhost:5173
npm run build    # type-check and production build in app/dist
```

Every push to `main` is built and published to GitHub Pages by
[.github/workflows/deploy.yml](.github/workflows/deploy.yml).

## Roadmap

Planned next (changes so far are in [CHANGELOG.md](CHANGELOG.md)):

1. Spline (Bézier) handles on the paths of the camera and of the objects.
2. A walk cycle for the mannequin (articulated legs and arms).
3. One image per keyframe, a toggleable shortcut legend, keyboard shortcuts for scene objects, a library
   of saved moves, a dolly-zoom preset.
4. Up to three subjects with names, colors and ready-made poses (only if tests show it helps).

## License

[MIT](LICENSE)
