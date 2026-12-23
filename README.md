# Apple Music Discord RPC

Show your current Apple Music track, artist, artwork and playback progress on your Discord profile. This is a Node.js port of [NextFire's Apple Music Discord RPC](https://github.com/NextFire/apple-music-discord-rpc/releases/tag/0.18.2) under the MIT license.

## Run on macOS

Use Node.js 24 or newer and pnpm. There are no runtime dependencies to install.

1. Open the Discord desktop app and enable activity sharing.
2. Run `pnpm start` from the repository root.
3. Play a song in Music and allow Automation access if macOS asks.

Press Ctrl+C to stop. If Discord restarts, the service reconnects automatically.

## Start at login

Stop any other copy first. Run `./scripts/install.sh` to register a launch agent. Keep the checkout in place because the agent runs `music-rpc.ts` directly with Node. Run `./scripts/uninstall.sh` to remove it.

## Artwork and privacy

The service searches Apple's catalog for track links and artwork. If no cover is available, it uploads embedded artwork to [Litterbox](https://litterbox.catbox.moe/) for one hour. Lookup results are cached locally in SQLite.

## Upstream changes

[Upstream changes](.github/workflows/upstream.yml) checks NextFire's `main` branch daily at 08:17 UTC or on manual dispatch. It opens one issue per batch of new commits, skipping Renovate. Review the linked changes and port anything useful by hand. Closing a report keeps its place in the history.
