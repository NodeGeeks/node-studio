import { contextBridge, ipcRenderer } from 'electron';
import { ipcChannels, type ExportMeshRequest, type NodeStudioAPI } from '../src/node-studio-api';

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
};

contextBridge.exposeInMainWorld('nodeStudioAPI', api);
