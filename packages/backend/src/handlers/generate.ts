import { ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { designGenerateRequestSchema, designGenerateResponseSchema, nodeGraphSchema, type DesignGenerateResponse } from '@nodestudio/shared';
import { extractNodeGraphInput } from '../bedrock/graph-output.js';
import { userContent } from '../bedrock/messages.js';
import { repairNodeGraph } from '../graph/repair.js';
import { nodeGraphToolConfig } from '../graph/tool-schema.js';
import { ImageLoadError } from '../images/image-loader.js';
import { buildSystemPrompt } from '../prompt/system-prompt.js';
import { allocateId, defaultRuntime, timestamp, type DesignRuntime } from '../runtime.js';
import { jobRecord } from '../store/design-store.js';
import { jsonResult, publicErrorMessage, readJsonBody, userIdFromEvent, validationError, type HttpApiEvent, type HttpApiResult } from './http.js';

/**
 * POST /v1/design/generate.
 * Asks Bedrock for a NodeGraph via tool use, then clamps walls and splits
 * parts that do not fit the active printer. The client is injectable.
 */
export async function handleGenerate(event: HttpApiEvent, runtime: DesignRuntime): Promise<HttpApiResult> {
  const body = readJsonBody(event);
  if (!body.ok) return body.result;

  const request = designGenerateRequestSchema.safeParse(body.value);
  if (!request.success) return validationError(request.error);

  const userId = userIdFromEvent(event);
  const jobId = allocateId(runtime, 'job');
  const profile = request.data.printerProfile;

  let content;
  try {
    content = await userContent(
      request.data.prompt,
      request.data.referenceImageKeys,
      runtime.imageLoader,
      request.data.referenceImages,
    );
  } catch (error) {
    if (error instanceof ImageLoadError) {
      return jsonResult(400, { error: 'ImageError', message: error.message });
    }
    throw error;
  }

  let response;
  try {
    response = await runtime.bedrock.send(
      new ConverseCommand({
        modelId: runtime.generateModelId,
        system: [{ text: buildSystemPrompt(profile) }],
        messages: [{ role: 'user', content }],
        inferenceConfig: { maxTokens: runtime.maxTokens, temperature: 0 },
        toolConfig: nodeGraphToolConfig(),
      }),
    );
  } catch (error) {
    console.error('Bedrock Converse failed', error instanceof Error ? error.name : 'UnknownError');
    return finish(runtime, userId, failed(jobId, publicErrorMessage(error)));
  }

  const parsed = nodeGraphSchema.safeParse(extractNodeGraphInput(response));
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join('; ').slice(0, 4_000);
    return finish(runtime, userId, failed(jobId, message || 'The model did not return a NodeGraph.'));
  }

  try {
    const nodeGraph = repairNodeGraph(parsed.data, profile);
    return finish(runtime, userId, { jobId, status: 'succeeded', nodeGraph });
  } catch (error) {
    return finish(runtime, userId, failed(jobId, publicErrorMessage(error)));
  }
}

/** Lambda entry wired by the CDK stack. */
export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
  return handleGenerate(event, defaultRuntime());
}

function failed(jobId: string, error: string): DesignGenerateResponse {
  return { jobId, status: 'failed', error: error.slice(0, 4_000) };
}

async function finish(
  runtime: DesignRuntime,
  userId: string,
  payload: DesignGenerateResponse,
): Promise<HttpApiResult> {
  const body = designGenerateResponseSchema.parse(payload);
  if (runtime.store) {
    await runtime.store.putJob(
      jobRecord({
        userId,
        jobId: body.jobId,
        status: body.status === 'succeeded' ? 'succeeded' : 'failed',
        nodeGraph: body.nodeGraph,
        error: body.error,
        updatedAt: timestamp(runtime),
      }),
    );
  }
  return jsonResult(200, body);
}
