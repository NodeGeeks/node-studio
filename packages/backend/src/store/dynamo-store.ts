import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import {
  jobKeys,
  jobRecordSchema,
  sessionKeys,
  sessionRecordSchema,
  type DesignStore,
  type JobRecord,
  type SessionRecord,
} from './design-store.js';

/** DynamoDB-backed session and job store. The document client is injectable. */
export function createDynamoStore(
  tableName: string,
  client: DynamoDBDocumentClient = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  }),
): DesignStore {
  return {
    async getSession(userId, sessionId): Promise<SessionRecord | null> {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: sessionKeys(userId, sessionId),
        }),
      );
      const parsed = sessionRecordSchema.safeParse(result.Item);
      return parsed.success ? parsed.data : null;
    },
    async putSession(record): Promise<void> {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: record,
        }),
      );
    },
    async getJob(userId, jobId): Promise<JobRecord | null> {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: jobKeys(userId, jobId),
        }),
      );
      const parsed = jobRecordSchema.safeParse(result.Item);
      return parsed.success ? parsed.data : null;
    },
    async putJob(record): Promise<void> {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: record,
        }),
      );
    },
  };
}
