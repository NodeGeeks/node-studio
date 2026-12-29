import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  ipcChannels,
  type ControlPrintRequest,
  type ExportGcodeRequest,
  type ExportMeshRequest,
  type ExportSliceRequest,
  type NodeStudioAPI,
  type PrintOnPrinterRequest,
  type SliceMeshRequest,
  type TokenExchangeRequest,
} from '../src/node-studio-api';
import type { PrinterProtocol, PrinterTarget } from '../src/printer/types';

function meshBytes(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const api: NodeStudioAPI = {
  saveProject: (contents) => ipcRenderer.invoke(ipcChannels.saveProject, contents),
  loadProject: () => ipcRenderer.invoke(ipcChannels.loadProject),
  openStl: async () => {
    const result = (await ipcRenderer.invoke(ipcChannels.openStl)) as {
      canceled?: boolean;
      fileName?: string;
      bytes?: ArrayBuffer | Uint8Array;
    };
    if (!result || result.canceled || !result.bytes) return { canceled: true };
    const bytes = result.bytes instanceof Uint8Array ? result.bytes : new Uint8Array(result.bytes);
    return { canceled: false, fileName: result.fileName, bytes };
  },
  exportMesh: (request: ExportMeshRequest) =>
    ipcRenderer.invoke(ipcChannels.exportMesh, {
      format: request.format,
      bytes: meshBytes(request.bytes),
      suggestedName: request.suggestedName,
    }),
  exportGcode: (request: ExportGcodeRequest) => ipcRenderer.invoke(ipcChannels.exportGcode, request),
  exportSlice: (request: ExportSliceRequest) =>
    ipcRenderer.invoke(ipcChannels.exportSlice, {
      bytes: meshBytes(request.bytes),
      suggestedName: request.suggestedName,
      extension: request.extension,
    }),
  sliceMesh: (request: SliceMeshRequest) =>
    ipcRenderer.invoke(ipcChannels.sliceMesh, {
      bytes: meshBytes(request.bytes),
      profile: request.profile,
      supports: request.supports,
    }),
  readMachine: () => ipcRenderer.invoke(ipcChannels.readMachine),
  writeMachine: (contents) => ipcRenderer.invoke(ipcChannels.writeMachine, contents),
  queryPrinter: (target: PrinterTarget) => ipcRenderer.invoke(ipcChannels.queryPrinter, target),
  printOnPrinter: (request: PrintOnPrinterRequest) =>
    ipcRenderer.invoke(ipcChannels.printOnPrinter, {
      ...request,
      bytes: request.bytes ? meshBytes(request.bytes) : undefined,
    }),
  controlPrint: (request: ControlPrintRequest) => ipcRenderer.invoke(ipcChannels.controlPrint, request),
  discoverPrinters: (protocol: PrinterProtocol) => ipcRenderer.invoke(ipcChannels.discoverPrinters, protocol),
  readPrinterCamera: (target: PrinterTarget) => ipcRenderer.invoke(ipcChannels.readPrinterCamera, target),
  closePrinter: () => ipcRenderer.invoke(ipcChannels.closePrinter),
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
  getUpdateSettings: () => ipcRenderer.invoke(ipcChannels.updateSettings),
  setLookForUpdatesOnOpen: (lookOnOpen) => ipcRenderer.invoke(ipcChannels.updateLook, lookOnOpen),
  checkForUpdates: () => ipcRenderer.invoke(ipcChannels.updateCheck),
  downloadUpdate: () => ipcRenderer.invoke(ipcChannels.updateDownload),
  installUpdate: () => ipcRenderer.invoke(ipcChannels.updateInstall),
  openReleasePage: () => ipcRenderer.invoke(ipcChannels.updateOpenRelease),
  onUpdateStatus: (handler) => {
    const listener = (_event: IpcRendererEvent, status: unknown) => {
      if (typeof status === 'object' && status !== null) handler(status as Parameters<typeof handler>[0]);
    };
    ipcRenderer.on(ipcChannels.updateStatus, listener);
    return () => {
      ipcRenderer.removeListener(ipcChannels.updateStatus, listener);
    };
  },
  setThemeChoice: (choice) => ipcRenderer.invoke(ipcChannels.themeSet, choice),
  getSystemDark: () => ipcRenderer.invoke(ipcChannels.themeSystemDark),
  onNativeTheme: (handler) => {
    const listener = (_event: IpcRendererEvent, systemDark: unknown) => {
      if (typeof systemDark === 'boolean') handler(systemDark);
    };
    ipcRenderer.on(ipcChannels.themeNative, listener);
    return () => {
      ipcRenderer.removeListener(ipcChannels.themeNative, listener);
    };
  },
  quitApp: () => ipcRenderer.invoke(ipcChannels.quitApp),
};

contextBridge.exposeInMainWorld('nodeStudioAPI', api);
