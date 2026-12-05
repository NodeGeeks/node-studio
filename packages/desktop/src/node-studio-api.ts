/** IPC channels shared by the Electron main process and the preload bridge. */
export const ipcChannels = {
  saveProject: 'project:save',
  loadProject: 'project:load',
  exportMesh: 'mesh:export',
  secureAvailable: 'secure:available',
  secureEncrypt: 'secure:encrypt',
  secureDecrypt: 'secure:decrypt',
  getConfig: 'config:get',
  openExternal: 'auth:open',
  exchangeToken: 'auth:exchange',
  authCallback: 'auth:callback',
  readSession: 'session:read',
  writeSession: 'session:write',
  clearSession: 'session:clear',
} as const;

export interface SaveProjectResult {
  canceled: boolean;
  filePath?: string;
}

export interface LoadProjectResult {
  canceled: boolean;
  filePath?: string;
  contents?: string;
}

export interface ExportMeshRequest {
  format: 'stl' | '3mf';
  bytes: Uint8Array;
  suggestedName: string;
}

export interface ExportMeshResult {
  canceled: boolean;
  filePath?: string;
}

/**
 * Public stack outputs the desktop app understands.
 * `CognitoDomain` is the hosted UI prefix and is optional because CloudFormation
 * does not export it. There is no client secret.
 */
export interface StackOutputsConfig {
  UserPoolId: string;
  UserPoolClientId: string;
  ApiEndpointUrl: string;
  CognitoDomain?: string;
}

export interface DesktopConfig {
  outputs: StackOutputsConfig | null;
  /** `mock` runs Meshy on this computer. `live` calls the configured API. */
  api: 'live' | 'mock';
  /** PKCE can start only when the hosted UI prefix is present. */
  signIn: 'pkce' | 'unavailable';
  notice: string | null;
}

export interface TokenExchangeRequest {
  tokenUrl: string;
  body: string;
}

/**
 * Privileged desktop operations. The preload script is the only place that
 * touches ipcRenderer; the renderer receives this object as `window.nodeStudioAPI`.
 */
export interface NodeStudioAPI {
  saveProject: (contents: string) => Promise<SaveProjectResult>;
  loadProject: () => Promise<LoadProjectResult>;
  exportMesh: (request: ExportMeshRequest) => Promise<ExportMeshResult>;
  secureStore: {
    available: () => Promise<boolean>;
    encrypt: (plainText: string) => Promise<string | null>;
    decrypt: (cipherText: string) => Promise<string | null>;
  };
  getDesktopConfig: () => Promise<DesktopConfig>;
  openExternal: (url: string) => Promise<void>;
  exchangeToken: (request: TokenExchangeRequest) => Promise<unknown>;
  readSession: () => Promise<string | null>;
  writeSession: (plainText: string) => Promise<boolean>;
  clearSession: () => Promise<void>;
  onAuthCallback: (handler: (url: string) => void) => () => void;
}
