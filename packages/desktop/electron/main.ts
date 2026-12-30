import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  safeStorage,
  shell,
  type OpenDialogOptions,
  type SaveDialogOptions,
  type WebContents,
} from 'electron';
import { execFile } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { printerProfileSchema } from '@nodestudio/shared';
import { parseFilamentSupports } from '../src/slicer/filament-supports';
import { configFromEnv, mergePublicConfig, resolveDesktopConfig } from '../src/auth/config';
import { openSession, sealSession, type TokenCipher } from '../src/auth/token-vault';
import { assertTokenExchange, isCognitoHostedUrl } from '../src/auth/pkce';
import { parseMachineState, serializeMachineState } from '../src/machine-state';
import { ipcChannels } from '../src/node-studio-api';
import { linuxPrefersDark, parseThemeChoice, resolveTheme, windowBackground, type ThemeChoice } from '../src/theme';
import {
  closePrinterSessions,
  controlPrinterJob,
  discoverPrinters,
  parsePrinterTarget,
  queryPrinter,
  readPrinterCamera,
  startPrinterJob,
} from '../src/printer/session';
import { disconnectedMonitor, isPrinterProtocol } from '../src/printer/types';
import { sliceWithSidecar } from './slicer-host';
import {
  checkForAppUpdates,
  checkOnOpenIfEnabled,
  downloadAppUpdate,
  installAppUpdate,
  openReleasePage,
  readUpdateSettings,
  writeUpdateSettings,
} from './updates';

const moduleDir = dirname(fileURLToPath(import.meta.url));
const PROTOCOL = 'nodestudio';

// Opt in to software WebGL when the GPU process cannot start.
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
const projectByteLimit = 32 * 1024 * 1024;
const meshByteLimit = 64 * 1024 * 1024;
const sliceByteLimit = 256 * 1024 * 1024;
const secretByteLimit = 64 * 1024;
const execFileAsync = promisify(execFile);
let linuxSystemDark: boolean | null = null;
let lastBroadcastDark: boolean | null = null;

async function readGsettings(key: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('gsettings', ['get', 'org.gnome.desktop.interface', key], {
      timeout: 1500,
    });
    return stdout;
  } catch {
    return '';
  }
}

async function refreshLinuxSystemDark(): Promise<void> {
  if (process.platform !== 'linux') {
    linuxSystemDark = null;
    return;
  }
  linuxSystemDark = linuxPrefersDark(await readGsettings('color-scheme'), await readGsettings('gtk-theme'));
}

function systemPrefersDark(): boolean {
  if (linuxSystemDark !== null) return linuxSystemDark;
  return nativeTheme.shouldUseDarkColors;
}

function broadcastSystemTheme(): void {
  const dark = systemPrefersDark();
  if (lastBroadcastDark === dark) {
    paintWindows();
    return;
  }
  lastBroadcastDark = dark;
  paintWindows();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(ipcChannels.themeNative, dark);
  }
}

function preloadPath(): string {
  return join(moduleDir, '../preload/index.cjs');
}

function sessionPath(): string {
  return join(app.getPath('userData'), 'auth-session.bin');
}

function sessionCipher(): TokenCipher {
  return {
    available: safeStorage.isEncryptionAvailable(),
    encrypt: (plainText) => safeStorage.encryptString(plainText).toString('base64'),
    decrypt: (cipherText) => safeStorage.decryptString(Buffer.from(cipherText, 'base64')),
  };
}

function resolvedWindowTheme(): 'light' | 'dark' {
  return resolveTheme(parseThemeChoice(nativeTheme.themeSource), systemPrefersDark());
}

function paintWindows(): void {
  const color = windowBackground(resolvedWindowTheme());
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.setBackgroundColor(color);
  }
}

function applyNativeTheme(choice: ThemeChoice): void {
  nativeTheme.themeSource = choice;
  paintWindows();
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1560,
    height: 980,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    backgroundColor: windowBackground(resolvedWindowTheme()),
    title: 'NodeStudio',
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'] ?? process.env['VITE_DEV_SERVER_URL'];
  if (devServerUrl) {
    console.log(`NodeStudio dev server ${devServerUrl}`);
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(join(moduleDir, '../renderer/index.html'));
  }

  return win;
}

