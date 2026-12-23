import { setTimeout as sleep } from "node:timers/promises";
import { getAlbumArtwork, type iTunesAppName, type iTunesProperties } from "./music.ts";

const ITUNES_STOREFRONTS = ["US", "JP"] as const;
type iTunesCountry = typeof ITUNES_STOREFRONTS[number];

export async function fetchTrackExtras(
  appName: iTunesAppName,
  properties: iTunesProperties,
): Promise<TrackExtras> {
  // The artist and album search checks both, so try it before the looser
  // combined search, which can pick covers and tribute albums.
  let result: iTunesSearchResult | undefined;
  for (const mode of ["artist-album", "artist-track", "track-only"] as const) {
    for (const country of ITUNES_STOREFRONTS) {
      try {
        result = await iTunesSearch(properties, country, mode);
      } catch (err) {
        console.error("Failed to search iTunes %s (%s):", mode, country, err);
      }
      if (result) break;
    }
    if (result) break;
  }

  // If no results and album has parenthetical suffix, retry without it
  // e.g. "Album (Deluxe Edition)" -> "Album"
  if (!result && properties.album.match(/\(.*\)$/)) {
    return fetchTrackExtras(appName, {
      ...properties,
      album: properties.album.replace(/\(.*\)$/, "").trim(),
    });
  }

  const extras: TrackExtras = {
    artworkUrl: result?.artworkUrl100,
    artistViewUrl: result?.artistViewUrl,
    collectionViewUrl: result?.collectionViewUrl,
    trackViewUrl: result?.trackViewUrl,
  };

  if (!extras.artworkUrl) {
    const uploaded = await uploadedLocalArtworkUrl(appName);
    extras.artworkUrl = uploaded?.url;
    extras.expiresAt = uploaded?.expiresAt;
  }

  // Don't cache a miss forever: retry the lookup later.
  if (!extras.artworkUrl) {
    extras.expiresAt = Date.now() + 60 * 60 * 1000; // 1 hour
  }

  return extras;
}

async function iTunesSearch(
  properties: iTunesProperties,
  country: iTunesCountry,
  mode: "artist-album" | "artist-track" | "track-only",
): Promise<iTunesSearchResult | undefined> {
  const { name, artist, album, albumArtist } = properties;
  const searchArtist = albumArtist?.trim() || artist;
  const term =
    (mode === "artist-album"
      ? `${searchArtist} ${album}`
      : mode === "artist-track"
      ? `${name} ${searchArtist}`
      : name).normalize("NFKC");
  const params = new URLSearchParams({
    media: "music",
    entity: "song",
    term,
    country,
  });
  const url = `https://itunes.apple.com/search?${params}`;

  const attempts = 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const resp = await fetch(url);
    if (resp.ok) {
      const json = await resp.json() as iTunesSearchResponse;
      return mode === "artist-album"
        ? findMatchingAlbum(properties, json)
        : findMatchingResult(properties, json);
    }
    console.error(
      "Failed to fetch from iTunes API: %s %s",
      resp.statusText,
      url,
    );
    await resp.body?.cancel();
    if (attempt < attempts) {
      await sleep(200);
    }
  }
}

// Search the artist and album, keeping only results whose album name matches
// exactly and whose artist contains the track's artist.
function findMatchingAlbum(
  properties: iTunesProperties,
  json: iTunesSearchResponse,
): iTunesSearchResult | undefined {
  const artist = normalizeTrackName(
    properties.albumArtist?.trim() || properties.artist,
  );
  const hits = json.results.filter(
    (r) =>
      albumMatches(properties, r) &&
      normalizeTrackName(r.artistName).includes(artist),
  );
  if (new Set(hits.map((r) => r.collectionId)).size !== 1) {
    return undefined;
  }
  return hits.find((r) => trackMatches(properties, r)) ?? albumResult(hits[0]);
}

// Song results' collectionViewUrl selects that song (?i=); drop it so the
// links open the album rather than a different track.
function albumResult(r: iTunesSearchResult): iTunesSearchResult {
  const url = new URL(r.collectionViewUrl);
  url.searchParams.delete("i");
  return { ...r, collectionViewUrl: url.href, trackViewUrl: url.href };
}

function findMatchingResult(
  properties: iTunesProperties,
  json: iTunesSearchResponse | undefined,
): iTunesSearchResult | undefined {
  if (!json || json.resultCount === 0) {
    return undefined;
  }
  return json.results.find(
    (r) => albumMatches(properties, r) && trackMatches(properties, r),
  );
}

function trackMatches(
  properties: iTunesProperties,
  result: iTunesSearchResult,
): boolean {
  return normalizeTrackName(result.trackName) ===
      normalizeTrackName(properties.name) &&
    durationMatches(properties, result);
}

function normalizeTrackName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function albumMatches(
  properties: iTunesProperties,
  result: iTunesSearchResult,
): boolean {
  const normalize = (name: string) =>
    normalizeTrackName(name).replace(/\s+-\s+(ep|single)$/, "");
  return normalize(properties.album) === normalize(result.collectionName);
}

// Cover and tribute albums can contain both the album and the track name
// (e.g. "MCP Performs the 1975: A Brief Inquiry Into Online Relationships");
// their tracks rarely have the same length as the playing one.
function durationMatches(
  { duration }: iTunesProperties,
  { trackTimeMillis }: iTunesSearchResult,
): boolean {
  if (!duration || !trackTimeMillis) {
    return true;
  }
  return Math.abs(trackTimeMillis / 1000 - duration) <= 5;
}

async function uploadedLocalArtworkUrl(
  appName: iTunesAppName,
): Promise<{ url: string; expiresAt: number } | undefined> {
  try {
    const localArtwork = await getAlbumArtwork(appName);
    if (!localArtwork) {
      return undefined;
    }
    return await litterboxUpload(localArtwork);
  } catch (err) {
    console.error("Failed to retrieve or upload local artwork:", err);
    return undefined;
  }
}

async function litterboxUpload(
  blob: Blob,
): Promise<{ url: string; expiresAt: number }> {
  const formData = new FormData();
  formData.append("reqtype", "fileupload");
  formData.append("time", "1h");
  formData.append(
    "fileToUpload",
    blob,
    `artwork.${blob.type.replace("image/", "")}`,
  );
  const response = await fetch(
    "https://litterbox.catbox.moe/resources/internals/api.php",
    {
      method: "POST",
      body: formData,
    },
  );
  if (!response.ok) {
    throw new Error(`Failed to upload to catbox.moe: ${response.statusText}`);
  }
  const url = await response.text();
  const expiresAt = Date.now() + 60 * 60 * 1000;
  return { url: url.trim(), expiresAt };
}

export interface TrackExtras {
  artworkUrl?: string;
  artistViewUrl?: string;
  collectionViewUrl?: string;
  trackViewUrl?: string;
  expiresAt?: number;
}

interface iTunesSearchResponse {
  resultCount: number;
  results: iTunesSearchResult[];
}

interface iTunesSearchResult {
  trackName: string;
  trackTimeMillis?: number;
  artistName: string;
  collectionId: number;
  collectionName: string;
  artworkUrl100: string;
  artistViewUrl: string;
  collectionViewUrl: string;
  trackViewUrl: string;
}
