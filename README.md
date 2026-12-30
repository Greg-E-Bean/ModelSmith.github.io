# ModelSmith – project layout

| Path | What it is |
|---|---|
| `index.html` | Markup only; loads `css/styles.css` and the `js/` files in numbered order |
| `css/styles.css` | All styling |
| `js/NN-*.js` | Standalone scripts, loaded in number order (order matters) |
| `src/paint-studio/*.js` | Source fragments of the Paint studio (edit these) |
| `src/builder-3d/*.js` | Source fragments of the 3D builder (edit these) |
| `js/07-csg-engine.js` | Join / cut / intersect. Uses Manifold (WebAssembly); falls back to the built-in BSP solver for open meshes or if WebAssembly can't load |
| `js/29-text-to-image.js`, `js/30-text-to-image-dialog.js` | Image from text: the offline drawing engine, and its window |
| `js/vendor/` | Local copies of three.js r128 + OrbitControls/TransformControls, and Manifold 4.0.0 (Apache-2.0) |
| `css/fonts/` | Local copies of Inter and JetBrains Mono, with their licences |
| `build.js` | Joins the fragments into the two bundles, and writes the offline file list and cache version into `sw.js` |
| `sw.js` | Service worker (offline use). The part between the `build:` markers is generated |

## Workflow

1. Edit a fragment under `src/`, or a standalone file under `js/` (except the two bundles).
2. Run `node build.js` after **any** edit, including CSS and HTML. The cache version comes from the files' contents, so without it people who already use the app keep the old version. It stops with an error if a listed file is missing.
3. Reload the app from a web address (`http://localhost…` or the live site). Opened as a `file://` page there is no offline install and solid operations use the slower solver.

Do **not** edit `js/08-builder-3d.js` or `js/10-paint-studio.js` directly — they are generated and the next build overwrites them.

Each bundle is one closure (`const Paint = (function(){...})()` / `const Builder = ...`), so fragments share variables and are only valid when joined in filename order. Errors in the browser console point at the bundle's line number; search that line's text in `src/` to find the fragment.

## Adding things

- **A 3D shape:** add an entry to `SHAPES` in `src/builder-3d/22b-shape-library.js` (fields plus a `build` function returning a closed solid).
- **Something Image from text can draw:** add an entry to `THINGS` in `js/29-text-to-image.js`, drawn in a 100 × 100 box centred on 0,0. Other words for it go in the synonym list below.

Image from text is drawing code with a fixed vocabulary, not AI. The optional **Local AI** setting sends the prompt to a Stable Diffusion program on the same computer (`/sdapi/v1/txt2img`); other addresses are refused.

## Security notes

- `index.html` carries a Content-Security-Policy: scripts only from this origin, no inline scripts. `wasm-unsafe-eval` is there for Manifold, and `connect-src` allows `localhost` for the optional local AI. Don't add inline `<script>` blocks or `onclick=` attributes; put code in a `js/` file.
- Never put user-supplied text (layer/object/version names, file names) into `innerHTML`; use `textContent`.

## Sketching and rounding edges

- `src/builder-3d/17b-sketch-geometry.js`: the maths behind a sketch (joining lines, closed shapes and holes, arcs, curves, rounded corners). No screen code.
- `src/builder-3d/18-sketch-fillet-undo.js`: the drawing tools and what they show on screen.
- `src/builder-3d/07-fillet.js`: works out a part's edges and builds the round or bevel.
- `src/builder-3d/12-mold-containment.js`: moulds. `_mPlan` works out which way the part comes out and where the seam goes; the `build…` functions make the pieces.
- `src/builder-3d/11-slice-cut.js`: slicing. Closed solids are cut by the solid engine (`CSGEngine.split`); open meshes are clipped triangle by triangle.
- `src/builder-3d/09-edge-picking.js`: picking edges and the live preview.
- `src/builder-3d/04b-lines.js`: lines that stay the same thickness on screen at any zoom.

Each tool's quick controls are in the bar at the bottom of the view: a `.t3-hud-group` in `index.html` marked with `data-t3for="<tool>"`.

## Photos to 3D
- `src/builder-3d/16b-photos-to-3d.js` cuts the object out of each photo, works out where the photo was taken from, and keeps what lies inside every outline. It all runs on the device.
- **Six sides** treats the photos as taken from far away, so flat faces stay flat. **All the way round** also estimates the camera distance.
- Outlines can't show dents or hollows, so those come out filled in.
- Shapes with typed sizes, including the screw thread, are entries in `SHAPES` in `22b-shape-library.js`.

## Checking and fixing models
- `src/builder-3d/06-mesh-repair.js` has `checkMesh()` (finds holes, open seams, faces the wrong way round, inside-out parts and overlapping faces) and `healMesh()` (repairs them, keeping colour).
- `src/builder-3d/06b-fix-model.js` draws the red markings and runs **Fix model**. Parts are checked shortly after any `saveHistory()` or `updateStatus()`; results are kept per geometry, so moving a part costs nothing.
- A surface that passes through itself is not reported as a fault. Parts over 1.5 million triangles are not checked.

## Menus, shortcuts and layout

- **A 2D tool:** add it to `TOOL_GROUPS` in `src/paint-studio/02-tool-rail.js`, say which options it shows in `HUD_FOR` (`04-selection.js`), and handle the pointer in `14-custom-brushes.js`. Handles, outlines and guides go in `drawOverlay()` (`04b-view.js`), never on the artwork canvas.
- **A 2D adjustment layer:** add one entry to `ADJUST` in `src/paint-studio/16b-adjust-layers.js`. The menu, the Layers button and the sliders all come from it.
- **A menu command:** add it to `js/14-menu-bar-3d.js` (3D) or `src/paint-studio/17-wiring.js` (2D). Command search picks it up from there.
- **A shortcut:** add the key to `DEFAULTS` in `js/02-keybindings.js` and what it does to `Keys.run`. Menus and tips show the current key by themselves.
- **A side panel section:** list it in `TABS` in `js/23-panel-manager.js` to give it a switch in the View menu.
- **A question:** use `await msAsk({ title, text, yes })` from `js/02a-ask.js`, never `confirm()` or `alert()`.
