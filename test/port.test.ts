import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { Cache } from "../cache.ts";
import { Client, NodeConnection } from "../discord.ts";
import { AppleMusicDiscordRPC } from "../music-rpc.ts";

test("Node stream adapter handles split frames, writes, and EOF", async () => {
  const stream = new PassThrough();
  const connection = new NodeConnection(stream);
  await connection.write(Uint8Array.from([1, 2, 3, 4, 5]));
  const first = new Uint8Array(2);
  assert.equal(await connection.read(first), 2);
  assert.deepEqual([...first], [1, 2]);
  const second = new Uint8Array(5);
  assert.equal(await connection.read(second), 3);
  assert.deepEqual([...second.subarray(0, 3)], [3, 4, 5]);
  stream.end();
  assert.equal(await connection.read(second), null);
  connection.close();
});

test("SQLite cache stores and replaces serialized catalog results", () => {
  const cache = new Cache(":memory:");
  assert.equal(cache.get(["extras", "abc"]).value, null);
  cache.set(["extras", "abc"], { expiresAt: 123, artworkUrl: "https://example.test/a" });
  cache.set(["extras", "abc"], { expiresAt: 222 });
  assert.deepEqual(cache.get(["extras", "abc"]).value, { expiresAt: 222 });
  cache.close();
});

test("presence keeps the original title, artist, artwork, buttons and timer", async () => {
  const cache = new Cache(":memory:");
  const rpc = new Client({ id: AppleMusicDiscordRPC.CLIENT_IDS.Music });
  const app = new AppleMusicDiscordRPC("Music", rpc, cache);
  cache.set(["extras", "song"], {
    artworkUrl: "https://example.test/art",
    artistViewUrl: "https://example.test/artist",
    collectionViewUrl: "https://example.test/album",
    trackViewUrl: "https://example.test/song",
  });
  const { activity, delta } = await app.getPlayingActivity({
    persistentID: "song", name: "Test Track", artist: "The Artist", album: "Album",
    year: 2026, duration: 180, playerPosition: 12,
  });
  assert.equal(activity.type, 2);
  assert.equal(activity.details, "Test Track");
  assert.equal(activity.state, "The Artist");
  assert.equal(activity.details_url, "https://example.test/song");
  assert.equal(activity.assets?.large_image, "https://example.test/art");
  assert.equal(activity.buttons?.[0].label, "Search on Spotify");
  assert.equal(delta, 168_000);
  assert.ok(activity.timestamps?.start);
  assert.ok(activity.timestamps?.end);
  cache.close();
});

test("play publishes and pause or a stopped player clears presence", async (t) => {
  const cache = new Cache(":memory:");
  const rpc = new Client({ id: AppleMusicDiscordRPC.CLIENT_IDS.Music });
  const updates = t.mock.method(rpc, "setActivity", async () => {});
  const app = new AppleMusicDiscordRPC("Music", rpc, cache);
  const props = { persistentID: "test", name: "Test", artist: "", album: "", year: 2026,
    duration: 180, playerPosition: 12 };
  assert.equal(await app.setActivity({ running: true, state: "playing", properties: props }), 15_000);
  assert.equal(await app.setActivity({ running: true, state: "paused" }), 15_000);
  assert.equal(await app.setActivity({ running: false, state: "stopped" }), 15_000);
  assert.equal(updates.mock.calls[0].arguments[0].details, "Test");
  assert.deepEqual(updates.mock.calls.slice(1).map((call) => call.arguments), [[], []]);
  cache.close();
});
