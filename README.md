# NodeStudio

Monorepo for the NodeStudio design app and its AWS backend. This tree contains Phase 1 (shared contracts), Phase 2 (CDK infrastructure), and Phase 3 (Bedrock design handlers).

```text
packages/shared/    Zod schemas and inferred types
packages/backend/   Lambda handlers for chat, generate, and job reads
packages/infra/     AWS CDK v2 app (TypeScript) → CloudFormation
```

## Scripts

```bash
npm install
npm run typecheck
npm test
npm run synth
```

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

Phases 4–5 (Electron, the 3D viewport, and the node editor) are not implemented.
