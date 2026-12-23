#!/usr/bin/env node
import { AppleMusicDiscordRPC } from "./src/presence.ts";

if (process.argv.includes("--help")) {
  console.log("Usage: node music-rpc.ts [--help]\nApple Music Discord Rich Presence for macOS (Node.js 24+)");
} else {
  const client = await AppleMusicDiscordRPC.create();
  await client.run();
}
