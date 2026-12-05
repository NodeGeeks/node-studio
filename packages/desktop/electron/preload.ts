import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  ipcChannels,
  type ExportMeshRequest,
  type NodeStudioAPI,
  type TokenExchangeRequest,
} from '../src/node-studio-api';

function meshBytes(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const api: NodeStudioAPI = {
  saveProject: (contents) => ipcRenderer.invoke(ipcChannels.saveProject, contents),
  loadProject: () => ipcRenderer.invoke(ipcChannels.loadProject),
  exportMesh: (request: ExportMeshRequest) =>
    ipcRenderer.invoke(ipcChannels.exportMesh, {
      format: request.format,
      bytes: meshBytes(request.bytes),
      suggestedName: request.suggestedName,
    }),
  secureStore: {
    available: () => ipcRenderer.invoke(ipcChannels.secureAvailable),
    encrypt: (plainText) => ipcRenderer.invoke(ipcChannels.secureEncrypt, plainText),
    decrypt: (cipherText) => ipcRenderer.invoke(ipcChannels.secureDecrypt, cipherText),
  },
  getDesktopConfig: () => ipcRenderer.invoke(ipcChannels.getConfig),
  openExternal: (url) => ipcRenderer.invoke(ipcChannels.openExternal, url),
  exchangeToken: (request: TokenExchangeRequest) => ipcRenderer.invoke(ipcChannels.exchangeToken, request),
  readSession: () => ipcRenderer.invoke(ipcChannels.readSession),
  writeSession: (plainText) => ipcRenderer.invoke(ipcChannels.writeSession, plainText),
  clearSession: () => ipcRenderer.invoke(ipcChannels.clearSession),
  onAuthCallback: (handler) => {
    const listener = (_event: IpcRendererEvent, url: unknown) => {
      if (typeof url === 'string') handler(url);
    };
    ipcRenderer.on(ipcChannels.authCallback, listener);
    return () => {
      ipcRenderer.removeListener(ipcChannels.authCallback, listener);
    };
  },
};

contextBridge.exposeInMainWorld('nodeStudioAPI', api);
