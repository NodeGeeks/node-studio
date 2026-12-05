import { designJobPathSchema, designJobResponseSchema } from '@nodestudio/shared';
import { defaultRuntime, type DesignRuntime } from '../runtime.js';
import { jsonResult, userIdFromEvent, type HttpApiEvent, type HttpApiResult } from './http.js';

/**
 * GET /v1/design/jobs/{jobId}.
 * Thin read of the job item (`PK: USER#<id>`, `SK: JOB#<id>`). No generation pipeline.
 */
export async function handleGetJob(event: HttpApiEvent, runtime: DesignRuntime): Promise<HttpApiResult> {
  const path = designJobPathSchema.safeParse({ jobId: event.pathParameters?.jobId });
  if (!path.success) {
    return jsonResult(400, { error: 'ValidationError', message: 'jobId is required.' });
  }
  if (!runtime.store) {
    return jsonResult(404, { error: 'NotFound', message: `Job ${path.data.jobId} was not found.` });
  }

  const job = await runtime.store.getJob(userIdFromEvent(event), path.data.jobId);
  if (!job) {
    return jsonResult(404, { error: 'NotFound', message: `Job ${path.data.jobId} was not found.` });
  }

  const payload = designJobResponseSchema.safeParse({
    jobId: job.jobId,
    status: job.status,
    ...(job.nodeGraph ? { nodeGraph: job.nodeGraph } : {}),
    ...(job.error ? { error: job.error } : {}),
  });
  if (!payload.success) {
    return jsonResult(500, { error: 'InvalidJobState', message: 'Stored job state is not a valid job payload.' });
  }
  return jsonResult(200, payload.data);
}

/** Lambda entry wired by the CDK stack. */
export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
  return handleGetJob(event, defaultRuntime());
}