function parentWindow(sender: WebContents): BrowserWindow | undefined {
  return BrowserWindow.fromWebContents(sender) ?? undefined;
}

function saveDialog(sender: WebContents, options: SaveDialogOptions) {
  const parent = parentWindow(sender);
  return parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options);
}

function openDialog(sender: WebContents, options: OpenDialogOptions) {
  const parent = parentWindow(sender);
  return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
}

function fileStem(name: unknown, fallback: string): string {
  if (typeof name !== 'string') return fallback;
  const base = basename(name).replace(/[^A-Za-z0-9._ -]/g, '').trim();
  return base || fallback;
}

function ensureExtension(filePath: string, extension: string): string {
  return filePath.toLowerCase().endsWith(`.${extension}`) ? filePath : `${filePath}.${extension}`;
}

function ensureSliceExtension(filePath: string, extension: 'sl1' | 'sl1s'): string {
  const lower = filePath.toLowerCase();
  if (extension === 'sl1s') return lower.endsWith('.sl1s') ? filePath : `${filePath}.sl1s`;
  if (lower.endsWith('.sl1') && !lower.endsWith('.sl1s')) return filePath;
  return `${filePath}.sl1`;
}

function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

async function readOptionalJson(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

async function loadDesktopConfig() {
  const cwdConfig = await readOptionalJson(join(process.cwd(), 'nodestudio.config.json'));
  const userConfig = await readOptionalJson(join(app.getPath('userData'), 'nodestudio.config.json'));
  return resolveDesktopConfig(mergePublicConfig(cwdConfig, userConfig, configFromEnv(process.env)));
}

function extractProtocolUrl(argv: readonly string[]): string | undefined {
  return argv.find((arg) => arg.startsWith(`${PROTOCOL}://`));
}

let queuedAuthUrl = extractProtocolUrl(process.argv);

function broadcastAuthUrl(url: string): void {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win || win.webContents.isLoading()) {
    queuedAuthUrl = url;
    return;
  }
  win.webContents.send(ipcChannels.authCallback, url);
}

