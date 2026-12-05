import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  type OpenDialogOptions,
  type SaveDialogOptions,
  type WebContents,
} from 'electron';
import { writeFile, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ipcChannels } from '../src/node-studio-api';

const moduleDir = dirname(fileURLToPath(import.meta.url));

// Opt in to software WebGL when the GPU process cannot start.
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
const projectByteLimit = 32 * 1024 * 1024;
const meshByteLimit = 64 * 1024 * 1024;
const secretByteLimit = 64 * 1024;

function preloadPath(): string {
  return join(moduleDir, '../preload/index.cjs');
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#14120f',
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

function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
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
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
