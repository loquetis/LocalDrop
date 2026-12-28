/// <reference types="vite/client" />

interface LocalDropApi {
  getState: () => Promise<unknown>;
  createInvite: () => Promise<unknown>;
  pairWithInvite: (invite: string) => Promise<unknown>;
  updatePeerPolicy: (peerId: string, policy: 'auto' | 'ask') => Promise<unknown>;
  removePeer: (peerId: string) => Promise<unknown>;
  pickFiles: () => Promise<string[]>;
  pickFolder: () => Promise<string[]>;
  pickVault: () => Promise<string | null>;
  sendDrop: (peerId: string, paths: string[]) => Promise<unknown>;
  pauseDrop: (dropId: string) => Promise<unknown>;
  resumeDrop: (dropId: string) => Promise<unknown>;
  cancelDrop: (dropId: string) => Promise<unknown>;
  retryDrop: (dropId: string) => Promise<unknown>;
  resolveOffer: (dropId: string, decision: 'accept' | 'reject') => Promise<unknown>;
  updateSettings: (settings: unknown) => Promise<unknown>;
  openPath: (target: string) => Promise<void>;
  showInFolder: (target: string) => Promise<void>;
  copyText: (text: string) => Promise<void>;
  pathForFile: (file: File) => string;
  onEvent: (handler: (event: unknown) => void) => () => void;
}

declare global {
  interface Window {
    localdrop: LocalDropApi;
  }
}

export {};
