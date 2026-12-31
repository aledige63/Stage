# Changelog

All notable changes to Stage are listed here. Versions follow MAJOR.MINOR.PATCH.
Tutte le modifiche rilevanti di Stage sono elencate qui (in inglese).

## [Unreleased]

## [0.12.0] — 2026-12-31

### Added
- **Mannequin pelvis**: a new **Pelvis** group in the pose bends forward, tilts sideways and twists
  the pelvis with the whole upper body above the legs, which stay where they are (a bow with a straight
  back, a turn of the hips). Combined with the torso it reaches deeper bends. In the texts the pelvis
  counts as the torso, with the same wording as before.
- **Move a single face (G)**: in the director view, mouse on a face of a cube or panel and **G** moves
  that face along its normal, to lengthen or shorten that part after an extrusion without scaling the
  whole object. Faces attached on the same plane follow it (thicken the back of a bed and the back of
  the headboard on it moves too). The object stays one.
- **Type the size while extruding or moving a face**: during **E** or **G** the digits type the depth or
  the shift in centimetres (comma for decimals, minus for G); a box in the director view shows the
  value. Click or Enter confirms, Esc cancels.
- **Director view from one side**: buttons at the top right of the director view show the scene from
  the top, bottom, left, right, front or back with one click, looking at the same point from the same
  distance. From below the view can go under the floor until another side is chosen.

### Changed
- **Extrusion works like a 3D program**: **E** on a face of a cube or panel now grows the shape of
  the same object: the new part follows the mouse along the face normal (Shift: slow), a click or Enter
  confirms, Esc or right-click cancels. The object stays one, with its own name; an edge is kept where
  the extrusion happened, and any face, also of a part already extruded, can be extruded again (for
  example upwards from a part just extruded sideways). The shape is the same over the whole clip.
  **Ctrl+E** (or Shift+E) makes a new, separate block attached to the face instead. In the Compiler
  package the object keeps its overall size; the guide video shows the real shape.

### Fixed
- **Block and cylinder stand-ins follow a lying mannequin**: when the guide video shows the subject as a
  block or a cylinder, a lying mannequin was drawn as a short upright cube. The stand-in now turns like
  the whole body (lying on the back or face down = a flat block as long as the body, on one side = on
  its edge) and rests on the floor; seated or crouching it still gets shorter.
- **Photos that are not 16:9: every handle stays reachable**: a photo with a different shape is cropped to
  fill the frame, and the starting handles of the lines (and of the rectangle, scale and shadow) could
  fall in the cropped part, out of reach. They now start inside the visible part of the photo, **Put the
  lines back in the middle** puts them there too, and a handle dragged past the edge of the frame stops at it.
- **Photo match fields can be typed freely**: the rectangle sides, the orange segment, the focal
  length and the camera height can be cleared and rewritten (a comma works as a decimal point); before,
  clearing the field put the old value straight back. The rectangle sides and the orange segment are now
  in centimetres (projects keep storing metres, so saved projects open unchanged).

## [0.11.0] — 2026-12-15

