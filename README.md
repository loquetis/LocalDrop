# LocalDrop

Zero-cloud family vault and media relay. LocalDrop is a self-hosted Electron desktop app for Windows and macOS that sends full-resolution photos, videos, and large files directly between trusted family computers, with automatic resume.

## What it does

- Runs an embedded TLS/WSS + HTTPS transfer server on each installation
- Pins self-signed certificate SHA-256 fingerprints
- Pairs devices with a short invite (`ip:port/pair?fp=<sha256>&code=<token>`), QR code, and one-click copy
- Saves trusted family members locally so later drops need no re-pairing
- Sends files and folders in 256 KB–1 MB chunks with per-chunk and whole-file SHA-256 checks
- Queues drops while a peer is offline and resumes from the last verified chunk
- Stores incoming media in a local vault grouped by sender and date

## Develop

```bash
npm install
npm run typecheck
npm test
npm run build
```

`npm run build` typechecks, builds the React renderer, and bundles the Electron main/preload processes. Packaging installers is separate:

```bash
npm run dist
```

`electron-builder.yml` targets Windows `nsis` + `portable` and macOS `dmg` + `zip`.

## Pairing

1. Open **Family** and create a pairing invite.
2. Share the QR code or copied invite with a family member.
3. They paste the invite into **Join with an invite**.
4. Choose **Auto-accept** for close family, or **Ask before accepting**.

Direct LAN addresses and public IP addresses are both supported. Optional UPnP can map the relay port on the home router.

**Use public servers to find my public IP (STUN + IP lookup)** is off by default. LocalDrop does not contact public IP lookup services unless you turn that setting on. When it is on, LocalDrop looks up the public IP the same way it did before. You can also type a public IP or hostname yourself.

## Privacy

Transfers stay on devices you pair. LocalDrop does not use a cloud relay, does not compress media, and does not create expiring download links.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to report issues and submit pull requests. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
