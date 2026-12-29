import type { PrinterProfile } from '@nodestudio/shared';
import type { DiscoveredPrinter, PrinterMonitorState, PrinterProtocol, PrinterTarget } from './printer/types';
import type { PrintControl, PrintJobResult } from './printer/types';
import type { ThemeChoice } from './theme';
import type { UpdateSettings, UpdateStatus } from './updates';

/** IPC channels shared by the Electron main process and the preload bridge. */
export const ipcChannels = {
  saveProject: 'project:save',
  loadProject: 'project:load',
  exportMesh: 'mesh:export',
  exportGcode: 'gcode:export',
  exportSlice: 'slice:export',
  sliceMesh: 'slice:run',
  readMachine: 'machine:read',
  writeMachine: 'machine:write',
  queryPrinter: 'printer:query',
  printOnPrinter: 'printer:print',
  controlPrint: 'printer:control',
  discoverPrinters: 'printer:discover',
  readPrinterCamera: 'printer:camera',
  closePrinter: 'printer:close',
  openStl: 'mesh:open',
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
  updateSettings: 'updates:settings',
  updateLook: 'updates:look',
  updateCheck: 'updates:check',
  updateDownload: 'updates:download',
  updateInstall: 'updates:install',
  updateOpenRelease: 'updates:open-release',
  updateStatus: 'updates:status',
  themeSet: 'theme:set',
  themeNative: 'theme:native',
  themeSystemDark: 'theme:system-dark',
  quitApp: 'app:quit',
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

export interface OpenStlResult {
  canceled: boolean;
  fileName?: string;
  bytes?: Uint8Array;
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

export interface ExportGcodeRequest {
  contents: string;
  suggestedName: string;
}

export interface ExportSliceRequest {
  bytes: Uint8Array;
  suggestedName: string;
  extension: 'sl1' | 'sl1s';
}

export interface SliceMeshRequest {
  bytes: Uint8Array;
  profile: PrinterProfile;
  supports?: {
    enabled: boolean;
    style: 'grid' | 'snug' | 'tree';
    spacingMm: number;
    overhangDeg: number;
    thicknessMm: number;
  };
}

export interface SliceMeshResult {
  slicer: 'orca' | 'prusa' | null;
  gcode: string | null;
  hint: string | null;
  error: string | null;
}

export interface PrintOnPrinterRequest extends PrinterTarget {
  filename: string;
  gcode: string;
  bytes?: Uint8Array;
}

export interface ControlPrintRequest extends PrinterTarget {
  action: PrintControl;
}

export type { DiscoveredPrinter, PrinterMonitorState, PrinterProtocol, PrinterTarget, PrintJobResult };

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
  openStl: () => Promise<OpenStlResult>;
  exportMesh: (request: ExportMeshRequest) => Promise<ExportMeshResult>;
  exportGcode: (request: ExportGcodeRequest) => Promise<ExportMeshResult>;
  exportSlice: (request: ExportSliceRequest) => Promise<ExportMeshResult>;
  sliceMesh: (request: SliceMeshRequest) => Promise<SliceMeshResult>;
  readMachine: () => Promise<unknown>;
  writeMachine: (contents: string) => Promise<void>;
  queryPrinter: (target: PrinterTarget) => Promise<PrinterMonitorState>;
  printOnPrinter: (request: PrintOnPrinterRequest) => Promise<PrintJobResult>;
  controlPrint: (request: ControlPrintRequest) => Promise<PrintJobResult>;
  discoverPrinters: (protocol: PrinterProtocol) => Promise<DiscoveredPrinter[]>;
  readPrinterCamera: (target: PrinterTarget) => Promise<{ mime: string; dataUrl: string } | null>;
  closePrinter: () => Promise<void>;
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
  getUpdateSettings: () => Promise<UpdateSettings>;
  setLookForUpdatesOnOpen: (lookOnOpen: boolean) => Promise<UpdateSettings>;
  checkForUpdates: () => Promise<UpdateStatus>;
  downloadUpdate: () => Promise<UpdateStatus>;
  installUpdate: () => Promise<UpdateStatus>;
  openReleasePage: () => Promise<void>;
  onUpdateStatus: (handler: (status: UpdateStatus) => void) => () => void;
  setThemeChoice: (choice: ThemeChoice) => Promise<void>;
  getSystemDark: () => Promise<boolean>;
  onNativeTheme: (handler: (systemDark: boolean) => void) => () => void;
  quitApp: () => Promise<void>;
}

export type { ThemeChoice, UpdateSettings, UpdateStatus };