### Added
- **Fact map in the Compiler package**: when the package carries both the guide text and the scene
  description (and the guide text is Stage's own, not edited by hand), it also carries
  `prompts/semantic_map.json` (`stage.semantic_map`). It lists the facts each guide line and each
  description sentence expresses (camera moves, turns, paths, poses, framing...), built from the same
  data as the texts, so the Compiler can drop a guide line only when every one of its facts is already
  in the description. Both texts stay complete and unchanged; in the description JSON each sentence now
  starts its own part (the composed text is the same).
- **Gizmo shortcuts and fine movement**: in the director view **M**, **R** and **S** switch the gizmo to
  move, rotate and scale (not while the camera view has the keyboard, where R and S move the camera).
  Holding **Shift** while dragging the gizmo moves, rotates or scales five times slower, for objects,
  camera and target; pressing or releasing Shift mid-drag does not make the object jump.
- **Scale from one side**: with this option (shown in Scale mode) dragging a scale handle stretches the
  object from the side you grab while the opposite side stays in place, also on rotated objects.
- **Collapsible groups in the scene list**: a group shows as one row, closed by default; the arrow
  shows its pieces, and it opens by itself when one of its pieces is selected.
- **Right-click menu** in the director view and in the scene list (a still right-click; dragging with
  the right button still pans): move / rotate / scale, extrude the clicked face (attached or separate),
  duplicate, group / ungroup, leave the group, hide, cast shadow, delete. On empty floor it adds an
  object exactly where you clicked.
- **Duplicate** (**Ctrl+D**, or the button in the object, group and selection panels): the copy is placed
  next to the original, shifted along X by the width of the selection, so a second cushion lands beside
  the first. A whole group becomes a new group with the same name; a piece copied from inside its group
  stays in that group (the second armrest belongs to the sofa). Animations are copied too. Copies are
  geometry only: they do not keep the name you gave (a copied group gets an automatic name), so they
  stay out of the prompts until you name them. Objects imported from Blender are not duplicated.
- **Groups of objects**: **Shift+click** (in the director view or in the scene list) selects several
  objects, which then move and rotate together; **Ctrl+G** groups them. A click on a member selects the
  whole group, a double-click (or a click in the list) selects that piece alone; **Ctrl+Shift+G**
  ungroups. The group panel sets name, color and shadow of all members, ungroups or deletes the group.
  Selected objects are outlined in the director view (orange; the rest of the group in blue). Groups are
  saved in the project; the package for the Compiler does not change yet.
- A still click on a gizmo handle now selects the object behind it (dragging the handle still moves).
- **Several keyframes at once**: **Shift+click** adds or removes keyframes from the selection, across the
  camera and object tracks. Dragging one moves the whole group by the same time (frame by frame, stopping
  at the ends of the timeline); **Delete** removes them all in one undo step; a plain click goes back to a
  single keyframe.

- **Named groups in the prompts and in the package**: a group with a name you gave ("sofa") is one
  scene object with the size of the whole shape ("The gray blocks represent a sofa … Replace them …";
  "the simple 3D blocks" when the pieces have different colors). A character sitting on one of its
  pieces sits "on the sofa". The manifest lists the pieces in `parts` (size, position, rotation as a
  quaternion) and declares the conventions in `stage.object_structure`. Groups with an automatic name
  stay out of the texts; regrouping keeps the existing group's name and ID. When a piece of a named
  group moves, a warning appears before exporting, and the package says so too: a `group_part_moves`
  limitation in the scene description and `parts_move_during_shot: true` on the group in the manifest.
  The warning comes from every key of the piece, so a piece that moves and returns to where it
  started is flagged too; its text says the size refers to the opening, without calling it still.

### Fixed
- **Compiler guide text: separate pauses for camera and character when their start times read differently**:
  a camera stopping at 5.94 s and a character at 5.96 s were written as one pause "from 5.9 s", while
  the scene description gave 5.9 s and 6.0 s. They are now two lines, matching the description.
- **Saving right after opening Stage keeps the photo**: the environment photo and the imported scene
  come back from the browser's storage a moment after start-up; **Save** now waits for them, so the
  saved project always contains them.
- **Sizes of rotated objects** in the scene description and in the package manifest: the height is now
  the object's side that stands most vertical in the scene. A panel laid flat as a floor was described as
  15 m tall; now it is about 15.1 m long, 11.2 m wide and 0.05 m tall.

### Changed
- **Package project without imported files or their names**: the project inside the Compiler package
  keeps the environment photo's ID and alignment but no longer its file name (the image was already
  left out), and no longer carries the scene imported from Blender or its file name: its placement and
  the imported objects stay. Saved projects keep everything as before.
- The keyframe panel under the timeline has a fixed height (taller when the timeline is narrow), so
  selecting a keyframe no longer shifts the tracks up or down.
