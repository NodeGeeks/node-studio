# NodeStudio

Monorepo for the NodeStudio design app and its AWS backend. This tree contains Phase 1 (shared contracts), Phase 2 (CDK infrastructure), Phase 3 (Bedrock design handlers), and Phase 4 (Electron desktop and 3D viewport).

```text
packages/shared/    Zod schemas and inferred types
packages/desktop/   Electron, React, and the manifold viewport
packages/backend/   Lambda handlers for chat, generate, and job reads
packages/infra/     AWS CDK v2 app (TypeScript) → CloudFormation
```

## Scripts

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run synth
```

`npm run dev` opens the Electron desktop app. It needs a display. The window is the Phase 4 UI: a printer bed for FDM and MSLA, a manifold mesh, and save/export dialogs. It does not call AWS.

`npm run synth` runs `cdk synth` in `packages/infra` and writes the template to `packages/infra/cdk.out/NodeStudio.template.json`.

## Shared contracts

`@nodestudio/shared` exports strict Zod schemas and inferred types for:

- `PrinterProfile` — FDM or MSLA kinematics, build volume, nozzle, layer heights, XY resolution, material, and clearance
- `NodeGraph` — nodes and edges for primitive generators, boolean ops, fillets, auto-splitters, and dimensional constraints
- Design API bodies for `POST /v1/design/chat`, `POST /v1/design/generate` (JSON graph plus an optional S3 presigned URL), and `GET /v1/design/jobs/{jobId}`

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

`POST /v1/design/chat` calls Bedrock `ConverseStream` and returns `text/event-stream` tokens. `POST /v1/design/generate` calls `Converse` with a NodeGraph tool schema, then repairs the graph for the active kinematics. FDM clamps wall thickness to `2 * nozzleDiameterMm`. MSLA uses XY resolution and layer height instead of a nozzle wall. Both apply `clearanceToleranceMm` and add `AutoSplitWithPins` when the part exceeds `buildVolumeMm`. `GET /v1/design/jobs/{jobId}` reads the job item (`PK: USER#<id>`, `SK: JOB#<id>`).

The Bedrock client is constructed from the Lambda environment. Model ids are not secrets. Unit tests pass a fake `BedrockRuntimeClient` and do not call AWS.

## Desktop

`packages/desktop` is the Phase 4 Electron app (`contextIsolation: true`, `nodeIntegration: false`). From the repo root:

```bash
npm install
npm run dev
```

The window opens a Vite + React renderer. The 3D view is a print bed whose grid and volume cage match the active `buildVolumeMm`, plus a mesh compiled from the sample (or a loaded) `NodeGraph` with `manifold-3d` WASM.

Local defaults, one per kinematics:

- **FDM:** 220 × 220 × 250 mm bed, 0.4 mm nozzle. Feature warnings use a 2 × nozzle wall.
- **MSLA:** 150 × 80 × 175 mm bed, 35 µm XY resolution. Resin has no nozzle. Feature warnings use one pixel in XY and `minLayerHeightMm` in Z. The shared schema still requires `nozzleDiameterMm`, so the MSLA default stores a nominal 0.05 mm that the bed, the rules, and the UI do not treat as a nozzle.

Switching FDM / MSLA restores that kinematics' profile and rescales the bed. The build-volume fields rescale the current bed in place.

File actions go through `window.nodeStudioAPI`:

- Save and open `.nodestudio` (printer profile + node graph JSON)
- Export `.stl` or `.3mf` by writing the compiled mesh bytes

Phase 5 (node canvas, Cognito, and the streaming chat sidebar) is not in this app.
