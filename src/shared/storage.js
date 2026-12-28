import { SETTINGS_DEFAULTS, STORAGE_KEYS } from "./constants.js";

// Settings cache to avoid repeated storage reads
let settingsCache = null;
// Bumped on every invalidation so a read that started earlier cannot refill the cache
let cacheEpoch = 0;

// Initialize cache invalidation listener
if (typeof chrome !== "undefined" && chrome.storage) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[STORAGE_KEYS.SETTINGS]) {
      settingsCache = null;
      cacheEpoch++;
    }
  });
}

// Read settings from storage with defaults merged. A change made in another context
// reaches the cache only with its onChanged event, so read this before saving.
export async function readStoredSettings() {
  const result = await chrome.storage.sync.get(STORAGE_KEYS.SETTINGS);
  return { ...SETTINGS_DEFAULTS, ...result[STORAGE_KEYS.SETTINGS] };
}

// Get settings with defaults merged (cached, invalidated on change)
export async function getSettings() {
  if (settingsCache) return settingsCache;
  const epoch = cacheEpoch;
  const settings = await readStoredSettings();
  // Settings changed while this read was in flight: return it, but don't cache stale data
  if (epoch === cacheEpoch) settingsCache = settings;
  return settings;
}

// Save settings to sync storage
export async function saveSettings(settings) {
  // Invalidate cache immediately to ensure consistency
  settingsCache = null;
  cacheEpoch++;
  await chrome.storage.sync.set({ [STORAGE_KEYS.SETTINGS]: settings });
}

/**
 * Restrict extension storage to the extension's own contexts, so content
 * scripts (which share a renderer with the page) cannot read or write sessions
 * and settings. An area that does not support it keeps its default access.
 */
export async function restrictStorageToTrustedContexts() {
  for (const area of [chrome.storage.local, chrome.storage.sync]) {
    try {
      await area.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
    } catch (e) {
      console.warn("[Storage] setAccessLevel failed:", e);
    }
  }
}

// Get tab activity timestamps from local storage
export async function getTabActivity() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.TAB_ACTIVITY);
  return result[STORAGE_KEYS.TAB_ACTIVITY] || {};
}

// Get the last known active tab of each window from local storage
export async function getActiveTabs() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.ACTIVE_TABS);
  return result[STORAGE_KEYS.ACTIVE_TABS] || {};
}

// Save tab activity and the active tab of each window to local storage
export async function saveTabActivity(activity, activeTabs) {
  await chrome.storage.local.set({
    [STORAGE_KEYS.TAB_ACTIVITY]: activity,
    [STORAGE_KEYS.ACTIVE_TABS]: activeTabs,
  });
}
