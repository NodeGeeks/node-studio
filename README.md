# NodeStudio

Desktop app for filament prints, resin prints, mill jobs, and laser jobs. First open asks you to agree to the [terms of use](TERMS.md). Then it asks Print, Mill, or Laser. Print then asks Filament or Resin. Then pick the brand and the model. The hobby path is download, open, agree to the terms, pick the job, and finish one part.

This repository is the monorepo for that app and its AWS backend: shared contracts, CDK infrastructure, Bedrock design handlers, and the Electron desktop app (printer bed, node canvas, and Meshy).

```text
packages/shared/    Zod schemas and inferred types
packages/desktop/   Electron, React, node canvas, and the manifold viewport
packages/backend/   Lambda handlers for chat, generate, and job reads
packages/infra/     AWS CDK v2 app (TypeScript) → CloudFormation
```

## Hobby path

Download NodeStudio, open the window, agree to the terms of use, pick Print, Mill, or Laser, then pick the brand and the model, then finish one job. The public tutorial is `docs/tutorial.html`. That path does not use a clone, npm, or a terminal.

Desktop installers are on the [latest NodeStudio release](https://github.com/NodeGeeks/node-studio/releases/tag/latest):

- Windows: [Installer for 64-bit Windows](https://github.com/NodeGeeks/node-studio/releases/tag/latest)
- Mac Apple silicon: [Disk image for M-series Macs](https://github.com/NodeGeeks/node-studio/releases/tag/latest)
- Mac Intel: [Disk image for Intel Macs](https://github.com/NodeGeeks/node-studio/releases/tag/latest)
- Linux: [AppImage for 64-bit Linux](https://github.com/NodeGeeks/node-studio/releases/tag/latest)

`npm run dist:linux`, `npm run dist:win`, and `npm run dist:mac` rebuild those files. Tagging `v*` runs `.github/workflows/desktop-release.yml` and uploads the installers to the matching GitHub Release. Those tags also upload the update files electron-updater needs (`latest.yml`, `latest-linux.yml`, `latest-mac.yml`, and the Mac zip). Earlier release assets stay as they are.

Looking for a new version is optional and starts off. After a job is chosen, **Updates** holds that setting and **Check for updates**. NodeStudio asks before it downloads or installs. Windows and Mac builds are unsigned, so those computers may ask you to confirm.

**Theme** sits on the first-run screen and in the job window header. Choose Light, Dark, or System default. The choice is saved with the rest of the window. Light, Dark, and System default all paint the first-run screen, the job window, the 3D bed, and the layer preview. System default follows this computer, including when the operating system theme changes.

## Terms of use

The first launch shows the terms of use before the job picker. **Agree** stays off until the checkbox is checked. **Decline** closes the app. Acceptance and the terms version are saved with the rest of the window. If there is no acceptance, or the terms version changed, NodeStudio asks again. **About** shows the same terms, the Grok disclaimer, and the accepted terms version.

Read the full terms in [TERMS.md](TERMS.md) and on the [terms page](docs/terms.html). NodeStudio is provided as-is, with no warranty. You are responsible for following local, state, and federal law, and for safe use of filament printers, resin printers, CNC mills, and lasers, including materials, ventilation, and machine setup. Filament and resin stay separate. Resin has no nozzle. Meshy suggestions are not professional advice.

Most of NodeStudio was developed with Grok. Grok helped write and revise the application. NodeGeeks, Aaron Russell, and other contributors remain responsible for what they publish. Grok output can be wrong. The as-is terms and the safety duties still apply.

## Advanced note

Contributors run the same Electron window from a clone. Node.js 22 or newer:

```bash
git clone https://github.com/NodeGeeks/node-studio.git
cd node-studio
npm install
npm run dev
```

`npm run typecheck`, `npm test`, and `npm run synth` are the other repository scripts.

`npm run dev` opens the Electron desktop app. It needs a display. With no `nodestudio.config.json`, Meshy stays on this computer. Chat and **Generate Model on Plate** do not call AWS. **Save** and **Open** write a `.nodestudio` file on this disk. Show advanced restores Local bypass, Local mock, axis drives, the node graph, and printer protocols.

`npm run synth` runs `cdk synth` in `packages/infra` and writes the template to `packages/infra/cdk.out/NodeStudio.template.json`.

## GitHub Pages

The showcase and tutorial live in `docs/`. They are static files. GitHub Pages can publish that folder from `main` after Pages is turned on for this repository: Settings → Pages → Deploy from a branch → `main` → `/docs`. The expected project URL is `https://nodegeeks.github.io/node-studio/`. Pages is a repository setting. This tree does not turn it on.

## Shared contracts

`@nodestudio/shared` exports strict Zod schemas and inferred types for:

- `PrinterProfile` — FDM, MSLA, CNC, or LASER kinematics, build volume, nozzle, layer heights, XY resolution, material, clearance, material shrinkage, resin hollow settings, mill tool settings, and laser power and speed
- `NodeGraph` — nodes and edges for primitive generators, boolean ops, fillets, auto-splitters, and dimensional constraints
- Design API bodies for `POST /v1/design/chat`, `POST /v1/design/generate` (JSON graph plus an optional S3 presigned URL), and `GET /v1/design/jobs/{jobId}`
- `POST` and `GET /v1/projects/current` for the signed-in user's project file and STL

## Infrastructure

The `NodeStudio` stack synthesizes with no hardcoded secrets:

- Cognito user pool and a public app client (authorization-code grant, no client secret, so the desktop login uses PKCE)
- HTTP API with a Cognito JWT authorizer and the three design routes
- Node.js 22 Lambdas bundled with esbuild. Bedrock IAM is only `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on the configured foundation model ids
- S3 bucket for project snapshots, reference images, and `.stl` / `.3mf` artifacts, with a 7-day lifecycle on `tmp/`
- DynamoDB table with partition key `PK` (`USER#<id>`) and sort key `SK` (`SESSION#<id>` or `JOB#<id>`)

CloudFormation outputs: `ApiEndpointUrl`, `UserPoolId`, `UserPoolClientId`, `AssetsBucketName`.

Model ids, max tokens, and the bucket name are injected into Lambda environment variables. Model ids and max tokens are stored in SSM Parameter Store. Defaults are `anthropic.claude-sonnet-4-6`, `amazon.nova-2-lite-v1:0`, and `4096`. Override them at synth time:

```bash
npm run synth -w @nodestudio/infra -- -c chatModelId=anthropic.claude-sonnet-4-6 -c generateModelId=amazon.nova-2-lite-v1:0 -c maxTokens=4096
```

## Backend

`POST /v1/design/chat` calls Bedrock `ConverseStream` and returns `text/event-stream` tokens. `POST /v1/design/generate` calls `Converse` with a NodeGraph tool schema, then repairs the graph for the active kinematics. FDM clamps wall thickness to `2 * nozzleDiameterMm`. MSLA uses XY resolution and layer height instead of a nozzle wall. Both apply `clearanceToleranceMm` and add `AutoSplitWithPins` when the part exceeds `buildVolumeMm`. Material shrinkage is separate from clearance: slice and export on the desktop grow the mesh by `1 / (1 - percent/100)`. `GET /v1/design/jobs/{jobId}` reads the job item (`PK: USER#<id>`, `SK: JOB#<id>`).

The Bedrock client is constructed from the Lambda environment. Model ids are not secrets. Unit tests pass a fake `BedrockRuntimeClient` and do not call AWS.

## Desktop

`packages/desktop` is the Electron app (`contextIsolation: true`, `nodeIntegration: false`). Hobby makers use the release download. From the repo root, before any AWS deploy:

```bash
npm install
npm run dev
```

No config file is required. The header shows **Local bypass**. Chat and **Generate Model on Plate** use a local mock that returns a schema-valid `NodeGraph` for the active FDM, MSLA, CNC, or LASER profile. The React Flow canvas edits `BasePrimitive`, `Extrude`, `Fillet`, `BooleanDiff`, and `AutoSplitWithPins`. Parameter changes recompile the mesh with `manifold-3d`. **Export STL** and **Export 3MF** write that mesh through the main-process save dialog. **Export G-code** uses the same save dialog.

**Slice** compiles the current mesh. If `orca-slicer` or `prusa-slicer` is on `PATH`, an FDM profile is sliced with that CLI (OrcaSlicer first, then PrusaSlicer) and the G-code layers draw on the bed. Filament infill density and pattern go to that CLI: OrcaSlicer gets `--sparse-infill-density` and `--sparse-infill-pattern`, and PrusaSlicer gets `--fill-density` and `--fill-pattern`. Filament supports can be turned on or off. Style is Grid, Snug, or Tree. Spacing, overhang threshold, and thickness go to that CLI where it accepts them. Thickness follows the nozzle. If neither binary is installed, the window says so and shows a local slice plan instead, using the same density and pattern, including filament supports when they are on. The preview draws those supports in cyan, apart from the lime model toolpath. MSLA slices the mesh into layer images. Burn-in layers stay at the burn-in exposure, transition layers fade to the normal exposure, and the time estimate adds a lift and a return. Anti-aliasing is Off, Smooth, Sharpen, or Contrast, and the layer preview shows that mask. Hollow is Off or On. On leaves a resin shell whose thickness uses the XY pixel and the layer height, not a nozzle. Drain holes open the bottom wall, and an optional resin lattice can fill the cavity. That lattice is not a filament infill pattern. The layer preview and **Export SL1** show the hollow shell, the drain holes, and the lattice when those are on. **Export SL1** writes a Prusa SL1 archive: a zip of `config.ini` and one 8-bit grayscale PNG per layer. Original Prusa SL1 reads a 1440×2560 `.sl1` file (`printerModel` `SL1`). Original Prusa SL1S SPEED reads a 1620×2560 `.sl1s` file (`printerModel` `SL1S`). The firmware fades after the first layer, so a longer burn-in run is in the preview and the time estimate, and the note says so. The FDM slicer is not called. PrusaLink can receive the SL1 archive. ChiTu SDCP does not.

**Generate supports** on a resin job places MSLA pillars under overhangs and islands. Style is Light, Medium, or Heavy. Tip penetration is how far the tip enters the model. Base size, thickness, and spacing are resin millimetres. They do not use nozzle diameter or filament wall rules. Bridges join nearby supports. A support can also be drawn by hand between two existing supports. The vat draws those supports, and Slice paints them into the resin mask. Filament supports stay on the filament path.

Saved profiles live in the Electron user-data file `machine-state.json`. That file also stores the theme choice. First open asks for a brand, then a model. Filament brands include Bambu Lab, Prusa, Creality, Elegoo, Anycubic, FlashForge, QIDI, Sovol, Voron, UltiMaker, Raise3D, Snapmaker, and AnkerMake. Resin brands include Elegoo, Anycubic, Phrozen, Prusa, Formlabs, and Creality. Mill brands include Carbide 3D, Onefinity, Genmitsu, Sienci, Inventables, Makera, and Tormach. Laser brands include xTool, Glowforge, Ortur, Atomstack, Creality, Sculpfun, LONGER, Snapmaker, OMTech, and Thunder Laser. Each model loads its published build volume and the settings that machine uses. Filament and resin stay separate. Resin has no nozzle and does not use filament wall rules. Custom machines stay available, including a tall gantry (600 × 600 × 1500 mm, X ball screw at 20 mm/rev, Y belt, Z ball screw at 10 mm/rev). Each axis is a belt, lead screw, or ball screw. Screw axes store pitch. The nozzle field is hidden on MSLA, CNC, and LASER. **Material shrinkage** is a percent on both FDM and MSLA. At 0 the mesh is unchanged. Above 0, slice and export grow every axis by `1 / (1 - percent/100)` so the printed part matches the design. Clearance stays its own millimetre offset. Mill and laser jobs do not apply shrinkage, nozzle walls, or resin pixel rules.

**Printer connection** picks a LAN protocol. The desktop process opens the socket. The panel shows Connected, Printing with progress when the printer reports it, or Disconnected when the printer does not answer. A refused start stays Disconnected and does not show a running print. A camera URL (MJPEG or a snapshot) sits beside that status. When the printer exposes a snapshot the window can read, that picture is shown too. An offline printer or camera does not block the rest of the window.

- **Moonraker** (Klipper). Host and port, usually 7125. **Send print** uploads FDM G-code and starts it. **Pause** and **Resume** control that job. Stock Elegoo Neptune 4 and OrangeStorm machines use this path. Elegoo Link was not bundled: it is a C++ SDK, and a native addon is not practical in this Linux Electron tree.
- **PrusaLink**. Username and password from the printer. Uploads a Prusa SL1 or SL1S archive, or FDM G-code, and starts it. Pause, resume, and progress use the job API. A camera snapshot is read when the printer exposes one.
- **OctoPrint**. API key. Uploads G-code, starts, pauses, resumes, and reads progress. The usual webcam stream is `/webcam/?action=stream`.
- **Bambu LAN** through `bambu-js`. Serial number and access code. Status and camera work with those. Print, pause, and resume need **LAN Only Mode** and **Developer Mode**. Without both, firmware since early 2025 ignores those commands. Bambu starts a sliced 3MF. NodeStudio FDM G-code can be uploaded and is not started.
- **ChiTu SDCP**. **Discover** broadcasts on UDP 3000. Status uses WebSocket 3030. A camera frame is shown when the printer returns an RTSP URL and ffmpeg can read it. Resin is not uploaded: ChiTu printers read CTB or GOO, and an SL1 archive is for Prusa.
- **Anycubic LAN**. Newer FDM printers in LAN Mode, spoken from Node. Python is not bundled. LAN Mode must be on. Kobra 2 and earlier do not use this handshake. Upload, start, pause, resume, and progress use that LAN session. The camera is HTTP-FLV; a frame is shown when ffmpeg can read it.

Photon resin printers on the older undocumented TCP port, Anycubic cloud tokens, Bambu cloud, and hosted Prusa Connect are not connected.

The 3D view is a print bed whose grid and volume cage match the active `buildVolumeMm`. Models draw as solid parts. The sample plate shows a solid top, a round hole, and a boss. Click a model to select it; the selection is a bright outline. Right-click that model and choose **Duplicate**, **Rotate 90°**, or **Delete**. Drag a selected model to move it. The selection bar also duplicates, rotates about Z, and sets a uniform scale. The move, the copy, the rotation, and the scale stay inside the active build volume on both the FDM bed and the MSLA vat.

Right-click an empty part of the bed to add a model. The menu lists the sphere, stepped pyramid, D&D character, and 3DBenchy, plus **Choose a file…** for any STL. Those four samples are real STL files in `packages/desktop/samples/` (`sphere.stl`, `pyramid.stl`, `character.stl`, `benchy.stl`). They are not downloaded and they are not uploaded anywhere. `benchy.stl` is the official classic 3DBenchy, unchanged, 225,706 triangles. It is CC0 1.0 from [3dbenchy.com](https://www.3dbenchy.com/license/). Optional credit: `#3DBenchy by Daniel Norée and Paulo Kiefe – 3dbenchy.com`.

After **Slice**, the layer slider shows a filled picture of that layer. On FDM the picture draws the walls and the infill, sits next to the toolpath lines, and the slicer note gives a time estimate from the axis drives: a belt uses the print speed, a lead screw is slower, and a ball screw can move faster. Filament supports, when on, draw in cyan beside the lime model toolpath, and the layer preview uses the same two colors. Support beads use the nozzle width and the layer height. The tall gantry’s Z ball screw is called out with its 1500 mm of travel. On MSLA the picture is the resin mask, including gray edges when anti-aliasing is on and including supports when they were generated. The caption names burn-in, transition, or normal, and that layer’s exposure. When hollow is on, that mask is the shell, with drain holes and the lattice when those are on. The filament toolpath is not drawn. The time estimate adds the lift and the return, not only the exposure.

**Overhang** and **Wall thickness** recolor the mesh on the bed. Overhang marks faces past 45° from vertical. Wall thickness uses a 2 × nozzle floor on FDM. On MSLA it uses the XY pixel and the resin layer height, and it does not use the nozzle. Turn a toggle on again to clear it.

**Print** on an FDM profile is speed, hotend temperature, and bed temperature. Filament jobs also set infill density, a preset pattern, or a custom pattern. Presets are Quarter Cubic, Gyroid, Cubic, Octet, Tri-Hexagon, Concentric, Cross, Grid, Cubic Subdivision, Cross 3D, and Triangle. Filament supports can be turned on or off. Style is Grid, Snug, or Tree. Spacing, overhang threshold, and thickness follow the nozzle. On an MSLA profile Print is burn-in layers and exposure, transition layers, normal exposure, lift height, lift speed, and anti-aliasing. Hollow, shell thickness, drain holes, and the resin lattice sit with those resin settings. Resin jobs do not use filament infill. Generate supports places resin supports on the MSLA path. The other process's settings stay hidden. The values are saved with the printer profile.

**CNC** generates a 2.5D pocket and contour from the model on the plate. Tool diameter, stepdown, feed, plunge, safe Z, and cut depth are saved with the mill profile. **Generate path** draws that toolpath on the bed. **Export G-code** writes a GRBL mill file on this computer.

**LASER** generates an engrave or cut path from the same model. Power is the GRBL S value, with speed and pass count. Engrave uses `M4`. Cut uses `M3`. **Export G-code** writes a GRBL laser file on this computer. NodeStudio does not send mill or laser jobs over the network.

A chosen model loads that machine's published defaults. A Bambu Lab P1S is 256 × 256 × 256 mm with a 0.4 mm nozzle. An Elegoo Saturn 4 Ultra is a 218.88 × 122.88 × 220 mm vat at 24 µm XY. A Carbide 3D Shapeoko 5 Pro 4×4 is 1237 × 1237 × 155 mm. An xTool S1 is 498 × 319 × 42 mm. Custom still starts from the local fallback for that job:

- **FDM:** 220 × 220 × 250 mm bed, 0.4 mm nozzle. Feature warnings and Meshy use a 2 × nozzle wall.
- **MSLA:** 150 × 80 × 175 mm bed, 35 µm XY resolution. Resin has no nozzle. Feature warnings and Meshy use one pixel in XY and `minLayerHeightMm` in Z. The shared schema still requires `nozzleDiameterMm`, so the MSLA default stores a nominal 0.05 mm that the bed, the rules, and the UI do not treat as a nozzle.
- **CNC:** 300 × 180 × 45 mm work area, 3.175 mm tool, 1 mm stepdown, 800 mm/min feed. Feature warnings use the tool diameter.
- **LASER:** 400 × 400 × 40 mm work area, engrave mode, S800, 1200 mm/min.

Switching FDM / MSLA / CNC / LASER restores that kinematics' profile and rescales the bed. The build-volume fields rescale the current bed in place. Custom machines are saved with **Save as new**. Show advanced still reveals the full controls.

To call a deployed stack, copy `packages/desktop/nodestudio.config.example.json` to `nodestudio.config.json` in the working directory (or the Electron userData directory) and fill in the CloudFormation outputs:

- `UserPoolId`
- `UserPoolClientId`
- `ApiEndpointUrl`

Add `CognitoDomain`, the hosted UI prefix (for example `nodestudio-<account-id>`). That prefix is not a stack output and it is not a secret. Do not add a client secret. The app client is public. **Sign in** opens the Cognito hosted UI with PKCE and the redirect `nodestudio://auth/callback`. After sign-in, Meshy says **Live API**. **Send** posts `POST /v1/design/chat` as server-sent events, and **Generate Model on Plate** posts `POST /v1/design/generate`. Both requests send the Cognito ID token as a bearer token. **Attach image** adds one png, jpeg, gif, or webp reference picture to that turn. The picture bytes go in the request. They are not written into the repo. The same four values can be set with `NODESTUDIO_USER_POOL_ID`, `NODESTUDIO_USER_POOL_CLIENT_ID`, `NODESTUDIO_API_ENDPOINT_URL`, and `NODESTUDIO_COGNITO_DOMAIN`.

**Use local bypass** stays available when outputs are present, so the canvas and export still run if sign-in is not set up. With no `nodestudio.config.json`, the app stays on the local bypass and does not read or write a session. When sign-in does run, Cognito tokens are encrypted with `safeStorage` before they are written, and they are not logged. If the OS cannot encrypt, the session is kept for that window only and nothing is written to disk.

**Save** and **Open** always use a file on this computer. With no config file, that is the only place a project is stored, and the bar under the header says so. After sign-in, **Save to account** stores the `.nodestudio` project and the current STL under that user's prefix (`snapshots/<user>/project.nodestudio` and `artifacts/<user>/mesh.stl`). **Open from account** loads both. The server chooses the keys. A request cannot name another user's prefix.

File actions go through `window.nodeStudioAPI`:

- Save and open `.nodestudio` on this computer (printer profile + node graph JSON). A signed-in user can also save and open that file plus the current STL in their assets-bucket prefix.
- Export `.stl` or `.3mf` by writing the compiled mesh bytes
- Export `.gcode` from the slicer toolpath, from the local slice plan when no slicer CLI is installed, or from a CNC or laser path
