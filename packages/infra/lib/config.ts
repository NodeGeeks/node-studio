import * as cdk from 'aws-cdk-lib';
import type { Construct } from 'constructs';

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/;
const DOMAIN_PREFIX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export interface StackConfig {
  /** Foundation model id for POST /v1/design/chat. */
  chatModelId: string;
  /** Foundation model id for POST /v1/design/generate. */
  generateModelId: string;
  /** Integer string passed to the model invocation. */
  maxTokens: string;
  callbackUrls: string[];
  logoutUrls: string[];
  /** Concrete prefix, or a CloudFormation token that includes the account id. */
  cognitoDomainPrefix: string;
}

/**
 * Resolve non-secret settings from CDK context, otherwise use the documented defaults.
 * The stack writes the resolved model ids and max tokens to SSM and injects those
 * parameters into Lambda environment variables.
 */
export function resolveStackConfig(scope: Construct): StackConfig {
  const chatModelId = readString(scope, 'chatModelId', 'anthropic.claude-sonnet-4-6');
  const generateModelId = readString(scope, 'generateModelId', 'amazon.nova-2-lite-v1:0');
  const maxTokens = readString(scope, 'maxTokens', '4096');

  if (!MODEL_ID.test(chatModelId)) {
    throw new Error(`CDK context chatModelId is not a Bedrock model id: ${chatModelId}`);
  }
  if (!MODEL_ID.test(generateModelId)) {
    throw new Error(`CDK context generateModelId is not a Bedrock model id: ${generateModelId}`);
  }

  const tokens = Number(maxTokens);
  if (!Number.isInteger(tokens) || tokens < 1 || tokens > 200_000) {
    throw new Error('CDK context maxTokens must be an integer from 1 to 200000');
  }

  const domainContext = scope.node.tryGetContext('cognitoDomainPrefix');
  let cognitoDomainPrefix: string;
  if (domainContext === undefined || domainContext === null || domainContext === '') {
    cognitoDomainPrefix = cdk.Fn.join('', ['nodestudio-', cdk.Aws.ACCOUNT_ID]);
  } else if (typeof domainContext === 'string' && DOMAIN_PREFIX.test(domainContext)) {
    cognitoDomainPrefix = domainContext;
  } else {
    throw new Error('CDK context cognitoDomainPrefix must be a lowercase Cognito domain prefix');
  }

  return {
    chatModelId,
    generateModelId,
    maxTokens: String(tokens),
    callbackUrls: readCsv(scope, 'callbackUrls', [
      'nodestudio://auth/callback',
      'http://localhost:5173/auth/callback',
    ]),
    logoutUrls: readCsv(scope, 'logoutUrls', [
      'nodestudio://auth/logout',
      'http://localhost:5173/auth/logout',
    ]),
    cognitoDomainPrefix,
  };
}

/** Foundation-model ARN for a configured model id. The id is not an account secret. */
export function foundationModelArn(modelId: string): string {
  return `arn:${cdk.Aws.PARTITION}:bedrock:${cdk.Aws.REGION}::foundation-model/${modelId}`;
}

function readString(scope: Construct, key: string, fallback: string): string {
  const value = scope.node.tryGetContext(key);
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  if (typeof value !== 'string') {
    throw new Error(`CDK context ${key} must be a string`);
  }
  return value;
}

function readCsv(scope: Construct, key: string, fallback: string[]): string[] {
  const value = scope.node.tryGetContext(key);
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const items = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : null;
  if (items === null || items.some((item) => typeof item !== 'string')) {
    throw new Error(`CDK context ${key} must be a comma-separated string or a string array`);
  }
  const urls = items.map((item) => item.trim()).filter((item) => item.length > 0);
  if (urls.length === 0) {
    throw new Error(`CDK context ${key} must contain at least one URL`);
  }
  return urls;
}
