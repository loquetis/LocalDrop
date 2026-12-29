import { useEffect, useMemo, useState } from 'react';
import { formatBytes, formatEta, formatFingerprint, formatSpeed, statusLabel } from './format';
import type {
  AppSettings,
  AppSnapshot,
  IncomingOffer,
  PairingInvite,
  TransferProgress,
  TrustedPeer,
  VaultItem,
} from './types';

type View = 'home' | 'transfers' | 'vault' | 'family' | 'settings';

const emptySnapshot: AppSnapshot = {
  status: {
    running: false,
    port: 0,
    fingerprint: '',
    lanAddresses: [],
    publicAddress: null,
    upnpMapped: false,
    deviceId: '',
    deviceName: 'LocalDrop',
  },
  settings: {
    deviceName: 'LocalDrop',
    port: 47820,
    vaultPath: '',
    chunkSize: 524288,
    enableUpnp: true,
    enableDiscovery: true,
    enablePublicIpLookup: false,
    manualPublicHost: '',
  },
  peers: [],
  transfers: [],
  history: [],
  offers: [],
  discovered: [],
  vault: [],
};

export default function App() {
  const [view, setView] = useState<View>('home');
  const [state, setState] = useState<AppSnapshot>(emptySnapshot);
  const [invite, setInvite] = useState<PairingInvite | null>(null);
  const [joinText, setJoinText] = useState('');
  const [selectedPeer, setSelectedPeer] = useState('');
  const [pendingPaths, setPendingPaths] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const next = (await window.localdrop.getState()) as AppSnapshot;
    setState(next);
    if (!selectedPeer && next.peers[0]) setSelectedPeer(next.peers[0].id);
  };

  useEffect(() => {
    void refresh();
    return window.localdrop.onEvent(() => {
      void refresh();
    });
  }, []);

  const activeOffer = state.offers[0] ?? null;
  const activeTransfers = state.transfers.filter((item) => item.status !== 'completed');

  const sendNow = async (paths = pendingPaths) => {
    if (!selectedPeer) {
      setNotice('Pair a family member first, then send.');
      setView('family');
      return;
    }
    if (paths.length === 0) {
      setNotice('Drop photos, videos, or folders here first.');
      return;
    }
    setBusy(true);
    try {
      await window.localdrop.sendDrop(selectedPeer, paths);
      setPendingPaths([]);
      setNotice('Drop queued. It will resume automatically if anyone goes offline.');
      setView('transfers');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not start the drop.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="logo">LD</div>
          <div>
            <strong>LocalDrop</strong>
              <span>v1.0.1 · Family vault, no cloud</span>
          </div>
        </div>
        <nav>
          {(
            [
              ['home', 'Send'],
              ['transfers', 'Transfers'],
              ['vault', 'Vault'],
              ['family', 'Family'],
              ['settings', 'Settings'],
            ] as Array<[View, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              className={view === id ? 'nav active' : 'nav'}
              onClick={() => {
                setNotice('');
                setView(id);
              }}
            >
              {label}
              {id === 'transfers' && activeTransfers.length > 0 ? <em>{activeTransfers.length}</em> : null}
            </button>
          ))}
        </nav>
        <div className="relay-card">
          <span className={state.status.running ? 'dot on' : 'dot'} />
          <div>
            <strong>{state.status.running ? 'Relay online' : 'Starting…'}</strong>
            <small>
              {state.status.lanAddresses[0] ?? '127.0.0.1'}:{state.status.port}
            </small>
            <small>
              {state.settings.enablePublicIpLookup
                ? `Public servers on · ${state.status.publicAddress ?? 'looking up IP'}`
                : `Public servers off · LAN ${state.status.lanAddresses[0] ?? '127.0.0.1'}`}
            </small>
          </div>
        </div>
      </aside>

      <main className="content">
        {notice ? (
          <div className="notice" onClick={() => setNotice('')}>
            {notice}
          </div>
        ) : null}

        {view === 'home' && (
          <HomeView
            peers={state.peers}
            selectedPeer={selectedPeer}
            setSelectedPeer={setSelectedPeer}
            pendingPaths={pendingPaths}
            dragOver={dragOver}
            setDragOver={setDragOver}
            onPickFiles={async () => setPendingPaths(await window.localdrop.pickFiles())}
            onPickFolder={async () => setPendingPaths(await window.localdrop.pickFolder())}
            onDropPaths={(paths) => setPendingPaths(paths)}
            onSend={() => void sendNow()}
            busy={busy}
          />
        )}

        {view === 'transfers' && (
          <TransfersView
            transfers={state.transfers}
            history={state.history}
            onPause={(id) => void window.localdrop.pauseDrop(id).then(refresh)}
            onResume={(id) => void window.localdrop.resumeDrop(id).then(refresh)}
            onCancel={(id) => void window.localdrop.cancelDrop(id).then(refresh)}
            onRetry={(id) => void window.localdrop.retryDrop(id).then(refresh)}
          />
        )}

        {view === 'vault' && <VaultView items={state.vault} vaultPath={state.settings.vaultPath} />}

        {view === 'family' && (
          <FamilyView
            peers={state.peers}
            discovered={state.discovered}
            invite={invite}
            joinText={joinText}
            setJoinText={setJoinText}
            settings={state.settings}
            status={state.status}
            onSaveSettings={async (settings) => {
              await window.localdrop.updateSettings(settings);
              await refresh();
            }}
            onCreateInvite={async () => setInvite((await window.localdrop.createInvite()) as PairingInvite)}
            onCopy={async (text) => {
              await window.localdrop.copyText(text);
              setNotice('Invite copied. Send it to a family member.');
            }}
            onJoin={async () => {
              setBusy(true);
              try {
                await window.localdrop.pairWithInvite(joinText);
                setJoinText('');
                setNotice('Paired. Future drops will not need another invite.');
                await refresh();
              } catch (error) {
                setNotice(error instanceof Error ? error.message : 'Pairing failed.');
              } finally {
                setBusy(false);
              }
            }}
            onPolicy={(id, policy) => void window.localdrop.updatePeerPolicy(id, policy).then(refresh)}
            onRemove={(id) => void window.localdrop.removePeer(id).then(refresh)}
          />
        )}

        {view === 'settings' && (
          <SettingsView
            settings={state.settings}
            status={state.status}
            onSave={async (settings) => {
              await window.localdrop.updateSettings(settings);
              setNotice('Settings saved.');
              await refresh();
            }}
          />
        )}
      </main>

      {activeOffer ? <OfferModal offer={activeOffer} onDecide={(decision) => void window.localdrop.resolveOffer(activeOffer.dropId, decision).then(refresh)} /> : null}
    </div>
  );
}

