import path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigwv2Authorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as apigwv2Integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { foundationModelArn, resolveStackConfig } from './config';

const HANDLERS = path.join(__dirname, '../../backend/src/handlers');
const LOCK_FILE = path.join(__dirname, '../../../package-lock.json');

const PREFIX = {
  snapshots: 'snapshots/',
  references: 'references/',
  artifacts: 'artifacts/',
  temp: 'tmp/',
} as const;

/**
 * NodeStudio backend.
 *
 * DynamoDB items use PK `USER#<cognito sub>` and SK `SESSION#<id>` or `JOB#<id>`.
 * S3 holds `snapshots/`, `references/`, `artifacts/` (stl and 3mf), and `tmp/`
 * (lifecycle expiration). Lambda handlers call Bedrock through an injectable client.
 */
export class NodeStudioStack extends cdk.Stack {
  public constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const config = resolveStackConfig(this);

    const userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: 'nodestudio-users',
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      standardAttributes: {
        email: { required: true, mutable: true },
      },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: {
        sms: false,
        otp: true,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Public client: GenerateSecret is false, so the authorization-code grant uses PKCE.
    const userPoolClient = userPool.addClient('DesktopClient', {
      userPoolClientName: 'nodestudio-desktop',
      generateSecret: false,
      authFlows: {
        userSrp: true,
      },
      oAuth: {
        flows: {
          authorizationCodeGrant: true,
          implicitCodeGrant: false,
          clientCredentials: false,
        },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: config.callbackUrls,
        logoutUrls: config.logoutUrls,
      },
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(30),
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
    });

    userPool.addDomain('HostedDomain', {
      cognitoDomain: { domainPrefix: config.cognitoDomainPrefix },
    });

    const assetsBucket = new s3.Bucket(this, 'AssetsBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT, s3.HttpMethods.HEAD],
          allowedOrigins: ['*'],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag'],
          maxAge: 3600,
        },
      ],
      lifecycleRules: [
        {
          id: 'ExpireTemporaryAssets',
          enabled: true,
          prefix: PREFIX.temp,
          expiration: cdk.Duration.days(7),
          noncurrentVersionExpiration: cdk.Duration.days(7),
        },
        {
          id: 'AbortIncompleteMultipartUploads',
          enabled: true,
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(7),
        },
      ],
    });

    const table = new dynamodb.Table(this, 'DesignState', {
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      pointInTimeRecoverySpecification: {
        pointInTimeRecoveryEnabled: true,
      },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const chatModelParam = new ssm.StringParameter(this, 'ChatModelId', {
      parameterName: '/nodestudio/bedrock/chat-model-id',
      description: 'Bedrock foundation model id for POST /v1/design/chat.',
      stringValue: config.chatModelId,
      allowedPattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$',
    });
    const generateModelParam = new ssm.StringParameter(this, 'GenerateModelId', {
      parameterName: '/nodestudio/bedrock/generate-model-id',
      description: 'Bedrock foundation model id for POST /v1/design/generate.',
      stringValue: config.generateModelId,
      allowedPattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$',
    });
    const maxTokensParam = new ssm.StringParameter(this, 'MaxTokens', {
      parameterName: '/nodestudio/bedrock/max-tokens',
      description: 'Max output tokens for Bedrock design calls.',
      stringValue: config.maxTokens,
      allowedPattern: '^[1-9][0-9]{0,5}$',
    });

    const environment: Record<string, string> = {
      CHAT_MODEL_ID: chatModelParam.stringValue,
      GENERATE_MODEL_ID: generateModelParam.stringValue,
      MAX_TOKENS: maxTokensParam.stringValue,
      ASSETS_BUCKET_NAME: assetsBucket.bucketName,
      TABLE_NAME: table.tableName,
      SNAPSHOT_PREFIX: PREFIX.snapshots,
      REFERENCE_PREFIX: PREFIX.references,
      ARTIFACT_PREFIX: PREFIX.artifacts,
      TEMP_PREFIX: PREFIX.temp,
    };

    const chatFn = this.addHandler('ChatHandler', {
      entry: path.join(HANDLERS, 'chat.ts'),
      description: 'POST /v1/design/chat. Streams a Bedrock Converse reply as SSE.',
      timeout: cdk.Duration.seconds(29),
      memorySize: 512,
      environment,
    });
    const generateFn = this.addHandler('GenerateHandler', {
      entry: path.join(HANDLERS, 'generate.ts'),
      description: 'POST /v1/design/generate. Returns a printer-bounded NodeGraph.',
      timeout: cdk.Duration.seconds(29),
      memorySize: 512,
      environment,
    });
    const jobFn = this.addHandler('GetJobHandler', {
      entry: path.join(HANDLERS, 'get-job.ts'),
      description: 'GET /v1/design/jobs/{jobId}. Reads job state from DynamoDB.',
      timeout: cdk.Duration.seconds(10),
      memorySize: 256,
      environment,
    });
    const projectFn = this.addHandler('ProjectSyncHandler', {
      entry: path.join(HANDLERS, 'projects.ts'),
      description: 'GET and POST /v1/projects/current. Saves a project and mesh under the caller prefix.',
      timeout: cdk.Duration.seconds(15),
      memorySize: 256,
      environment,
    });

    const modelResources = [
      foundationModelArn(config.chatModelId),
      foundationModelArn(config.generateModelId),
    ];
    for (const fn of [chatFn, generateFn]) {
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          sid: 'BedrockInvokeConfiguredModels',
          actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
          resources: modelResources,
        }),
      );
    }

    table.grantReadWriteData(chatFn);
    table.grantReadWriteData(generateFn);
    table.grantReadData(jobFn);

    assetsBucket.grantRead(chatFn, `${PREFIX.references}*`);
    assetsBucket.grantRead(generateFn, `${PREFIX.references}*`);
    assetsBucket.grantPut(generateFn, `${PREFIX.snapshots}*`);
    assetsBucket.grantPut(generateFn, `${PREFIX.artifacts}*`);
    assetsBucket.grantPut(generateFn, `${PREFIX.temp}*`);
    assetsBucket.grantRead(generateFn, `${PREFIX.snapshots}*`);
    assetsBucket.grantRead(generateFn, `${PREFIX.artifacts}*`);
    assetsBucket.grantRead(jobFn, `${PREFIX.artifacts}*`);
    assetsBucket.grantRead(jobFn, `${PREFIX.snapshots}*`);
    assetsBucket.grantReadWrite(projectFn, `${PREFIX.snapshots}*`);
    assetsBucket.grantReadWrite(projectFn, `${PREFIX.artifacts}*`);

    const authorizer = new apigwv2Authorizers.HttpUserPoolAuthorizer('CognitoAuthorizer', userPool, {
      userPoolClients: [userPoolClient],
    });

    const httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: 'nodestudio',
      description: 'Authenticated NodeStudio design API.',
      defaultAuthorizer: authorizer,
      corsPreflight: {
        allowHeaders: ['authorization', 'content-type'],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowOrigins: ['*'],
        maxAge: cdk.Duration.hours(1),
      },
    });

    httpApi.addRoutes({
      path: '/v1/design/chat',
      methods: [apigwv2.HttpMethod.POST],
      integration: new apigwv2Integrations.HttpLambdaIntegration('ChatIntegration', chatFn, {
        payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
      }),
    });
    httpApi.addRoutes({
      path: '/v1/design/generate',
      methods: [apigwv2.HttpMethod.POST],
      integration: new apigwv2Integrations.HttpLambdaIntegration('GenerateIntegration', generateFn, {
        payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
      }),
    });
    httpApi.addRoutes({
      path: '/v1/design/jobs/{jobId}',
      methods: [apigwv2.HttpMethod.GET],
      integration: new apigwv2Integrations.HttpLambdaIntegration('GetJobIntegration', jobFn, {
        payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
      }),
    });
    httpApi.addRoutes({
      path: '/v1/projects/current',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST],
      integration: new apigwv2Integrations.HttpLambdaIntegration('ProjectSyncIntegration', projectFn, {
        payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
      }),
    });

    new cdk.CfnOutput(this, 'ApiEndpointUrl', {
      value: httpApi.apiEndpoint,
      description: 'HTTP API endpoint for the NodeStudio desktop client.',
      exportName: 'NodeStudioApiEndpointUrl',
    });
    new cdk.CfnOutput(this, 'UserPoolId', {
      value: userPool.userPoolId,
      description: 'Cognito user pool id.',
      exportName: 'NodeStudioUserPoolId',
    });
    new cdk.CfnOutput(this, 'UserPoolClientId', {
      value: userPoolClient.userPoolClientId,
      description: 'Public Cognito app client id (PKCE, no client secret).',
      exportName: 'NodeStudioUserPoolClientId',
    });
    new cdk.CfnOutput(this, 'AssetsBucketName', {
      value: assetsBucket.bucketName,
      description: 'S3 bucket for snapshots, reference images, and mesh artifacts.',
      exportName: 'NodeStudioAssetsBucketName',
    });
  }

  private addHandler(
    id: string,
    props: {
      entry: string;
      description: string;
      timeout: cdk.Duration;
      memorySize: number;
      environment: Record<string, string>;
    },
  ): nodejs.NodejsFunction {
    const role = new iam.Role(this, `${id}Role`, {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      description: `${props.description} execution role`,
    });
    const logGroup = new logs.LogGroup(this, `${id}Logs`, {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    logGroup.grantWrite(role);

    return new nodejs.NodejsFunction(this, id, {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      entry: props.entry,
      handler: 'handler',
      role,
      logGroup,
      timeout: props.timeout,
      memorySize: props.memorySize,
      description: props.description,
      environment: props.environment,
      depsLockFilePath: LOCK_FILE,
      bundling: {
        target: 'node22',
        format: nodejs.OutputFormat.CJS,
        sourceMap: true,
        minify: false,
        forceDockerBundling: false,
        // Bundle the Bedrock, DynamoDB, and S3 clients with the handler.
        // The default external list omits every @aws-sdk import, and the
        // Node.js 22 runtime copy is not pinned to this package version.
        externalModules: [],
      },
    });
  }
}
