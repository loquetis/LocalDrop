import { contextBridge, ipcRenderer, webUtils } from 'electron';

const api = {
  getState: () => ipcRenderer.invoke('state:get'),
  createInvite: () => ipcRenderer.invoke('pairing:create'),
  pairWithInvite: (invite: string) => ipcRenderer.invoke('pairing:join', invite),
  updatePeerPolicy: (peerId: string, policy: 'auto' | 'ask') =>
    ipcRenderer.invoke('peers:policy', peerId, policy),
  removePeer: (peerId: string) => ipcRenderer.invoke('peers:remove', peerId),
  pickFiles: () => ipcRenderer.invoke('dialog:files'),
  pickFolder: () => ipcRenderer.invoke('dialog:folder'),
  pickVault: () => ipcRenderer.invoke('dialog:vault'),
  sendDrop: (peerId: string, paths: string[]) => ipcRenderer.invoke('drop:send', peerId, paths),
  pauseDrop: (dropId: string) => ipcRenderer.invoke('drop:pause', dropId),
  resumeDrop: (dropId: string) => ipcRenderer.invoke('drop:resume', dropId),
  cancelDrop: (dropId: string) => ipcRenderer.invoke('drop:cancel', dropId),
  retryDrop: (dropId: string) => ipcRenderer.invoke('drop:retry', dropId),
  resolveOffer: (dropId: string, decision: 'accept' | 'reject') =>
    ipcRenderer.invoke('offer:resolve', dropId, decision),
  updateSettings: (settings: unknown) => ipcRenderer.invoke('settings:update', settings),
  openPath: (target: string) => ipcRenderer.invoke('shell:open', target),
  showInFolder: (target: string) => ipcRenderer.invoke('shell:show', target),
  copyText: (text: string) => ipcRenderer.invoke('clipboard:write', text),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  onEvent: (handler: (event: unknown) => void) => {
    const listener = (_event: unknown, payload: unknown) => handler(payload);
    ipcRenderer.on('localdrop:event', listener);
    return () => ipcRenderer.removeListener('localdrop:event', listener);
  },
};

contextBridge.exposeInMainWorld('localdrop', api);

export type LocalDropApi = typeof api;
