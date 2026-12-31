// Keeps the per-page state restored after a discarded tab reloads: scroll
// positions and YouTube playback times. Content scripts only report values and
// ask for their own tab's entry; storage stays with the service worker, so a
// compromised page cannot read or rewrite another site's entries.

import {
  SCROLL_MAX_ENTRIES,
  SCROLL_POSITIONS_KEY,
  YOUTUBE_TIMESTAMP_MAX_AGE_MS,
  YOUTUBE_TIMESTAMPS_KEY,
} from "../shared/constants.js";
import { createWriteQueue } from "../shared/write-queue.js";

const isNonNegative = (n) => Number.isFinite(n) && n >= 0;
const VIDEO_ID_RE = /^[\w-]{1,64}$/;

/**
 * The YouTube video id of a watch-page URL, or null.
 * @param {string} url
 */
export function youTubeVideoId(url) {
  try {
    const id = new URL(url).searchParams.get("v");
    return id && VIDEO_ID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

const scrollWrites = createWriteQueue();

// Change the stored positions; nothing is written when mutate returns false
function updateScrollPositions(mutate) {
  return scrollWrites.run(async () => {
    const data = await chrome.storage.local.get(SCROLL_POSITIONS_KEY);
    const positions = data[SCROLL_POSITIONS_KEY] || {};
    if (mutate(positions)) await chrome.storage.local.set({ [SCROLL_POSITIONS_KEY]: positions });
  });
}

/**
 * Save the scroll position a tab reported before it is discarded.
 * @param {number} tabId
 * @param {string} url - the tab URL as the browser reports it
 * @param {{x: number, y: number}} position - reported by the page, so validated
 */
export async function saveScrollPosition(tabId, url, position) {
  if (!url || !isNonNegative(position?.x) || !isNonNegative(position?.y)) return;
  await updateScrollPositions((positions) => {
    positions[tabId] = { x: position.x, y: position.y, url, savedAt: Date.now() };

    const keys = Object.keys(positions);
    if (keys.length > SCROLL_MAX_ENTRIES) {
      keys.sort((a, b) => positions[a].savedAt - positions[b].savedAt);
      for (const k of keys.slice(0, keys.length - SCROLL_MAX_ENTRIES)) delete positions[k];
    }
    return true;
  });
}

/**
 * Move a tab's scroll position to the id Chrome gave the tab when it was replaced.
 * @param {number} newId
 * @param {number} oldId
 */
export async function moveScrollPosition(newId, oldId) {
  await updateScrollPositions((positions) => {
    if (!positions[oldId]) return false;
    positions[newId] = positions[oldId];
    delete positions[oldId];
    return true;
  });
}

/**
 * Forget the scroll position of a closed tab.
 * @param {number} tabId
 */
export async function removeScrollPosition(tabId) {
  await updateScrollPositions((positions) => {
    if (!positions[tabId]) return false;
    delete positions[tabId];
    return true;
  });
}

/**
 * Remove entries no open tab can use any more: they hold the URL of a page the
 * user closed or left.
 */
export async function cleanupStaleScrollPositions() {
  // Query before joining the queue. A tab replaced before the answer then has
  // its move queued ahead of this cleanup; one replaced later is still listed
  // under its old id. Entries saved while waiting are newer than the answer.
  const queriedAt = Date.now();
  const tabs = await chrome.tabs.query({});
  const urls = new Map(tabs.map((tab) => [String(tab.id), tab.url]));
  await updateScrollPositions((positions) => {
    const stale = Object.keys(positions).filter(
      (id) => urls.get(id) !== positions[id].url && !(positions[id].savedAt >= queriedAt),
    );
    for (const id of stale) delete positions[id];
    return stale.length > 0;
  });
}

/**
 * Return and remove the saved scroll position of a tab, when it was saved for
 * the same URL the tab shows now.
 * @param {number} tabId
 * @param {string} url - sender.url, filled in by the browser
 * @returns {Promise<{x: number, y: number}|null>}
 */
export async function takeScrollPosition(tabId, url) {
  let taken = null;
  await updateScrollPositions((positions) => {
    const saved = positions[tabId];
    if (!saved || !url || saved.url !== url) return false;
    delete positions[tabId];
    taken = { x: saved.x, y: saved.y };
    return true;
  });
  return taken;
}

// Also false for an entry without a usable save time
const isRecentPlayback = (saved, now) => now - saved?.savedAt <= YOUTUBE_TIMESTAMP_MAX_AGE_MS;

const youTubeWrites = createWriteQueue();

// Change the stored playback times; nothing is written when mutate returns false
function updateYouTubeTimestamps(mutate) {
  return youTubeWrites.run(async () => {
    const data = await chrome.storage.local.get(YOUTUBE_TIMESTAMPS_KEY);
    const timestamps = data[YOUTUBE_TIMESTAMPS_KEY] || {};
    if (mutate(timestamps))
      await chrome.storage.local.set({ [YOUTUBE_TIMESTAMPS_KEY]: timestamps });
  });
}

/**
 * Save the playback time a YouTube tab reported before it is discarded.
 * @param {string} url - the tab URL as the browser reports it
 * @param {{timestamp: number, duration: number}} playback - reported by the page
 */
export async function saveYouTubeTimestamp(url, playback) {
  const videoId = youTubeVideoId(url);
  const { timestamp, duration } = playback || {};
  if (!videoId || !isNonNegative(timestamp) || !isNonNegative(duration)) return;

  await updateYouTubeTimestamps((timestamps) => {
    const now = Date.now();
    for (const [key, val] of Object.entries(timestamps)) {
      if (!isRecentPlayback(val, now)) delete timestamps[key];
    }
    timestamps[videoId] = { timestamp, duration, savedAt: now };
    return true;
  });
}

/**
 * Return and remove the saved playback time of the video a tab shows. One past
 * the max age is removed without being returned.
 * @param {string} url - sender.url, filled in by the browser
 * @returns {Promise<{timestamp: number, duration: number}|null>}
 */
export async function takeYouTubeTimestamp(url) {
  const videoId = youTubeVideoId(url);
  if (!videoId) return null;
  let taken = null;
  await updateYouTubeTimestamps((timestamps) => {
    const saved = timestamps[videoId];
    if (!saved) return false;
    delete timestamps[videoId];
    if (isRecentPlayback(saved, Date.now())) {
      taken = { timestamp: saved.timestamp, duration: saved.duration };
    }
    return true;
  });
  return taken;
}
