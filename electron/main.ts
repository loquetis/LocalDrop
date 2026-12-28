import { app, BrowserWindow, clipboard, dialog, ipcMain, protocol, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings, LocalDropEngine } from './core/engine';
import { readJsonFile, writeJsonFile } from './core/json-store';
import { isPathInsideRoot } from './core/paths';
import type { AppSettings } from './core/types';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'localdrop',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
]);

let mainWindow: BrowserWindow | null = null;
let engine: LocalDropEngine | null = null;

function userDataDir(): string {
  return app.getPath('userData');
}

function settingsPath(): string {
  return path.join(userDataDir(), 'settings.json');
}

function loadSettings(): AppSettings {
  const vaultPath = path.join(app.getPath('home'), 'LocalDrop Vault');
  return { ...defaultSettings(vaultPath), ...readJsonFile<Partial<AppSettings>>(settingsPath(), {}) };
}

function sendEvent(payload: unknown): void {
  mainWindow?.webContents.send('localdrop:event', payload);
}

async function createEngine(): Promise<void> {
  const settings = loadSettings();
  engine = new LocalDropEngine(path.join(userDataDir(), 'data'), settings, {
    onStatus: (status) => sendEvent({ type: 'status', status }),
    onPeers: (peers) => sendEvent({ type: 'peers', peers }),
    onTransfers: (transfers) => sendEvent({ type: 'transfers', transfers }),
    onHistory: (history) => sendEvent({ type: 'history', history }),
    onVault: () => sendEvent({ type: 'vault' }),
    onOffer: (offer) => sendEvent({ type: 'offer', offer }),
    onDiscovered: (peers) => sendEvent({ type: 'discovered', peers }),
  });
  await engine.start();
  writeJsonFile(settingsPath(), engine.settings);
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 920,
    minHeight: 640,
    backgroundColor: '#f4ebe1',
    title: 'LocalDrop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

function snapshot() {
  if (!engine) throw new Error('LocalDrop is still starting.');
  return {
    status: engine.getStatus(),
    settings: engine.settings,
    peers: engine.getPeers(),
    transfers: engine.getTransfers(),
    history: engine.getHistory(),
    offers: engine.getOffers(),
    discovered: engine.getDiscovered(),
    vault: engine.getVault(),
  };
}

function registerIpc(): void {
  ipcMain.handle('state:get', () => snapshot());
  ipcMain.handle('pairing:create', () => engine!.createInvite());
  ipcMain.handle('pairing:join', (_event, invite: string) => engine!.pairWithInvite(invite));
  ipcMain.handle('peers:policy', (_event, peerId: string, policy: 'auto' | 'ask') => {
    engine!.updatePeerPolicy(peerId, policy);
    return snapshot();
  });
  ipcMain.handle('peers:remove', (_event, peerId: string) => {
    engine!.removePeer(peerId);
    return snapshot();
  });
  ipcMain.handle('dialog:files', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile', 'multiSelections'],
    });
    return result.canceled ? [] : result.filePaths;
  });
  ipcMain.handle('dialog:folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory', 'multiSelections'],
    });
    return result.canceled ? [] : result.filePaths;
  });
  ipcMain.handle('dialog:vault', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  ipcMain.handle('drop:send', (_event, peerId: string, paths: string[]) => engine!.queueDrop(peerId, paths));
  ipcMain.handle('drop:pause', (_event, dropId: string) => {
    engine!.pauseDrop(dropId);
    return snapshot();
  });
  ipcMain.handle('drop:resume', (_event, dropId: string) => {
    engine!.resumeDrop(dropId);
    return snapshot();
  });
  ipcMain.handle('drop:cancel', async (_event, dropId: string) => {
    await engine!.cancelDrop(dropId);
    return snapshot();
  });
  ipcMain.handle('drop:retry', (_event, dropId: string) => {
    engine!.retryDrop(dropId);
    return snapshot();
  });
  ipcMain.handle('offer:resolve', (_event, dropId: string, decision: 'accept' | 'reject') => {
    engine!.resolveOffer(dropId, decision);
    return snapshot();
  });
  ipcMain.handle('settings:update', async (_event, next: AppSettings) => {
    writeJsonFile(settingsPath(), next);
    await engine!.applySettings(next);
    writeJsonFile(settingsPath(), engine!.settings);
    return snapshot();
  });
  ipcMain.handle('shell:open', async (_event, target: string) => {
    if (!engine || !isPathInsideRoot(engine.settings.vaultPath, target)) {
      throw new Error('That file is outside the vault.');
    }
    await shell.openPath(target);
  });
  ipcMain.handle('shell:show', (_event, target: string) => {
    if (!engine || !isPathInsideRoot(engine.settings.vaultPath, target)) {
      throw new Error('That file is outside the vault.');
    }
    shell.showItemInFolder(target);
  });
  ipcMain.handle('clipboard:write', (_event, text: string) => {
    clipboard.writeText(text);
  });
}

app.whenReady().then(async () => {
  protocol.handle('localdrop', (request) => {
    const url = new URL(request.url);
    const vault = engine?.settings.vaultPath;
    if (!vault) {
      return new Response('Vault unavailable', { status: 503 });
    }
    const relative = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const absolute = path.resolve(vault, relative);
    if (!isPathInsideRoot(vault, absolute) || !fs.existsSync(absolute)) {
      return new Response('Not found', { status: 404 });
    }
    const data = fs.readFileSync(absolute);
    return new Response(data, {
      headers: { 'Content-Type': 'application/octet-stream' },
    });
  });

  registerIpc();
  await createEngine();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void engine?.stop();
});