function HomeView(props: {
  peers: TrustedPeer[];
  selectedPeer: string;
  setSelectedPeer: (id: string) => void;
  pendingPaths: string[];
  dragOver: boolean;
  setDragOver: (value: boolean) => void;
  onPickFiles: () => void;
  onPickFolder: () => void;
  onDropPaths: (paths: string[]) => void;
  onSend: () => void;
  busy: boolean;
}) {
  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Send a family drop</h1>
          <p>Full-resolution photos, videos, and folders. Encrypted on your own computers, never uploaded to a cloud.</p>
        </div>
      </header>
      <label className="field">
        Send to
        <select value={props.selectedPeer} onChange={(event) => props.setSelectedPeer(event.target.value)}>
          <option value="">Choose a trusted family member</option>
          {props.peers.map((peer) => (
            <option key={peer.id} value={peer.id}>
              {peer.name} {peer.online ? '· online' : '· offline, will queue'}
            </option>
          ))}
        </select>
      </label>
      <div
        className={props.dragOver ? 'dropzone over' : 'dropzone'}
        onDragOver={(event) => {
          event.preventDefault();
          props.setDragOver(true);
        }}
        onDragLeave={() => props.setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          props.setDragOver(false);
          const paths = [...event.dataTransfer.files].map((file) => window.localdrop.pathForFile(file)).filter(Boolean);
          props.onDropPaths(paths);
        }}
      >
        <h2>Drop files or folders here</h2>
        <p>No compression. No tiny size cap. If a laptop sleeps, LocalDrop resumes from the last verified chunk.</p>
        <div className="row">
          <button onClick={props.onPickFiles}>Choose files</button>
          <button className="ghost" onClick={props.onPickFolder}>
            Choose folder
          </button>
        </div>
        {props.pendingPaths.length > 0 ? (
          <ul className="picked">
            {props.pendingPaths.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
      </div>
      <button className="primary wide" disabled={props.busy} onClick={props.onSend}>
        {props.busy ? 'Preparing…' : 'Send drop'}
      </button>
    </section>
  );
}

function TransfersView(props: {
  transfers: TransferProgress[];
  history: AppSnapshot['history'];
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
}) {
  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Transfers</h1>
          <p>Live progress, pause, resume, and automatic retry when a family computer comes back.</p>
        </div>
      </header>
      <div className="stack">
        {props.transfers.length === 0 ? <div className="empty">No active drops yet.</div> : null}
        {props.transfers.map((transfer) => {
          const pct = transfer.totalBytes ? Math.round((transfer.transferredBytes / transfer.totalBytes) * 100) : 0;
          return (
            <article key={transfer.dropId} className="card">
              <div className="card-top">
                <div>
                  <strong>
                    {transfer.direction === 'outgoing' ? 'To' : 'From'} {transfer.peerName}
                  </strong>
                  <small>
                    {statusLabel(transfer.status)} · {formatBytes(transfer.transferredBytes)} of {formatBytes(transfer.totalBytes)}
                  </small>
                </div>
                <span className={`pill ${transfer.status}`}>{pct}%</span>
              </div>
              <div className="bar">
                <span style={{ width: `${pct}%` }} />
              </div>
              <div className="meta">
                <span>{formatSpeed(transfer.speedBps)}</span>
                <span>ETA {formatEta(transfer.etaSeconds)}</span>
                {transfer.error ? <span className="warn">{transfer.error}</span> : null}
              </div>
              {transfer.direction === 'outgoing' ? (
                <div className="row">
                  {transfer.status === 'paused' ? (
                    <button onClick={() => props.onResume(transfer.dropId)}>Resume</button>
                  ) : (
                    <button className="ghost" onClick={() => props.onPause(transfer.dropId)}>
                      Pause
                    </button>
                  )}
                  <button className="ghost" onClick={() => props.onRetry(transfer.dropId)}>
                    Retry
                  </button>
                  <button className="danger" onClick={() => props.onCancel(transfer.dropId)}>
                    Cancel
                  </button>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
      <h2 className="subhead">History</h2>
      <div className="stack">
        {props.history.slice(0, 20).map((entry) => (
          <div key={entry.id} className="history-row">
            <span>
              {entry.direction === 'outgoing' ? 'Sent to' : 'Received from'} {entry.peerName}
            </span>
            <span>
              {entry.fileCount} files · {formatBytes(entry.totalBytes)}
            </span>
            <span>{statusLabel(entry.status)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function VaultView({ items, vaultPath }: { items: VaultItem[]; vaultPath: string }) {
  const groups = useMemo(() => {
    const map = new Map<string, VaultItem[]>();
    for (const item of items) {
      const key = `${item.senderName} · ${item.album}`;
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return [...map.entries()];
  }, [items]);

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Family vault</h1>
          <p>Incoming drops land in {vaultPath || 'your vault folder'}, grouped by sender and date.</p>
        </div>
        <button className="ghost" onClick={() => vaultPath && void window.localdrop.showInFolder(vaultPath)}>
          Open vault folder
        </button>
      </header>
      {groups.length === 0 ? <div className="empty">The vault is empty. Incoming photos and videos will appear here.</div> : null}
      {groups.map(([label, group]) => (
        <div key={label} className="album">
          <h2>{label}</h2>
          <div className="grid">
            {group.map((item) => (
              <article key={item.id} className="tile">
                {item.mime.startsWith('image/') ? (
                  <img src={`localdrop://vault/${encodeURI(item.relativePath)}`} alt={item.relativePath} />
                ) : item.mime.startsWith('video/') ? (
                  <video src={`localdrop://vault/${encodeURI(item.relativePath)}`} muted />
                ) : (
                  <div className="file-fallback">{item.relativePath.split('/').pop()}</div>
                )}
                <strong>{item.relativePath.split('/').pop()}</strong>
                <small>{formatBytes(item.size)}</small>
                <div className="row">
                  <button className="ghost" onClick={() => void window.localdrop.openPath(item.absolutePath)}>
                    Open
                  </button>
                  <button className="ghost" onClick={() => void window.localdrop.showInFolder(item.absolutePath)}>
                    Show
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function FamilyView(props: {
  peers: TrustedPeer[];
  discovered: AppSnapshot['discovered'];
  invite: PairingInvite | null;
  joinText: string;
  setJoinText: (value: string) => void;
  settings: AppSettings;
  status: AppSnapshot['status'];
  onSaveSettings: (settings: AppSettings) => Promise<void>;
  onCreateInvite: () => void;
  onCopy: (text: string) => void;
  onJoin: () => void;
  onPolicy: (id: string, policy: 'auto' | 'ask') => void;
  onRemove: (id: string) => void;
}) {
  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Trusted family</h1>
          <p>Pair once with an invite. LocalDrop pins each device certificate so later drops stay private.</p>
        </div>
      </header>
      <article className="card form" style={{ marginBottom: 16 }}>
        <h2>This computer’s address</h2>
        <p className="hint">
          LAN {props.status.lanAddresses.join(', ') || 'none'} · Public {props.status.publicAddress ?? 'not set'} · Port{' '}
          {props.status.port}
        </p>
        <PublicServersFields
          settings={props.settings}
          onChange={(next) => {
            void props.onSaveSettings(next);
          }}
        />
      </article>
      <div className="two">
        <article className="card">
          <h2>Invite someone</h2>
          <p>Share this QR code or copy the invite. It expires in 10 minutes.</p>
          <p className="hint">
            {props.settings.enablePublicIpLookup
              ? 'Public servers are on, so invites can include the detected public IP when UPnP maps the port.'
              : 'Public servers are off. Invites use the LAN IP unless you enter a public IP or hostname above.'}
          </p>
          <button onClick={props.onCreateInvite}>Create pairing invite</button>
          {props.invite ? (
            <div className="invite">
              <img src={props.invite.qrDataUrl} alt="Pairing QR code" />
              <code>{props.invite.url}</code>
              <button className="primary" onClick={() => props.onCopy(props.invite!.url)}>
                Copy invite
              </button>
              {props.invite.lanUrl !== props.invite.url ? (
                <button className="ghost" onClick={() => props.onCopy(props.invite!.lanUrl)}>
                  Copy LAN invite
                </button>
              ) : null}
              {props.invite.publicUrl ? (
                <button className="ghost" onClick={() => props.onCopy(props.invite!.publicUrl!)}>
                  Copy internet invite
                </button>
              ) : null}
              <small>Fingerprint {formatFingerprint(props.invite.fingerprint)}</small>
            </div>
          ) : null}
        </article>
        <article className="card">
          <h2>Join with an invite</h2>
          <textarea
            value={props.joinText}
            onChange={(event) => props.setJoinText(event.target.value)}
            placeholder="Paste ip:port/pair?fp=…&code=…"
          />
          <button className="primary" onClick={props.onJoin}>
            Pair this device
          </button>
        </article>
      </div>
      {props.discovered.length > 0 ? (
        <div className="card">
          <h2>Nearby on this network</h2>
          {props.discovered.map((peer) => (
            <div key={peer.deviceId} className="history-row">
              <span>{peer.name}</span>
              <span>
                {peer.host}:{peer.port}
              </span>
              <span>Ask them for an invite to pair</span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="stack">
        {props.peers.map((peer) => (
          <article key={peer.id} className="card">
            <div className="card-top">
              <div>
                <strong>{peer.name}</strong>
                <small>{formatFingerprint(peer.fingerprint)}</small>
              </div>
              <span className={peer.online ? 'pill completed' : 'pill'}>{peer.online ? 'Online' : 'Offline'}</span>
            </div>
            <label className="field">
              Incoming drops
              <select value={peer.policy} onChange={(event) => props.onPolicy(peer.id, event.target.value as 'auto' | 'ask')}>
                <option value="auto">Auto-accept</option>
                <option value="ask">Ask before accepting</option>
              </select>
            </label>
            <button className="danger" onClick={() => props.onRemove(peer.id)}>
              Remove
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

function SettingsView(props: {
  settings: AppSettings;
  status: AppSnapshot['status'];
  onSave: (settings: AppSettings) => void;
}) {
  const [draft, setDraft] = useState(props.settings);
  useEffect(() => setDraft(props.settings), [props.settings]);
  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Settings</h1>
          <p>This computer hosts its own encrypted relay. Nothing is stored in a cloud account.</p>
        </div>
      </header>
      <div className="card form">
        <label className="field">
          Device name
          <input value={draft.deviceName} onChange={(event) => setDraft({ ...draft, deviceName: event.target.value })} />
        </label>
        <label className="field">
          Relay port
          <input
            type="number"
            value={draft.port}
            onChange={(event) => setDraft({ ...draft, port: Number(event.target.value) })}
          />
        </label>
        <label className="field">
          Vault folder
          <div className="row">
            <input value={draft.vaultPath} onChange={(event) => setDraft({ ...draft, vaultPath: event.target.value })} />
            <button
              className="ghost"
              onClick={async () => {
                const picked = await window.localdrop.pickVault();
                if (picked) setDraft({ ...draft, vaultPath: picked });
              }}
            >
              Browse
            </button>
          </div>
        </label>
        <label className="field">
          Chunk size
          <select
            value={draft.chunkSize}
            onChange={(event) => setDraft({ ...draft, chunkSize: Number(event.target.value) })}
          >
            <option value={262144}>256 KB</option>
            <option value={524288}>512 KB</option>
            <option value={1048576}>1 MB</option>
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.enableUpnp}
            onChange={(event) => setDraft({ ...draft, enableUpnp: event.target.checked })}
          />
          Try UPnP port mapping for internet drops
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.enableDiscovery}
            onChange={(event) => setDraft({ ...draft, enableDiscovery: event.target.checked })}
          />
          Discover family devices on the local network
        </label>
        <PublicServersFields settings={draft} onChange={setDraft} />
        <p className="hint">Certificate fingerprint: {formatFingerprint(props.status.fingerprint)}</p>
        <p className="hint">
          LAN {props.status.lanAddresses.join(', ') || 'none'} · Public {props.status.publicAddress ?? 'unknown'} · UPnP{' '}
          {props.status.upnpMapped ? 'mapped' : 'not mapped'}
        </p>
        <button className="primary" onClick={() => props.onSave(draft)}>
          Save settings
        </button>
      </div>
    </section>
  );
}

function PublicServersFields({
  settings,
  onChange,
}: {
  settings: AppSettings;
  onChange: (settings: AppSettings) => void;
}) {
  return (
    <>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.enablePublicIpLookup}
          onChange={(event) => onChange({ ...settings, enablePublicIpLookup: event.target.checked })}
        />
        Use public servers to find my public IP (STUN + IP lookup)
      </label>
      <p className="hint">
        Off by default. LocalDrop does not use STUN; turning this on lets the app ask api.ipify.org and api64.ipify.org
        for this home’s public IP, matching LocalDrop 1.0.0. Leave it off to keep third-party lookups disabled.
      </p>
      <label className="field">
        Public IP / hostname
        <input
          value={settings.manualPublicHost}
          onChange={(event) => onChange({ ...settings, manualPublicHost: event.target.value })}
          placeholder="Optional, for internet invites"
        />
      </label>
      <p className="hint">
        Internet peers need port forwarding to this computer’s relay port, or you can turn on public servers and UPnP.
        Pairing on the same network uses the LAN IP.
      </p>
    </>
  );
}

function OfferModal({
  offer,
  onDecide,
}: {
  offer: IncomingOffer;
  onDecide: (decision: 'accept' | 'reject') => void;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h2>{offer.peerName} wants to send a drop</h2>
        <p>
          {offer.files.length} files · {formatBytes(offer.totalBytes)}
        </p>
        <ul>
          {offer.files.slice(0, 12).map((file) => (
            <li key={file.id}>
              {file.relativePath} · {formatBytes(file.size)}
            </li>
          ))}
        </ul>
        <div className="row">
          <button className="primary" onClick={() => onDecide('accept')}>
            Accept
          </button>
          <button className="danger" onClick={() => onDecide('reject')}>
            Decline
          </button>
        </div>
      </div>
    </div>
  );
}
