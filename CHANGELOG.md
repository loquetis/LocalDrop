# Changelog

## 1.0.1

- Public IP lookup is now opt-in and **off by default**. The setting is labeled “Use public servers to find my public IP (STUN + IP lookup)”.
- With the setting off, LocalDrop makes no requests to third-party servers. Pairing invites use the LAN IP, and you can optionally enter a public IP or hostname for internet peers.
- With the setting on, LocalDrop 1.0.1 matches 1.0.0: it looks up the public IP from `api.ipify.org` and then `api64.ipify.org`, and invite generation is unchanged.
- The setting is shown in Settings and on the Family pairing screen, and it persists across restarts. Toggling it applies to new invites and lookups without restarting in-progress transfers.

## 1.0.0

- First public release of the zero-cloud family vault and media relay.
