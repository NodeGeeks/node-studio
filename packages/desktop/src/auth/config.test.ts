import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { apiUrl, configFromEnv, mergePublicConfig, regionFromUserPoolId, resolveDesktopConfig } from './config.js';

const outputs = {
  UserPoolId: 'us-east-1_AbCdEfGhI',
  UserPoolClientId: 'publicclientid',
  ApiEndpointUrl: 'https://api.example.com',
  CognitoDomain: 'nodestudio-example',
};

describe('stack output config', () => {
  it('uses a local bypass when no outputs are configured', () => {
    const config = resolveDesktopConfig(null);
    assert.equal(config.api, 'mock');
    assert.equal(config.signIn, 'unavailable');
    assert.equal(config.outputs, null);
    assert.match(config.notice ?? '', /Local bypass/);
  });

  it('treats blank strings as unset', () => {
    const config = resolveDesktopConfig({
      UserPoolId: '  ',
      UserPoolClientId: '',
      ApiEndpointUrl: '',
    });
    assert.equal(config.api, 'mock');
  });

  it('enables PKCE when the public outputs and hosted UI prefix are present', () => {
    const config = resolveDesktopConfig(outputs);
    assert.equal(config.api, 'live');
    assert.equal(config.signIn, 'pkce');
    assert.equal(config.outputs?.UserPoolClientId, 'publicclientid');
    assert.equal(config.notice, null);
  });

  it('keeps the API live but blocks sign-in when the hosted UI prefix is missing', () => {
    const config = resolveDesktopConfig({
      UserPoolId: outputs.UserPoolId,
      UserPoolClientId: outputs.UserPoolClientId,
      ApiEndpointUrl: outputs.ApiEndpointUrl,
    });
    assert.equal(config.api, 'live');
    assert.equal(config.signIn, 'unavailable');
    assert.match(config.notice ?? '', /CognitoDomain/);
  });

  it('drops a client secret instead of keeping it', () => {
    const merged = mergePublicConfig({ ...outputs, ClientSecret: 'super-secret-value' });
    assert.equal('ClientSecret' in merged, false);
    assert.equal(JSON.stringify(merged).includes('super-secret-value'), false);
    const config = resolveDesktopConfig(merged);
    assert.equal(JSON.stringify(config).includes('super-secret-value'), false);
    assert.equal(config.signIn, 'pkce');
  });

  it('lets environment outputs override a file and ignores credentialed URLs', () => {
    const merged = mergePublicConfig(
      { UserPoolId: 'us-west-2_FilePool1', UserPoolClientId: 'fileclient', ApiEndpointUrl: 'https://file.example.com' },
      configFromEnv({ NODESTUDIO_API_ENDPOINT_URL: 'https://env.example.com/prod/' }),
    );
    const config = resolveDesktopConfig(merged);
    assert.equal(config.outputs?.ApiEndpointUrl, 'https://env.example.com/prod/');
    assert.equal(config.outputs?.UserPoolId, 'us-west-2_FilePool1');
    assert.equal(resolveDesktopConfig({ ...outputs, ApiEndpointUrl: 'http://api.example.com' }).api, 'mock');
    assert.equal(
      resolveDesktopConfig({ ...outputs, ApiEndpointUrl: 'https://user:pass@api.example.com' }).api,
      'mock',
    );
  });

  it('reads the region from the user pool id and joins the API path', () => {
    assert.equal(regionFromUserPoolId('us-west-2_Ab12'), 'us-west-2');
    assert.equal(regionFromUserPoolId('not-a-pool'), null);
    assert.equal(apiUrl('https://api.example.com/', '/v1/design/chat'), 'https://api.example.com/v1/design/chat');
    assert.equal(apiUrl('https://api.example.com/prod', '/v1/design/generate'), 'https://api.example.com/prod/v1/design/generate');
  });
});
