# Apple Music Discord RPC (Node.js)

A Node.js 24+ port of [NextFire/apple-music-discord-rpc 0.18.2](https://github.com/NextFire/apple-music-discord-rpc/releases/tag/0.18.2), under the original MIT license. It keeps NextFire's Discord application IDs, Apple Music/iTunes playback logic, links, artwork lookup, and background polling. No Deno or npm dependencies. Requires a Mac supported by Node.js 24; legacy iTunes logic is inherited but is not tested on older macOS releases.

When Apple has no catalog cover, the original fallback uploads embedded artwork to Litterbox by Catbox for one hour. No bot token or separate Discord application is needed.

## Homebrew

```sh
brew install martwypoeta/tap/apple-music-discord-rpc
brew services restart apple-music-discord-rpc
```

If you installed an earlier revision of this tap, use `brew upgrade martwypoeta/tap/apple-music-discord-rpc` first. Use one Rich Presence service at a time. Open the Discord desktop app, enable activity sharing, play a song, and grant macOS Automation permission if prompted.

## Run from source

Run `node music-rpc.ts` in the checkout, or `./scripts/install.sh` to launch it at login. To remove the manually installed service, run `./scripts/uninstall.sh`. Node uses its own SQLite cache; it does not overwrite the Deno cache.

Run `npm test` to verify the port without Apple Music, Discord, or external traffic.
