import { setTimeout as sleep } from "node:timers/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type Activity, ActivityType, Client } from "./discord.ts";
import { Cache } from "./cache.ts";
import { fetchTrackExtras, type TrackExtras } from "./catalog.ts";
import {
  getMusicStatus,
  isDiscordRunning,
  type iTunesAppName,
  type iTunesProperties,
  type iTunesStatus,
} from "./music.ts";

const exec = promisify(execFile);

export class AppleMusicDiscordRPC {
  static readonly CLIENT_IDS: Record<iTunesAppName, string> = {
    iTunes: "979297966739300416",
    Music: "773825528921849856",
  };
  // Increment after TrackExtras or lookup logic updates.
  static readonly KV_VERSION = 4;

  private readonly appName: iTunesAppName;
  private readonly rpc: Client;
  private readonly kv: Cache;
  private readonly defaultTimeout: number;

  constructor(appName: iTunesAppName, rpc: Client, kv: Cache, defaultTimeout = 15 * 1000) {
    this.appName = appName;
    this.rpc = rpc;
    this.kv = kv;
    this.defaultTimeout = defaultTimeout;
  }

  async run(): Promise<void> {
    while (true) {
      try {
        await this.setActivityLoop();
      } catch (err) {
        console.error(err);
      }
      console.log("Reconnecting in %dms", this.defaultTimeout);
      await sleep(this.defaultTimeout);
    }
  }

  async setActivityLoop(): Promise<void> {
    const discordRunning = await isDiscordRunning();
    if (!discordRunning) {
      return;
    }
    try {
      await this.rpc.connect();
      console.log("Connected to Discord RPC");
      while (true) {
        const timeout = await this.setActivity();
        await sleep(timeout);
      }
    } finally {
      this.rpc.close();
    }
  }

  async setActivity(status?: iTunesStatus): Promise<number> {
    status ??= await getMusicStatus(this.appName);
    if (!status.running || status.state !== "playing" || !status.properties) {
      await this.rpc.clearActivity();
      return this.defaultTimeout;
    }

    const { activity, delta } = await this.getPlayingActivity(status.properties);
    await this.rpc.setActivity(activity);
    return Math.min((delta ?? this.defaultTimeout) + 1000, this.defaultTimeout);
  }

  async getPlayingActivity(
    properties: iTunesProperties,
  ): Promise<{ activity: Activity; delta?: number }> {
    let delta, start, end;
    if (properties.duration) {
      delta = (properties.duration - properties.playerPosition) * 1000;
      start = Math.ceil(Date.now() - properties.playerPosition * 1000);
      end = Math.ceil(Date.now() + delta);
    }

    const activity: Activity = {
      type: ActivityType.Listening,
      details: AppleMusicDiscordRPC.ensureValidStringLength(properties.name),
      timestamps: { start, end },
    };

    if (properties.artist) {
      activity.status_display_type = 1;
      activity.state = AppleMusicDiscordRPC.ensureValidStringLength(
        properties.artist,
      );
    }

    if (properties.album) {
      const extras = await this.cachedTrackExtras(properties);

      activity.details_url = AppleMusicDiscordRPC.validActivityUrl(
        extras.trackViewUrl,
      );
      activity.state_url = AppleMusicDiscordRPC.validActivityUrl(
        extras.artistViewUrl,
      );

      activity.assets = {
        large_image: extras.artworkUrl,
        large_text: AppleMusicDiscordRPC.ensureValidStringLength(
          properties.album,
        ),
        large_url: AppleMusicDiscordRPC.validActivityUrl(
          extras.collectionViewUrl,
        ),
      };

      const buttons: NonNullable<Activity["buttons"]> = [];

      const spotifyQuery = encodeURIComponent(
        `artist:${properties.artist} track:${properties.name}`,
      );
      const spotifyUrl = `https://open.spotify.com/search/${spotifyQuery}?si`;
      if (spotifyUrl.length <= 512) {
        buttons.push({ label: "Search on Spotify", url: spotifyUrl });
      }

      if (buttons.length > 0) {
        activity.buttons = buttons;
      }
    }

    return { activity, delta };
  }

  async cachedTrackExtras(properties: iTunesProperties): Promise<TrackExtras> {
    const cacheId = properties.persistentID;
    const entry = this.kv.get<TrackExtras>(["extras", cacheId]);
    let extras = entry.value;
    if (!extras || (extras.expiresAt && extras.expiresAt < Date.now())) {
      extras = await fetchTrackExtras(this.appName, properties);
      this.kv.set(["extras", cacheId], extras);
    }
    return extras;
  }

  static async create(): Promise<AppleMusicDiscordRPC> {
    const { stdout } = await exec("/usr/bin/sw_vers", ["-productVersion"]);
    const [major, minor] = stdout.split(".").map(Number);
    const appName = major > 10 || (major === 10 && minor >= 15) ? "Music" : "iTunes";
    const rpc = new Client({ id: this.CLIENT_IDS[appName] });
    const cache = new Cache(`node_cache_v${this.KV_VERSION}.sqlite3`);
    return new this(appName, rpc, cache);
  }

  static validActivityUrl(url: string | undefined): string | undefined {
    return url && url.length <= 256 ? url : undefined;
  }

  static ensureValidStringLength(
    value: string,
    minLength = 2,
    maxLength = 128,
  ): string {
    if (value.length < minLength) {
      return value.padEnd(minLength);
    } else if (value.length > maxLength) {
      return `${value.slice(0, maxLength - 3)}...`;
    } else {
      return value;
    }
  }
}
