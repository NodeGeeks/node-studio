# NodeStudio

Monorepo for the NodeStudio design app and its AWS backend. This tree contains Phase 1 (shared contracts) and Phase 2 (CDK infrastructure).

```text
packages/shared/    Zod schemas and inferred types
packages/backend/   Lambda entry files (compile-only stubs, no Bedrock calls)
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

Phases 3–5 (Bedrock handlers, Electron, and streaming chat) are not implemented. The Lambda files only exist so the CDK stack can bundle and synth.
