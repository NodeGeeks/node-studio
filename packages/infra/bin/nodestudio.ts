#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { NodeStudioStack } from '../lib/nodestudio-stack';

const app = new cdk.App();

new NodeStudioStack(app, 'NodeStudio', {
  description:
    'NodeStudio serverless backend (Cognito, HTTP API, Lambda, S3, DynamoDB). No hardcoded secrets.',
});

cdk.Tags.of(app).add('Project', 'NodeStudio');
