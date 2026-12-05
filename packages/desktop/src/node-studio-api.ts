/** IPC channels shared by the Electron main process and the preload bridge. */
export const ipcChannels = {
  saveProject: 'project:save',
  loadProject: 'project:load',
  exportMesh: 'mesh:export',
  secureAvailable: 'secure:available',
  secureEncrypt: 'secure:encrypt',
  secureDecrypt: 'secure:decrypt',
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
}
