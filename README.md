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

By default, LocalDrop does **not** contact public servers to discover this computer’s address. Pairing invites use the LAN IP. For internet peers, either enter a public IP or hostname and forward the relay port, or turn on **Use public servers to find my public IP (STUN + IP lookup)**.

## Privacy and networking

Transfers stay on devices you pair. LocalDrop does not use a cloud relay, does not compress media, and does not create expiring download links.

LocalDrop 1.0.1 keeps public-server lookups off until you enable them:

- **Default (setting off):** no STUN/TURN, no public IP lookup, no update checks, analytics, telemetry, fonts, or CDNs. The app may still use LAN discovery (UDP broadcast on the local network) and talk to the local router for UPnP/NAT-PMP. Those stay on your LAN. Invites advertise the LAN IP. An optional **Public IP / hostname** field is available if you already know the address internet peers should use; those peers need port forwarding to the relay port.
- **Setting on:** behavior matches LocalDrop 1.0.0. The app looks up this home’s public IP from `https://api.ipify.org?format=json`, then `https://api64.ipify.org?format=json` if the first lookup fails. LocalDrop does not use WebRTC, so it still does not contact STUN or TURN servers. UPnP, when enabled, continues to query the local gateway for a port mapping and the router’s external IP.

The setting is saved on this computer and applies to new invites and lookups. Toggling it does not interrupt an in-progress transfer.

## Changelog

See [CHANGELOG.md](CHANGELOG.md). Current version: **1.0.1**.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to report issues and submit pull requests. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

MIT, see [LICENSE](LICENSE).
