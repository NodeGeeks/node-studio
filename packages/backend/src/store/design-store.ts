import { z } from 'zod';
import {
  chatMessageSchema,
  jobStatusSchema,
  nodeGraphSchema,
  printerProfileSchema,
  resourceIdSchema,
  type ChatMessage,
  type JobStatus,
  type NodeGraph,
  type PrinterProfile,
} from '@nodestudio/shared';

/**
 * DynamoDB item for one design conversation.
 * Table keys are `PK: USER#<id>` and `SK: SESSION#<id>`, matching the CDK table.
 */
export const sessionRecordSchema = z
  .object({
    PK: z.string().min(1),
    SK: z.string().min(1),
    entityType: z.literal('SESSION'),
    sessionId: resourceIdSchema,
    userId: z.string().min(1).max(128),
    printerProfile: printerProfileSchema,
    messages: z.array(chatMessageSchema).max(100),
    updatedAt: z.string().min(1),
  })
  .strict();

/**
 * DynamoDB item for one generation job.
 * Sort key is `JOB#<id>` on the same table as sessions.
 */
export const jobRecordSchema = z
  .object({
    PK: z.string().min(1),
    SK: z.string().min(1),
    entityType: z.literal('JOB'),
    jobId: resourceIdSchema,
    userId: z.string().min(1).max(128),
    status: jobStatusSchema,
    nodeGraph: nodeGraphSchema.optional(),
    error: z.string().trim().min(1).max(4_000).optional(),
    updatedAt: z.string().min(1),
  })
  .strict();

export type SessionRecord = z.infer<typeof sessionRecordSchema>;
export type JobRecord = z.infer<typeof jobRecordSchema>;

export interface DesignStore {
  getSession(userId: string, sessionId: string): Promise<SessionRecord | null>;
  putSession(record: SessionRecord): Promise<void>;
  getJob(userId: string, jobId: string): Promise<JobRecord | null>;
  putJob(record: JobRecord): Promise<void>;
}

export function sessionKeys(userId: string, sessionId: string): { PK: string; SK: string } {
  return { PK: `USER#${userId}`, SK: `SESSION#${sessionId}` };
}

export function jobKeys(userId: string, jobId: string): { PK: string; SK: string } {
  return { PK: `USER#${userId}`, SK: `JOB#${jobId}` };
}

export function createMemoryStore(): DesignStore {
  const items = new Map<string, SessionRecord | JobRecord>();
  const keyOf = (pk: string, sk: string): string => `${pk}\u0000${sk}`;

  return {
    async getSession(userId, sessionId) {
      const { PK, SK } = sessionKeys(userId, sessionId);
      const item = items.get(keyOf(PK, SK));
      if (!item || item.entityType !== 'SESSION') return null;
      return item;
    },
    async putSession(record) {
      items.set(keyOf(record.PK, record.SK), record);
    },
    async getJob(userId, jobId) {
      const { PK, SK } = jobKeys(userId, jobId);
      const item = items.get(keyOf(PK, SK));
      if (!item || item.entityType !== 'JOB') return null;
      return item;
    },
    async putJob(record) {
      items.set(keyOf(record.PK, record.SK), record);
    },
  };
}

export function sessionRecord(input: {
  userId: string;
  sessionId: string;
  printerProfile: PrinterProfile;
  messages: ChatMessage[];
  updatedAt: string;
}): SessionRecord {
  const keys = sessionKeys(input.userId, input.sessionId);
  return sessionRecordSchema.parse({
    ...keys,
    entityType: 'SESSION',
    sessionId: input.sessionId,
    userId: input.userId,
    printerProfile: input.printerProfile,
    messages: input.messages,
    updatedAt: input.updatedAt,
  });
}

export function jobRecord(input: {
  userId: string;
  jobId: string;
  status: JobStatus;
  nodeGraph?: NodeGraph;
  error?: string;
  updatedAt: string;
}): JobRecord {
  const keys = jobKeys(input.userId, input.jobId);
  return jobRecordSchema.parse({
    ...keys,
    entityType: 'JOB',
    jobId: input.jobId,
    userId: input.userId,
    status: input.status,
    updatedAt: input.updatedAt,
    ...(input.nodeGraph ? { nodeGraph: input.nodeGraph } : {}),
    ...(input.error ? { error: input.error } : {}),
  });
}