- **Extrude a face** of a cube or panel: point the mouse at a face in the director view and press **E**,
  or use the six buttons in the object panel. A new block is added against that face (same rotation,
  section, color and role), selected and ready to pull with scale from one side: L shapes, steps, corner
  sofas, counters. The new piece joins the block's group (a group is created if missing, named after
  the block), so the shape grows as one object; **Shift+E** (or Shift+click on the buttons) adds it as a
  separate object instead. On a selected block, the face under the mouse lights up before you press E.
- **Light direction**: in the guide-video style, **Choose the light direction** sets where the sun comes
  from (azimuth and height), with the shadows updating live; the sun shows as a yellow sphere in the
  director view. With an environment photo, **Get the light from a shadow** takes three points (the base
  of an upright object, its top, the tip of its shadow) and turns Stage's light to match the photo.
  When you set the light, the package manifest carries it as `stage.light` (azimuth, elevation, a unit
  vector toward the light, and whether it was set by hand or from the photo shadow, with the three
  points). The default light is never exported, and the prompts never mention the light.
- **Shadows can be turned off**: per object (**Casts a shadow**) or for the whole scene (**Object
  shadows** in the guide-video style), in the preview and in the guide video.
- **Environment photo with camera matching**: load a photo of the real place (Environment photo
  section) and Stage works out the camera from it, as fSpy does. Drag two red lines onto two parallel
  edges of the floor and two blue lines onto two edges at right angles to them; the two vanishing
  points give focal length, tilt and roll. A yellow cross on the floor sets the origin of the scene,
  and a known distance on the floor (or the camera height) sets the scale. The camera follows the
  lines as you drag them, so the floor grid lines up with the photo; then the blocks go on the real
  objects. The photo fills the frame (cropped at the center), is shown only in the camera view with
  adjustable opacity, and never appears in the guide video, the guide images or the package (the
  project attached to the package keeps the photo's name and lines, not the picture). It is saved in
  the project, reduced to 2560 px on the long side, and restored by the browser autosave.
  For **frontal photos** (the camera looks straight at a wall, so the crosswise lines stay
  parallel), the **1 vanishing point** mode uses two red lines going into depth and one blue
  horizontal line, and takes the focal length from a green rectangle placed on a floor shape of
  known size (a tile, a rug), or from a focal length you type. While you drag a point, a
  magnifier shows the photo four times larger around it, in the opposite corner of the frame;
  holding Shift moves the point five times slower.

## [0.10.60] — 2026-12-14

### Added
- **Standalone scene description** for the MiniMax Compiler's "description only" import: an English
  text that works without the guide video or images. It describes the opening composition (where each
  figure is in the frame and which way it faces), poses and what a seated figure sits on, scene
  objects with their size, every movement with its start, distance in meters, average speed and stop
  times, and the camera (opening framing, moves, final framing, handheld shake). It never mentions
  mannequins, shape colors, the grid or a reference video. It is stored as parts with references by ID
  to the package's figures and scene objects, each part tagged `composition`, `action` or `camera`,
  so the camera sentences can be left out without rewriting the rest. The description declares
  whether it is `complete`, `approximate` or `incomplete`, and lists the limits it knows about. In the
  Export dialog, **Standalone scene description** (off by default) adds
  `prompts/scene_action_en.json` and a readable `prompts/scene_action_en.txt` to the package. A
  collapsed box shows the composed text with its completeness. The agreed limits (10,000
  characters, 256 KiB, 512 parts) are checked before export, with no truncation.
- **Animated poses**: a mannequin's body pose is now saved in each of its keyframes and changes
  gradually from one keyframe to the next, with the same curve as the movement. With keyframes, the
  pose sliders show and edit the pose at the current time; save the keyframe (Shift+Enter) to keep
  it. Projects without animated poses stay as they were. The guide video, the guide images and the
  package manifest follow the pose at each moment. The texts describe the starting pose ("starts in
  this pose: …") and every change with its times ("From 3.5s to 4.5s, Anna stands up from the sofa,
  ending standing upright…", "sits down on …", "kneels down", "lies down", "changes pose").
- **"Toward" another figure**: when a figure walks toward another one (the distance drops clearly
  and the direction points at it), the Compiler prompt and the standalone description say so
  ("Marco moves toward Anna, …").

### Changed
- **Block and cylinder follow the pose height**: in the guide video the stand-in shapes now take the
  height of the posed body, so they get lower when the figure sits, crouches or kneels and the change
  of pose stays visible. Standing, they keep their usual 1.8 m.
- **Stand-up and sit-down spread over their time**: the natural curve now runs on the segment's own
  linear time instead of the keyframe easing, which it already includes. With both, most of the rise
  fell in a fifth of the segment.
- **Natural stand-up and sit-down in the guide**: between a seated and a standing keyframe the
  mannequin no longer opens all its joints at once. It leans forward from the hips and brings its
  weight over its feet, then straightens its legs and its back, with the feet planted on the floor.
  Sitting down follows the same movement in reverse. The texts do not change.
- **Feet stay flat**: the mannequin has an automatic ankle, so the feet stay flat on the floor when
  the shin leans (crouching, walking, getting up). When kneeling the feet still follow the shin.
- **Standing up or sitting down in place**: getting up from a seat moves the hips forward over the
  feet. A shift of up to 0.6 m during a stand-up or sit-down is now part of the pose change, and the
  texts no longer describe it as a separate movement. A turn in the same stretch is still described,
  and so is a larger shift.
- **A figure cut by the left or right edge of the frame is no longer called a "full shot"**: the
  opening and final framing now follow the figure's real outline, the same check as the package's
  presence. The Compiler prompt, the guide image texts and the standalone description say
  "partial view of … at the right edge of the frame".
- **Camera moves are attributed to the main subject only when the camera is aimed at it** (locked
  target, or the line of sight passing close to it). Otherwise the Compiler prompt and the
  standalone description say "dollies in toward the center of the frame" instead of naming the
  selected character.
- **A figure only partly in the frame** (an arm or a shoulder inside, the body outside) is described
  as a partial view at the matching edge, as in the package's presence, instead of "out of frame".
  A shot cut only at the bottom (a medium shot) is no longer taken for a cut at the side.

### Fixed
- **After leaving the frame**: a character who stops off screen now "remains out of frame" ("stays out
  of frame" in the scene description) instead of "remains stationary in the scene", which could suggest
  they were still visible. A character who stops inside the frame keeps the old wording.
- **Before entering the frame**: in the scene description, a character who waits off screen before
  entering now "stays out of frame" instead of "stays still".
- **Sideways tracking shots**: when the camera is not aimed at a figure, a truck that moves the camera
  and its aim point together is described as "trucks left/right" again, not as an orbit with a
  dolly back. Each key is now measured from its own frame center.
- Ready-made poses are recognized again after editing (the joints of a pose are always stored in
  the same order).

## [0.10.50] — 2026-12-11

### Changed
- **Names given in Stage go into the prompts exactly as typed**, so a mannequin called "Subject 1" is
  easy to find in MiniMax. In the Original and Ref2VA prompts the main subject's name replaces "the
  subject" (and the Ref2VA placeholder). In the Compiler prompt the name is an alias of the shape, as
  the Compiler expects: every mention reads `the red mannequin named "Subject 1"` ("The
  red mannequin named "Subject 1" represents its assigned character's movement…", "the character
  mapped to the red mannequin named "Subject 1""), and the Compiler still chooses which Subject it
  becomes. Without a name nothing changes. Imported objects keep their name as the shape's name.

### Added
- **Mannequin pose**: the mannequin now has joints. In its properties, **Pose** has sliders for the
  head (turn, look down, tilt), torso (bend forward, bend sideways, twist), each arm (raise forward,
  raise sideways, twist, bend elbow) and each leg (raise forward, open sideways, bend knee), grouped
  and collapsible; double-click a slider to set it back to 0. **Left → right** / **Right → left**
  mirror one side onto the other, **Neutral pose** resets it. Feet stay on the floor: bending the
  legs lowers the mannequin, so it can crouch or sit. The pose is saved in the project and shows in
  the guide video; older projects open with the neutral pose.
- **Ready poses** in the Pose section: standing, step, pointing, hands up, arms crossed, crouching,
  kneeling, on one knee, sitting on the floor, lying on the back, face down or on the side. They only
  set the sliders, which can be changed afterwards. New **Whole body** sliders lean the whole body
  forward/back and sideways around the pelvis (up to lying down).
- **Put on the floor** brings the mannequin back to height 0; a mannequin can no longer be moved
  below the floor, and in every pose its lowest point rests on the grid without going through it.
- **Dolly limit notice**: when the dolly cannot go further (it stops 30 cm from the target point), a
  short notice over the camera view says so and suggests Pedestal or Crane to go lower.
- The pose counts everywhere the body is measured: the shot size in the prompts ("framed from the
  knees up") and the frame entries and exits use where the body really is, the locked target follows
  the body part (the head goes down and forward when the mannequin crouches or bends), and quick
  framings and presets frame the lower head of a crouching subject.

- **Object roles**: every shape now says what it is in the final video. *Subject* (a figure to map in
  the Compiler, as the old "Stands for a subject" box did), *Scene object* (the default: something in
  the final scene, described by its name, e.g. a red box called "car" becomes "The red box represents
  a car in the final scene (about 4.4 m long…). Replace it with the intended car, consistent with the
  scene's visual style; do not reproduce the red box.") or *Reference only* (left out, movements not
  described). Applies to the Original, Ref2VA and Compiler prompts. In the Compiler prompt scene
  objects appear only when the guide also carries figures, and their movements are not described
  (warning in the checks: make a moving object a Subject to transfer its movement). Two scene objects
  with the same name are told apart by their shape ("the car (the red cube)"), with a warning.
  Sizes under one metre keep two decimals. Older projects (file version 3 or earlier): shapes with the
  old box ticked become Subjects, named unticked shapes become Reference only (no silent promotion),
  unnamed ones stay unnamed scene objects, read as blocks to leave out. Project files are now version 4.
- **Package for the Compiler (ZIP)**: Export → "Export package" saves one `.stage-compiler.zip` with
  the guide video, initial and final images, their English texts, the Stage project (optional) and a
  `manifest.json` (contract v1: timeline, camera, figures with initial and final state, guide roles,
  file sizes and SHA-256). Everything comes from the same scene: if the scene changes during the
  export, no package is saved. A hand-edited Compiler text is included and declared.
- **PNG guide images**: Export → "Initial image", "Final image" and "This frame" save the matching
  frame of the guide video (same renderer, camera, shake and resolution; "This frame" snaps to the
  nearest video frame). A new **Picture text** for the Compiler describes the image as a composition
  guide (stand-ins to reinterpret, not a finished frame), with its phase, framing, poses and scene
  objects.
- **Poses in words**: every prompt now describes a mannequin's pose in plain English when it matters,
  e.g. "The character keeps a static pose for the whole shot: kneeling upright on both knees." Ready
  poses have a fixed sentence; poses made with the sliders are described from the angles (posture,
  torso, head, arms), on the mannequin's own left and right. A still "Walk" pose is described as a
  static mid-stride pose, not as walking.
- **"Sitting on a chair"** ready pose (arms lowered at the sides), and seats: a seated (or lying, kneeling…) mannequin resting on
  a scene object says so ("…, sitting on the sofa"). If it rests on a block the prompts leave out, the
  Compiler checks warn that the seat would disappear.
- **Compiler checks** in the Export dialog, under the Compiler prompt: two figures with the same label
  (e.g. two unnamed red mannequins, or names that differ only in case or quotes), names with line
  breaks or `< > { }`, labels over 200 characters; warnings when figures share shape and color (names
  are not visible in the video) and when the shot is shorter than the Compiler's 4-second cut.
- **Project ID**: every project now has a permanent ID, kept across saves, renames and exports; older
  projects get one when opened. It is groundwork for the Compiler package.

### Fixed
- **Static camera**: the Compiler and Original prompts no longer add "Maintain smooth, stable camera
  movement" / "Smooth, stable, cinematic camera motion" when the camera does not move (found in the
  first test package).
- With a still camera and handheld shake on, the prompts no longer call the camera stationary or
  locked off: they say the camera base stays in place, with the shake on top.
- **Camera moves with a locked target**: with *Lock the target* on, the dolly, orbits and the other
  camera moves in the camera view went toward the target saved before locking, not the locked
  point, so the dolly could stop early or drift sideways; the *Distance* and tilt readouts measured
  from that old point too. They now use the locked point.

## [0.10.0] — 2026-12-10

### Added
- **Follow shots**: in the Camera panel, **Camera follows** makes the camera travel with an object
  (the locked one, the main subject by default), keeping its distance: *Travels with the object* (from
  any side: in front it pulls back as the object comes forward, beside it it tracks alongside) or
  *Travels and turns with it* (it also turns when the object turns, e.g. from behind).
  Keyframes then store the camera relative to the object, so a push-in or an orbit happens around
  it while it walks; turning the follow on without keyframes keeps the current framing. The camera
  path in the director view shows the real path. The prompts say "the camera travels with the
  subject, moving backward ahead of it / following behind it / alongside it", describe camera moves
  relative to the followed object and the followed subject's path by its own direction
  ("moves 3.0 m forward").
- **Lock point moved with the gizmo**: with the target locked, select the target in the director
  view and drag it to move the lock point on the object; it stays attached as the object moves and
  turns.

### Changed
- The Compiler prompt counter now shows only the number of characters: the Compiler's guide field
  now accepts 10,000 characters (it was 2,500), so the over-limit warning is gone.
- The Compiler prompt names the shapes not to render with their color ("not the red mannequin or
  blue box shapes").
- **Object size**: the properties of every object (except mannequins, which have their height) show
  its size in meters (x × y × z), also for objects imported from Blender. The Compiler prompt gives
  the size of the shapes that stand for a subject ("The white box is about 3.9 m long, 2.4 m wide
  and 0.9 m tall"), so the model gets the scale of the car.
- **New** now clears the scene and resets the whole project to its initial state, settings included
  (duration, frame rate, format, style, handheld, overlays, lock and follow); the confirmation says
  what will be lost.
- **Number fields** no longer show the browser's up/down arrows, which in the narrow position,
  rotation and scale fields covered the value. Change a value by typing (a comma works as decimal
  point too), with the ↑/↓ keys (Shift for finer steps), or by dragging the axis letter (X, Y, Z)
  left or right.

### Fixed
- **Dolly direction with a moving subject**: when the camera pulls back while the subject walks
  toward it faster, the prompts said "dollies in toward the subject (physical push-in)", because
  the direction came from the distance to the subject; H3 then pushed in. Now the direction comes
  from the camera's own movement and the framing is said apart: "the camera physically dollies
  backward, the subject getting closer and larger in frame". Shots with a still subject and follow
  shots are unchanged.
- **Rotating an object with the gizmo** past 90° around the vertical axis no longer flips the
  rotation fields to values like 180 / 80 / 180: the object keeps the angles it had (100°, 200°, …),
  and the animation between two keyframes no longer tumbles around the other axes.
- **Imported objects in the Compiler prompt**: a Blender object marked as a subject is now called by
  the name given to it in Stage, as in the original and Ref2VA prompts, instead of its node name in
  the GLB file (such as "Object_2"). It is also called a blockout, with its color when the Blender scene
  is shown in a single color ("the white Evoque blockout"), so the Compiler can tell it apart in the
  guide video and does not take it for the real car.
- **Typing in number fields**: emptying a field no longer puts a 0 back at once, so a value like
  −90 can be typed (fields for position, rotation, scale, camera height and duration).

## [0.9.0] — 2026-11-26

### Added
- **Animated objects**: every object has its own keyframe track (position, rotation, scale, with the
  same curves as the camera); Shift+Enter or the **●** button saves a pose; paths in the director view.
- **Colors** for every object and mannequin: gray (with tone), white, black, red, blue, yellow, green,
  orange.
- **Mannequins are regular objects**: add as many as needed, each with its own height and color, or
  none at all.
- **Main subject**: any object (or none) drives quick framing, presets, the prompt and the target lock.
- **Optional target lock** on any object: the camera stays aimed at a mannequin's head, chest or waist,
  or any point of an object, following it as it moves.
- **Object names**: every object and mannequin can be renamed; the name is used in the prompt.
- The prompt describes moving objects relative to the camera, naming them by color and shape, and
  works without a subject.
- **Keyframe menu**: right-click a keyframe (or the segment after it), on the camera track or an
  object track, to pick the interpolation, the camera path, go to it, duplicate it at the playhead,
  update it or delete it.

- **Camera selectable in the director view**: click it or pick it in the scene list; the gizmo moves
  it with its aim point (like a dolly) or rotates it on its own axis (pan and tilt keep the horizon,
  the lens axis sets the roll). The aim point can be selected and moved on its own; with the target
  locked to an object only the camera position and roll can be changed.
- **Prompt for MiniMax Compiler**: a third prompt in the export window, only the narrative body to paste
  into the Compiler's guide prompt field. It declares a combined camera + character guide when the
  mannequins move, names each mannequin by color for the mapping, uses no `<Subject 1>`/`<Video 1>`
  tokens or reserved sections, describes the character's path by direction (as seen in the frame)
  instead of meters while the camera is still, and while the camera moves asks to preserve the
  character's changing screen position and distance as in the reference; says when camera and
  character stop together, and ends with the final composition. A still mannequin also gets the
  combined role (position and orientation), since the Compiler has no separate role for it.
  Saved as `_compiler.txt`. A character counter shows the length against the Compiler's 2,500
  limit and warns when the text is over it.
- **Objects that stand for a subject**: any simple shape or imported object can be marked "Stands for
  a subject in the final video" (a car, an animal…). In the Compiler prompt it becomes a subject to
  map, named by color and shape ("the white box"), with its path, the moment it stops (still in the
  scene while the camera keeps moving) and its place in the opening and final frames, also relative
  to the character; otherwise it stays a set block not to reproduce.

### Fixed
- **Prompt when the subject starts off screen** (H3 test feedback): the opening frame now describes
  a static view of the scene and says the subject is not in frame yet; the prompt tells when the
  subject or a moving object enters or leaves the frame and from which side; the camera holding
  still before its first keyframe is described; all lines are in time order.
- The shot size (close-up, full shot…) is measured from how much of the figure is actually inside
  the frame: a figure with the feet cut off is now a "medium full shot with the lower legs and feet
  extending beyond the bottom edge", no longer a "full shot". The prompt also says which way the
  figure faces in the frame.
- **Update with current camera / position** now keeps the change made after selecting the keyframe
  (it used to save the keyframe's old values).

### Changed
- The guide-video style no longer has a mannequin color: each mannequin has its own. Older projects
  are converted when opened.

## [0.8.0] — 2026-11-19

### Added
- **Ref2VA prompt example** in the export dialog, collapsed below the original prompt: ready-made
  pieces for `subject_definitions`, `retention_analysis` and `detailed_description`, with editable
  placeholders (`<Subject 1>`, `<Video 1>`) and no repeated phrases.

## [0.7.0] — 2026-11-01

### Added
- **Scenes from Blender**: import GLB/glTF files as separate objects that can be moved, rotated,
  scaled or hidden, or moved together; neutral gray or Blender colors in the guide video; file embedded
  in the project; reimport keeps subject, camera and keyframes; `Stage_Subject` and `Stage_Camera`
  place the mannequin and the starting view. The prompt mentions the set blocks when they are visible.
- **Pan path** in the timeline, with extra full turns for rotations beyond 180°, and pan 90°/180°/360°
  presets starting from the current camera.
- **Roll** up to ±360° (barrel roll) and Alt + wheel to control it.

### Fixed
- **Pans between keyframes**: the camera drifted on arc paths and rotated unevenly on linear ones. Two
  keyframes at the same position now always rotate in place at an even rate.
- **Overlays** are now dark on the light background, where they were hard to see.

## [0.6.0] — 2026-10-31

### Added
- **Two side panels**: camera controls on the left; subject, scene objects and guide-video style on
  the right. Every section can be collapsed.
- **Camera height**: editable "height above ground" field, tilt angle readout ("looking down / up /
  level") and a dashed line with the measurement under the camera in the director view.
- **Subject height** (1.00–2.10 m, with child / woman / man / tall presets): the mannequin, cylinder and
  block scale with it; quick framings, presets and the prompt's shot sizes adapt.
- **Undo / redo** (Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z, and ↶ ↷ buttons) for keyframes, objects, presets,
  subject, style and timeline settings.
- **Automated tests** (Vitest, `npm test`), run in the GitHub workflow before publishing.

### Changed
- Launchers renamed to `Start-Stage.bat` and `Start-Stage.command`.

## [0.5.1] — 2026-10-19

### Fixed
- **Windows launcher**: `Avvia-Stage.bat` closed immediately without starting the server. Parentheses
  in the bilingual messages broke the `if ( … )` blocks of the batch file; they are now escaped.

## [0.5.0] — 2026-10-18

First numbered release.

### Added
- **Subject in the guide video**: choose mannequin, cylinder, block (position, size and facing only)
  or none. With no subject the reference columns are always on for spatial cues, and the director
  view shows the mannequin as a transparent ghost. Available in the Style panel and in the Export
  dialog; the prompt adapts its first line.

### Fixed
- Removed the Three.js warning about `PCFSoftShadowMap` (deprecated since r186): shadows now use
  `PCFShadowMap`, with the same look.

### Included so far (features published before numbered releases)
- Camera view and director view; orbit, dolly / push, truck, pedestal, crane, pan, tilt, roll and
  optical zoom from keyboard, mouse and hold-to-move buttons; quick framings.
- Keyframe timeline (2–15 s, 24/25/30 fps) with per-segment easing (Linear, Ease In, Ease Out,
  Ease In-Out, Hold), arc or linear paths, draggable keyframes and 8 presets.
- Deterministic handheld shake; rule-of-thirds, center-cross and safe-area overlays.
- Frame-by-frame H.264 MP4 export at 720p/1080p with an optional silent AAC track; English prompt
  generator; `.stage.json` projects and browser autosave.
- Scene objects (cube, sphere, cylinder, panel); guide-video styles.
- Italian and English interface.
- Windows and macOS launchers; online version on GitHub Pages.

[0.12.0]: https://github.com/aledige63/Stage/releases/tag/v0.12.0
[0.11.0]: https://github.com/aledige63/Stage/releases/tag/v0.11.0
[0.10.60]: https://github.com/aledige63/Stage/releases/tag/v0.10.60
[0.10.50]: https://github.com/aledige63/Stage/releases/tag/v0.10.50
[0.10.0]: https://github.com/aledige63/Stage/releases/tag/v0.10.0
[0.6.0]: https://github.com/aledige63/Stage/releases/tag/v0.6.0
[0.5.1]: https://github.com/aledige63/Stage/releases/tag/v0.5.1
[0.5.0]: https://github.com/aledige63/Stage/releases/tag/v0.5.0
