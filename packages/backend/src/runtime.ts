import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { randomUUID } from 'node:crypto';
import { resourceIdSchema } from '@nodestudio/shared';
import type { ImageLoader } from './images/image-loader.js';
import { createS3ImageLoader } from './images/s3-loader.js';
import type { DesignStore } from './store/design-store.js';
import { createDynamoStore } from './store/dynamo-store.js';

/**
 * Dependencies for the design handlers.
 * Tests pass a fake Bedrock client. Lambda uses `defaultRuntime()`, which
 * reads model ids from the environment and does not embed secrets.
 */
export interface DesignRuntime {
  bedrock: Pick<BedrockRuntimeClient, 'send'>;
  store?: DesignStore;
  imageLoader?: ImageLoader;
  chatModelId: string;
  generateModelId: string;
  maxTokens: number;
  now?: () => Date;
  newId?: (prefix: 'session' | 'job') => string;
}

const DEFAULT_CHAT_MODEL_ID = 'anthropic.claude-sonnet-4-6';
const DEFAULT_GENERATE_MODEL_ID = 'amazon.nova-2-lite-v1:0';

export function createRuntime(env: NodeJS.ProcessEnv = process.env): DesignRuntime {
  const tableName = env.TABLE_NAME;
  const bucket = env.ASSETS_BUCKET_NAME;
  return {
    bedrock: new BedrockRuntimeClient({}),
    store: tableName ? createDynamoStore(tableName) : undefined,
    imageLoader: bucket ? createS3ImageLoader(bucket) : undefined,
    chatModelId: env.CHAT_MODEL_ID || DEFAULT_CHAT_MODEL_ID,
    generateModelId: env.GENERATE_MODEL_ID || DEFAULT_GENERATE_MODEL_ID,
    maxTokens: parseMaxTokens(env.MAX_TOKENS),
  };
}

let cached: DesignRuntime | undefined;

export function defaultRuntime(): DesignRuntime {
  if (!cached) cached = createRuntime();
  return cached;
}

export function allocateId(runtime: DesignRuntime, prefix: 'session' | 'job'): string {
  const id = runtime.newId?.(prefix) ?? `${prefix}-${randomUUID()}`;
  const parsed = resourceIdSchema.safeParse(id);
  if (!parsed.success) {
    throw new Error(`Generated ${prefix} id is not a resource id.`);
  }
  return parsed.data;
}

export function timestamp(runtime: DesignRuntime): string {
  return (runtime.now ?? (() => new Date()))().toISOString();
}

function parseMaxTokens(raw: string | undefined): number {
  const value = Number(raw ?? '4096');
  if (!Number.isInteger(value) || value < 1 || value > 200_000) return 4096;
  return value;
}
