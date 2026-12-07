import { z } from 'zod';
import { nodeGraphSchema } from './node-graph.js';
import { printerProfileSchema } from './printer-profile.js';
import { objectKeySchema, resourceIdSchema } from './units.js';

/** Canonical routes implemented by the HTTP API. */
export const apiRoutes = {
  designChat: { method: 'POST', path: '/v1/design/chat' },
  designGenerate: { method: 'POST', path: '/v1/design/generate' },
  designJob: { method: 'GET', path: '/v1/design/jobs/{jobId}' },
  projectCurrent: { method: 'POST', path: '/v1/projects/current' },
} as const;

export const chatRoleSchema = z.enum(['user', 'assistant']);

/** Picture bytes on a chat or generate turn. Not an S3 key and not a secret. */
export const inlineReferenceImageSchema = z
  .object({
    contentType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
    dataBase64: z.string().trim().min(1).max(2_000_000),
  })
  .strict();

export const chatMessageSchema = z
  .object({
    role: chatRoleSchema,
    content: z.string().trim().min(1).max(32_000),
    /** S3 keys for optional sketch or reference images. */
    imageKeys: z.array(objectKeySchema).max(8).optional(),
    /** One reference picture attached to this turn. */
    images: z.array(inlineReferenceImageSchema).max(1).optional(),
  })
  .strict();

/** Body of `POST /v1/design/chat`. The response is `text/event-stream`. */
export const designChatRequestSchema = z
  .object({
    sessionId: resourceIdSchema.optional(),
    printerProfile: printerProfileSchema,
    messages: z.array(chatMessageSchema).min(1).max(100),
  })
  .strict();

/** JSON payload of one SSE `data:` line from `POST /v1/design/chat`. */
export const designChatStreamEventSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('session'),
      sessionId: resourceIdSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('token'),
      text: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal('done'),
      sessionId: resourceIdSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('error'),
      message: z.string().trim().min(1).max(4_000),
    })
    .strict(),
]);

/** Optional generated object. `presignedUrl` is omitted when the client does not need a download. */
export const presignedAssetSchema = z
  .object({
    key: objectKeySchema,
    presignedUrl: z.string().url().optional(),
    contentType: z.string().trim().min(1).max(200).optional(),
    filename: z.string().trim().min(1).max(255).optional(),
    expiresInSeconds: z
      .number()
      .int()
      .positive()
      .max(60 * 60 * 24 * 7)
      .optional(),
  })
  .strict();

/** Body of `POST /v1/design/generate`. */
export const designGenerateRequestSchema = z
  .object({
    sessionId: resourceIdSchema.optional(),
    printerProfile: printerProfileSchema,
    prompt: z.string().trim().min(1).max(16_000),
    referenceImageKeys: z.array(objectKeySchema).max(8).optional(),
    referenceImages: z.array(inlineReferenceImageSchema).max(1).optional(),
  })
  .strict();

export const designGenerateStatusSchema = z.enum(['accepted', 'succeeded', 'failed']);

/** JSON body of `POST /v1/design/generate`. */
export const designGenerateResponseSchema = z
  .object({
    jobId: resourceIdSchema,
    status: designGenerateStatusSchema,
    nodeGraph: nodeGraphSchema.optional(),
    asset: presignedAssetSchema.optional(),
    error: z.string().trim().min(1).max(4_000).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    requireOutcome(body, ctx);
  });

export const jobStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed']);

/** Path parameters for `GET /v1/design/jobs/{jobId}`. */
export const designJobPathSchema = z
  .object({
    jobId: resourceIdSchema,
  })
  .strict();

/** JSON body of `GET /v1/design/jobs/{jobId}`. */
export const designJobResponseSchema = z
  .object({
    jobId: resourceIdSchema,
    status: jobStatusSchema,
    nodeGraph: nodeGraphSchema.optional(),
    asset: presignedAssetSchema.optional(),
    error: z.string().trim().min(1).max(4_000).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    requireOutcome(body, ctx);
  });

function requireOutcome(
  body: { status: string; nodeGraph?: unknown; error?: string },
  ctx: z.RefinementCtx,
): void {
  if (body.status === 'succeeded' && body.nodeGraph === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['nodeGraph'],
      message: 'nodeGraph is required when status is succeeded',
    });
  }
  if (body.status === 'failed' && body.error === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['error'],
      message: 'error is required when status is failed',
    });
  }
}

/** STL snapshot stored next to a project. The bytes are not a secret. */
export const projectMeshSchema = z
  .object({
    format: z.literal('stl'),
    dataBase64: z.string().trim().min(1).max(6_000_000),
  })
  .strict();

/** Body of `POST /v1/projects/current`. The server chooses the object keys. */
export const saveProjectRequestSchema = z
  .object({
    project: z.string().trim().min(1).max(4_000_000),
    mesh: projectMeshSchema,
  })
  .strict();

export const saveProjectResponseSchema = z
  .object({
    projectKey: objectKeySchema,
    meshKey: objectKeySchema,
  })
  .strict();

/** JSON body of `GET /v1/projects/current`. */
export const loadProjectResponseSchema = z
  .object({
    projectKey: objectKeySchema,
    project: z.string().trim().min(1).max(4_000_000),
    meshKey: objectKeySchema,
    mesh: projectMeshSchema,
  })
  .strict();

export type ProjectMesh = z.infer<typeof projectMeshSchema>;
export type SaveProjectRequest = z.infer<typeof saveProjectRequestSchema>;
export type SaveProjectResponse = z.infer<typeof saveProjectResponseSchema>;
export type LoadProjectResponse = z.infer<typeof loadProjectResponseSchema>;

export type ChatRole = z.infer<typeof chatRoleSchema>;
export type InlineReferenceImage = z.infer<typeof inlineReferenceImageSchema>;
export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type DesignChatRequest = z.infer<typeof designChatRequestSchema>;
export type DesignChatStreamEvent = z.infer<typeof designChatStreamEventSchema>;
export type PresignedAsset = z.infer<typeof presignedAssetSchema>;
export type DesignGenerateRequest = z.infer<typeof designGenerateRequestSchema>;
export type DesignGenerateResponse = z.infer<typeof designGenerateResponseSchema>;
export type DesignJobPath = z.infer<typeof designJobPathSchema>;
export type DesignJobResponse = z.infer<typeof designJobResponseSchema>;
export type JobStatus = z.infer<typeof jobStatusSchema>;
