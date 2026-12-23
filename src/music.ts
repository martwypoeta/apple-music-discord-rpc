import { run } from "./jxa.ts";

declare const Application: (name: string) => any;

export function isDiscordRunning(): Promise<boolean> {
  return run((clientNames: string[]) => {
    const systemEvents = Application("System Events");
    return clientNames.some((clientName) =>
      systemEvents.processes[clientName]?.exists()
    );
  }, ["Discord", "Discord PTB", "Discord Canary", "Vesktop", "Equibop"]);
}

export function getMusicStatus(
  appName: iTunesAppName,
): Promise<iTunesStatus> {
  return run((appName: iTunesAppName) => {
    const app = Application(appName) as unknown as iTunes;

    // Music's AppleScript is slow to error out when the app is not running,
    // so check the process first via System Events.
    if (!Application("System Events").processes[appName].exists()) {
      return { running: false, state: "stopped", properties: undefined };
    }

    const state = app.playerState();
    if (state !== "playing") {
      return { running: true, state, properties: undefined };
    }

    return {
      running: true,
      state,
      properties: {
        ...app.currentTrack().properties(),
        playerPosition: app.playerPosition(),
      },
    };
  }, appName);
}

export async function getAlbumArtwork(
  appName: iTunesAppName,
): Promise<Blob | undefined> {
  const rawData = await run((appName: iTunesAppName) => {
    const music = Application(appName) as unknown as iTunes;
    return music.currentTrack().artworks[0].rawData();
  }, appName);

  const dataStr = String(rawData);
  const hexMatch = dataStr.match(/\$([0-9A-Fa-f]+)\$/);
  if (!hexMatch) {
    return undefined;
  }

  const data = Buffer.from(hexMatch[1], "hex");

  // Detect image format from magic bytes
  let mimeType: string;
  if (data[0] === 0xFF && data[1] === 0xD8 && data[2] === 0xFF) {
    mimeType = "image/jpeg";
  } else if (
    data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4E && data[3] === 0x47
  ) {
    mimeType = "image/png";
  } else if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) {
    mimeType = "image/gif";
  } else if (data[0] === 0x42 && data[1] === 0x4D) {
    mimeType = "image/bmp";
  } else {
    return undefined;
  }

  return new Blob([data], { type: mimeType });
}

export type iTunesAppName = "iTunes" | "Music";

interface iTunes {
  playerState(): string;
  playerPosition(): number;
  currentTrack(): {
    properties(): iTunesProperties;
    artworks: { [0]: { rawData(): string } };
  };
}

export interface iTunesStatus {
  running: boolean;
  state: string;
  properties?: iTunesProperties;
}

export interface iTunesProperties {
  persistentID: string;
  name: string;
  artist: string;
  albumArtist?: string;
  album: string;
  year: number;
  duration?: number;
  playerPosition: number;
}