function registerIpc(): void {
  ipcMain.handle(ipcChannels.saveProject, async (event, contents: unknown) => {
    if (typeof contents !== 'string' || contents.length === 0 || contents.length > projectByteLimit) {
      throw new Error('Project contents must be a JSON string under 32 MB.');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(contents);
    } catch {
      throw new Error('Project contents are not JSON.');
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('format' in parsed) ||
      parsed.format !== 'nodestudio'
    ) {
      throw new Error('Project contents are not a NodeStudio file.');
    }

    const result = await saveDialog(event.sender, {
      title: 'Save NodeStudio project',
      defaultPath: 'part.nodestudio',
      filters: [{ name: 'NodeStudio project', extensions: ['nodestudio'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const filePath = ensureExtension(result.filePath, 'nodestudio');
    await writeFile(filePath, contents, 'utf8');
    return { canceled: false, filePath };
  });

  ipcMain.handle(ipcChannels.openStl, async (event) => {
    const result = await openDialog(event.sender, {
      title: 'Add an STL model',
      properties: ['openFile'],
      filters: [{ name: 'STL mesh', extensions: ['stl'] }],
    });
    const filePath = result.filePaths[0];
    if (result.canceled || !filePath) return { canceled: true };
    const data = await readFile(filePath);
    if (data.byteLength > 16 * 1024 * 1024) throw new Error('STL file is larger than 16 MB.');
    return {
      canceled: false,
      fileName: basename(filePath),
      bytes: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    };
  });

  ipcMain.handle(ipcChannels.loadProject, async (event) => {
    const result = await openDialog(event.sender, {
      title: 'Open NodeStudio project',
      properties: ['openFile'],
      filters: [{ name: 'NodeStudio project', extensions: ['nodestudio'] }],
    });
    const filePath = result.filePaths[0];
    if (result.canceled || !filePath) return { canceled: true };
    const contents = await readFile(filePath, 'utf8');
    if (contents.length > projectByteLimit) {
      throw new Error('Project file is larger than 32 MB.');
    }
    return { canceled: false, filePath, contents };
  });

  ipcMain.handle(ipcChannels.exportMesh, async (event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) {
      throw new Error('Mesh export payload is missing.');
    }
    const format = 'format' in payload ? payload.format : undefined;
    const suggestedName = 'suggestedName' in payload ? payload.suggestedName : undefined;
    const rawBytes = 'bytes' in payload ? payload.bytes : undefined;
    if (format !== 'stl' && format !== '3mf') {
      throw new Error('Mesh export format must be stl or 3mf.');
    }
    const bytes = asBytes(rawBytes);
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > meshByteLimit) {
      throw new Error('Mesh export is empty or larger than 64 MB.');
    }

    const result = await saveDialog(event.sender, {
      title: format === 'stl' ? 'Export STL' : 'Export 3MF',
      defaultPath: fileStem(suggestedName, format === 'stl' ? 'part.stl' : 'part.3mf'),
      filters:
        format === 'stl'
          ? [{ name: 'STL mesh', extensions: ['stl'] }]
          : [{ name: '3MF mesh', extensions: ['3mf'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const filePath = ensureExtension(result.filePath, format);
    await writeFile(filePath, bytes);
    return { canceled: false, filePath };
  });

  ipcMain.handle(ipcChannels.exportGcode, async (event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) throw new Error('G-code export payload is missing.');
    const contents = 'contents' in payload ? payload.contents : undefined;
    const suggestedName = 'suggestedName' in payload ? payload.suggestedName : undefined;
    if (typeof contents !== 'string' || contents.length === 0 || contents.length > projectByteLimit) {
      throw new Error('G-code must be text under 32 MB.');
    }
    const result = await saveDialog(event.sender, {
      title: 'Export G-code',
      defaultPath: fileStem(suggestedName, 'part.gcode'),
      filters: [{ name: 'G-code', extensions: ['gcode'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const filePath = ensureExtension(result.filePath, 'gcode');
    await writeFile(filePath, contents, 'utf8');
    return { canceled: false, filePath };
  });

  ipcMain.handle(ipcChannels.exportSlice, async (event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) throw new Error('Resin export payload is missing.');
    const extension = 'extension' in payload ? payload.extension : undefined;
    const suggestedName = 'suggestedName' in payload ? payload.suggestedName : undefined;
    const rawBytes = 'bytes' in payload ? payload.bytes : undefined;
    if (extension !== 'sl1' && extension !== 'sl1s') throw new Error('Resin export must be an SL1 file.');
    const bytes = asBytes(rawBytes);
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > sliceByteLimit) {
      throw new Error('Resin slice is empty or larger than 256 MB.');
    }
    const result = await saveDialog(event.sender, {
      title: 'Export Prusa SL1',
      defaultPath: fileStem(suggestedName, `part.${extension}`),
      filters: [{ name: 'Prusa SL1', extensions: ['sl1', 'sl1s'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const filePath = ensureSliceExtension(result.filePath, extension);
    await writeFile(filePath, bytes);
    return { canceled: false, filePath };
  });

  ipcMain.handle(ipcChannels.sliceMesh, async (_event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) throw new Error('Slice payload is missing.');
    const rawBytes = 'bytes' in payload ? payload.bytes : undefined;
    const rawProfile = 'profile' in payload ? payload.profile : undefined;
    const bytes = asBytes(rawBytes);
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > meshByteLimit) {
      throw new Error('Slice mesh is empty or larger than 64 MB.');
    }
    const profile = printerProfileSchema.safeParse(rawProfile);
    if (!profile.success) throw new Error(profile.error.issues[0]?.message ?? 'Printer profile is invalid.');
    const rawSupports = 'supports' in payload ? payload.supports : undefined;
    return sliceWithSidecar(bytes, profile.data, parseFilamentSupports(rawSupports, profile.data.nozzleDiameterMm));
  });

  ipcMain.handle(ipcChannels.readMachine, async () => {
    return readOptionalJson(join(app.getPath('userData'), 'machine-state.json'));
  });

  ipcMain.handle(ipcChannels.writeMachine, async (_event, contents: unknown) => {
    if (typeof contents !== 'string' || contents.length === 0 || contents.length > 1_000_000) {
      throw new Error('Machine state must be JSON under 1 MB.');
    }
    const state = parseMachineState(contents);
    await writeFile(join(app.getPath('userData'), 'machine-state.json'), serializeMachineState(state), 'utf8');
  });

  ipcMain.handle(ipcChannels.queryPrinter, async (_event, payload: unknown) => {
    const parsed = parsePrinterTarget(payload);
    if (!parsed.ok) return disconnectedMonitor(parsed.message, parsed.protocol);
    return queryPrinter(parsed.target, fetch);
  });

  ipcMain.handle(ipcChannels.printOnPrinter, async (_event, payload: unknown) => {
    const refused = { connection: 'disconnected' as const, started: false, paused: false, filename: null, detail: 'Disconnected.' };
    const parsed = parsePrinterTarget(payload);
    if (!parsed.ok) return { ...refused, detail: parsed.message };
    if (typeof payload !== 'object' || payload === null) return refused;
    const filename = 'filename' in payload && typeof payload.filename === 'string' ? payload.filename : 'part.gcode';
    const gcode = 'gcode' in payload && typeof payload.gcode === 'string' ? payload.gcode : '';
    const bytes = 'bytes' in payload ? asBytes(payload.bytes) : null;
    return startPrinterJob(parsed.target, { filename, gcode, bytes }, fetch);
  });

  ipcMain.handle(ipcChannels.controlPrint, async (_event, payload: unknown) => {
    const refused = { connection: 'disconnected' as const, started: false, paused: false, filename: null, detail: 'Disconnected.' };
    const parsed = parsePrinterTarget(payload);
    if (!parsed.ok) return { ...refused, detail: parsed.message };
    const action = typeof payload === 'object' && payload !== null && 'action' in payload && payload.action === 'resume' ? 'resume' : 'pause';
    return controlPrinterJob(parsed.target, action, fetch);
  });

  ipcMain.handle(ipcChannels.discoverPrinters, async (_event, protocol: unknown) => {
    if (!isPrinterProtocol(protocol)) return [];
    return discoverPrinters(protocol);
  });

  ipcMain.handle(ipcChannels.readPrinterCamera, async (_event, payload: unknown) => {
    const parsed = parsePrinterTarget(payload);
    if (!parsed.ok) return null;
    return readPrinterCamera(parsed.target, fetch);
  });

  ipcMain.handle(ipcChannels.closePrinter, async () => {
    await closePrinterSessions();
  });

  ipcMain.handle(ipcChannels.secureAvailable, () => safeStorage.isEncryptionAvailable());

  ipcMain.handle(ipcChannels.secureEncrypt, (_event, plainText: unknown) => {
    if (typeof plainText !== 'string' || plainText.length > secretByteLimit) {
      throw new Error('Secret must be a string under 64 KB.');
    }
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.encryptString(plainText).toString('base64');
  });

  ipcMain.handle(ipcChannels.secureDecrypt, (_event, cipherText: unknown) => {
    if (typeof cipherText !== 'string' || cipherText.length === 0 || cipherText.length > secretByteLimit * 2) {
      throw new Error('Cipher text is missing or too large.');
    }
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(Buffer.from(cipherText, 'base64'));
  });

  ipcMain.handle(ipcChannels.getConfig, () => loadDesktopConfig());

  ipcMain.handle(ipcChannels.openExternal, async (_event, url: unknown) => {
    if (typeof url !== 'string' || !isCognitoHostedUrl(url)) {
      throw new Error('Refusing to open a URL that is not the Cognito hosted UI.');
    }
    await shell.openExternal(url);
  });

  ipcMain.handle(ipcChannels.exchangeToken, async (_event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) throw new Error('Token exchange payload is missing.');
    const tokenUrl = 'tokenUrl' in payload ? payload.tokenUrl : undefined;
    const body = 'body' in payload ? payload.body : undefined;
    if (typeof tokenUrl !== 'string' || typeof body !== 'string') {
      throw new Error('Token exchange payload is invalid.');
    }
    assertTokenExchange(tokenUrl, body);
    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`Cognito token endpoint returned ${response.status}.`);
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new Error('Cognito token endpoint did not return JSON.');
    }
  });

  ipcMain.handle(ipcChannels.readSession, async () => {
    try {
      const cipherText = await readFile(sessionPath(), 'utf8');
      return openSession(cipherText, sessionCipher());
    } catch {
      return null;
    }
  });

  ipcMain.handle(ipcChannels.writeSession, async (_event, plainText: unknown) => {
    if (typeof plainText !== 'string' || plainText.length === 0 || plainText.length > secretByteLimit) {
      throw new Error('Session must be a string under 64 KB.');
    }
    // Cognito tokens stay in the sealed file. Do not log plainText or cipherText.
    const sealed = sealSession(plainText, sessionCipher());
    if (!sealed.stored || !sealed.cipherText) return false;
    await writeFile(sessionPath(), sealed.cipherText, 'utf8');
    return true;
  });

  ipcMain.handle(ipcChannels.clearSession, async () => {
    await rm(sessionPath(), { force: true });
  });

  ipcMain.handle(ipcChannels.updateSettings, () => readUpdateSettings());

  ipcMain.handle(ipcChannels.updateLook, async (_event, lookOnOpen: unknown) => {
    return writeUpdateSettings({ lookOnOpen: lookOnOpen === true });
  });

  ipcMain.handle(ipcChannels.updateCheck, () => checkForAppUpdates());

  ipcMain.handle(ipcChannels.updateDownload, (event) => downloadAppUpdate(event.sender));

  ipcMain.handle(ipcChannels.updateInstall, (event) => installAppUpdate(event.sender));

  ipcMain.handle(ipcChannels.updateOpenRelease, () => openReleasePage());

  ipcMain.handle(ipcChannels.themeSet, (_event, choice: unknown) => {
    applyNativeTheme(parseThemeChoice(choice));
  });

  ipcMain.handle(ipcChannels.quitApp, () => {
    app.quit();
  });

  ipcMain.handle(ipcChannels.themeSystemDark, async () => {
    await refreshLinuxSystemDark();
    return systemPrefersDark();
  });
}

try {
  if (process.defaultApp) {
    const entry = process.argv[1];
    if (entry) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [entry]);
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL);
  }
} catch {
  console.error('NodeStudio could not register the nodestudio:// protocol.');
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const url = extractProtocolUrl(argv);
    if (url) broadcastAuthUrl(url);
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    broadcastAuthUrl(url);
  });

  app.whenReady().then(() => {
    registerIpc();
    nativeTheme.on('updated', () => {
      void refreshLinuxSystemDark().then(() => broadcastSystemTheme());
    });
    setInterval(() => {
      void refreshLinuxSystemDark().then(() => broadcastSystemTheme());
    }, 1000);
    void loadDesktopConfig().then((config) => {
      console.log(config.api === 'mock' ? 'NodeStudio design API: local mock' : 'NodeStudio design API: configured');
    });
    void Promise.all([
      readOptionalJson(join(app.getPath('userData'), 'machine-state.json')),
      refreshLinuxSystemDark(),
    ]).then(([raw]) => {
      applyNativeTheme(parseMachineState(raw).theme);
      const win = createWindow();
      win.webContents.on('did-finish-load', () => {
        if (queuedAuthUrl) {
          win.webContents.send(ipcChannels.authCallback, queuedAuthUrl);
          queuedAuthUrl = undefined;
        }
        void checkOnOpenIfEnabled().then((status) => {
          if (!status || win.isDestroyed()) return;
          win.webContents.send(ipcChannels.updateStatus, status);
        });
      });
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
