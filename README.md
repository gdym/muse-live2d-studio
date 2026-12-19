# Muse Live2D Studio

A zero-SDK WebGL2 Live2D studio starring **Muse**, a blue-haired whale-maid
character: gradient blue wavy hair, whale fin ears, a large whale tail, a
frilled maid headdress with navy bows, and a navy maid dress with apron.

The model is rigged from 50 pixel-aligned RGBA parts (decomposed from one
character sheet with the Nano Banana 3 workflow) and animated by a custom
WebGL2 engine with Bézier FFD deformation, stencil masking and Physics3-style
pendulum physics. Face tracking runs 100% locally in the browser via
MediaPipe (ARKit 52 blendshapes) — camera frames never leave the device.
An Electron transparent desktop-pet mode is included.

## Credit & licence

This project is built on
[Misakago/langcore-live2d-studio](https://github.com/Misakago/langcore-live2d-studio)
(AGPL-3.0), including its `nb3-live2d-studio` Agent Skill workflow, WebGL2
engine, rig tooling and studio UI. The Muse character pack
(`src/characters/muse/`, `public/characters/muse/`) and its source sheets
(`assets-src/muse/`) are original assets created for this fork; upstream
character assets are not included. See `NOTICE.md` and `LICENSE`.

## Run locally

```bash
npm install
npm run dev        # Vite dev server
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build
npm run test:pet   # desktop-pet bridge unit tests
```

## Rebuild the Muse character pack

The five chroma-green source sheets used for regeneration live in `assets-src/muse/`
(`master_front.png`, `sheet1_clean_body.png`, `sheet2_back_hair_tail.png`,
`sheet3_front_hair_fins.png`, `expr_happy_open.png`).
Regenerate the 50 parts + `rig.json` with:

```bash
node scripts/recipes/muse.recipe.mjs
```

The recipe uses `@napi-rs/canvas` at build time to trace the original silhouettes,
extend artwork behind moving layers and draw independent facial features.
The sheets share an 864×1152 coordinate system. The face axis is x=405,
with extra space on the right for the tail.
Eye layers, brows, nose and drawn mouth features use 3× texture resolution.
Their rig bounds are expressed in the original sheet coordinates.

Regeneration writes `public/characters/muse/` and a masked neutral preview at
`assets-src/muse/composite-check.png`. Run `npm run check:packs` and
`node --test tests/museAssets.test.mjs` to check the part files, stencil order,
landmarks and silhouette coverage. Inspect the preview and test blinks,
vowels, head turns and arm swings in the studio before publishing.

## Deploy (Cloudflare Workers Static Assets)

```bash
npm run build
npm run deploy     # wrangler deploy --config config/wrangler.jsonc
```

Requires a Cloudflare account (`wrangler login`) or a Workers Builds Git
connection. The Worker name is `muse-live2d-studio`; the presence-counter
Durable Object and static-assets config live in `config/wrangler.jsonc`.
