import { ALARM_NAMES, POWER_MODE_CONFIG } from "../shared/constants.js";
import { formatUnit, t } from "../shared/i18n.js";
import { getActiveTabs, getSettings, getTabActivity, saveTabActivity } from "../shared/storage.js";
import { notifyAutoUnload } from "../shared/utils.js";
import { isPaused } from "./pause-manager.js";
import { getSnoozeData, isTabSnoozed } from "./snooze-manager.js";
import { discardTab, isUrlBlacklisted, isUrlWhitelisted } from "./unload-manager.js";

// In-memory cache of tab activity: { tabId: timestamp }. The time is when the user
// left the tab, or when it was first seen or loaded again after an unload if that
// is later. The active tab has the time it was entered, replaced on leaving it.
const tabActivity = {};
// Active tab of each window: { windowId: tabId }. Chrome reports only the tab being
// entered, so this is how the tab being left is known. Stored with the activity,
// because the switch itself can be what wakes the worker.
const activeTabs = {};
let saveTimeout = null;
let loadPromise = null;
let loaded = false;
// Changes made before the load finished, applied in order on top of the stored state
const changesBeforeLoad = [];

// Load persisted activity once per service worker start. Chrome can wake the
// worker for any event without firing onStartup/onInstalled, so everything that
// reads or saves the maps must await this first.
export function ensureTabActivityLoaded() {
  loadPromise ??= Promise.all([getTabActivity(), getActiveTabs()])
    .then(([storedActivity, storedActiveTabs]) => {
      Object.assign(tabActivity, storedActivity);
      Object.assign(activeTabs, storedActiveTabs);
      loaded = true;
      for (const change of changesBeforeLoad) change();
      changesBeforeLoad.length = 0;
    })
    .catch((error) => {
      loadPromise = null; // Let the next caller retry
      throw error;
    });
  return loadPromise;
}

// Initialize tab tracker - load persisted data and setup alarm
export async function initTabTracker() {
  await ensureTabActivityLoaded();
  await setupTabCheckAlarm();
}

// Setup periodic check alarm based on settings
export async function setupTabCheckAlarm() {
  await chrome.alarms.clear(ALARM_NAMES.TAB_CHECK);

  const settings = await getSettings();
  if (settings.unloadDelayMinutes > 0) {
    // Check every minute
    chrome.alarms.create(ALARM_NAMES.TAB_CHECK, {
      periodInMinutes: 1,
    });
  }
}

// The user switched to a tab: the inactivity time of the tab they left starts now
export function recordTabActivated(tabId, windowId) {
  const now = Date.now();
  changeActivity(() => {
    setActiveTab(windowId, tabId, now);
    tabActivity[tabId] = now;
  });
}

// A tab was moved out of a window. If it was the active one, the user left it: it
// can land in the background of another window with no onActivated for this one.
export function recordTabDetached(tabId, windowId) {
  const now = Date.now();
  changeActivity(() => {
    if (activeTabs[windowId] !== tabId) return;
    tabActivity[tabId] = now;
    delete activeTabs[windowId];
  });
}

// Start the time of a tab not seen before. Loading a page in a known tab is not
// use of that tab, so it keeps its time.
export function recordTabLoaded(tabId) {
  const now = Date.now();
  changeActivity(() => {
    tabActivity[tabId] ??= now;
  });
}

// An unloaded tab was loaded again, for example with Reload in its context menu.
// Its old time is past the delay, so keeping it would unload the tab right away.
export function recordTabRestored(tabId) {
  const now = Date.now();
  changeActivity(() => {
    tabActivity[tabId] = now;
  });
}

// Remove activity entry when tab is closed
export function removeTabActivity(tabId) {
  changeActivity(() => {
    delete tabActivity[tabId];
    for (const [windowId, activeId] of Object.entries(activeTabs)) {
      if (activeId === tabId) delete activeTabs[windowId];
    }
  });
}

// Move the activity entry to the id Chrome gave the tab when it was replaced
export function moveTabActivity(newId, oldId) {
  changeActivity(() => {
    for (const [windowId, activeId] of Object.entries(activeTabs)) {
      if (activeId === oldId) activeTabs[windowId] = newId;
    }
    if (!(oldId in tabActivity)) return;
    tabActivity[newId] = Math.max(tabActivity[oldId], tabActivity[newId] ?? 0);
    delete tabActivity[oldId];
  });
}

function setActiveTab(windowId, tabId, now) {
  const leftId = activeTabs[windowId];
  // A closed tab has no entry anymore and must not get a new one
  if (leftId !== tabId && leftId in tabActivity) tabActivity[leftId] = now;
  activeTabs[windowId] = tabId;
}

function changeActivity(change) {
  if (loaded) change();
  else changesBeforeLoad.push(change);
  debouncedSave();
}

// Get copy of activity map (for debugging/UI)
export function getTabActivityMap() {
  return { ...tabActivity };
}

// Get tabs sorted by LRU (oldest first)
export function getLRUSortedTabs() {
  return Object.entries(tabActivity)
    .sort(([, a], [, b]) => a - b)
    .map(([tabId]) => Number.parseInt(tabId, 10));
}

// Minutes a tab may stay inactive before it is unloaded, with the power mode applied
export function getEffectiveDelayMinutes(settings) {
  const powerConfig = POWER_MODE_CONFIG[settings.powerMode] || POWER_MODE_CONFIG.normal;
  return settings.unloadDelayMinutes * powerConfig.delayMultiplier;
}

// Check and unload tabs that exceeded the inactivity delay
export async function checkAndUnloadInactiveTabs() {
  const settings = await getSettings();
  if (settings.unloadDelayMinutes <= 0) return 0;

  // Skip while globally paused (sits beside the other auto-discard skip guards
  // so any future trigger routed through here inherits it; manual discards
  // bypass this function entirely).
  if (await isPaused()) return 0;

  // Skip if offline and setting enabled - avoid discarding tabs that can't reload
  if (settings.skipWhenOffline && !navigator.onLine) {
    return 0;
  }

  // Skip if user is active and idle-only mode is enabled
  if (settings.onlyDiscardWhenIdle) {
    try {
      const idleSeconds = settings.idleThresholdMinutes * 60;
      const state = await chrome.idle.queryState(idleSeconds);
      if (state === "active") {
        return 0; // User is active, skip discarding
      }
    } catch {
      // Idle API not available, proceed without idle check
    }
  }

  const effectiveDelay = getEffectiveDelayMinutes(settings);
  const cutoffTime = Date.now() - effectiveDelay * 60 * 1000;
  const tabs = await chrome.tabs.query({});

  // Build Map for O(1) lookup instead of O(n) find per iteration
  const tabMap = new Map(tabs.map((t) => [t.id, t]));

  // Skip if not enough inactive tabs
  if (settings.minTabsBeforeAutoDiscard > 0) {
    const eligibleCount = tabs.filter(
      (t) => !t.active && !t.discarded && t.status !== "unloaded",
    ).length;
    if (eligibleCount <= settings.minTabsBeforeAutoDiscard) {
      return 0;
    }
  }

  // Load snooze data once before loop to avoid N+1 storage reads
  const snoozeData = await getSnoozeData();

  await ensureTabActivityLoaded();

  let unloadedCount = 0;

  for (const tabIdStr of Object.keys(tabActivity)) {
    const tabId = Number.parseInt(tabIdStr, 10);
    // Read here, not before the loop: the user can leave a tab while others unload
    const lastActive = tabActivity[tabId];
    if (lastActive === undefined) continue;

    // Verify tab still exists and is eligible (O(1) lookup)
    const tab = tabMap.get(tabId);
    if (!tab || tab.active || tab.discarded) continue;

    // Whitelist wins over blacklist - skip entirely (matches discardTab gate)
    if (isUrlWhitelisted(tab.url, settings)) continue;

    // Blacklisted tabs: unload immediately regardless of activity time
    const blacklisted = isUrlBlacklisted(tab.url, settings);

    // Skip if recently active (unless blacklisted)
    if (!blacklisted && lastActive > cutoffTime) continue;

    // Skip if tab or domain is snoozed (using preloaded data)
    if (await isTabSnoozed(tabId, tab.url, snoozeData)) continue;

    const inactiveMinutes = Math.round((Date.now() - lastActive) / 60000);
    console.log(
      `[TabRest] TIMER unload: ${tab.url}, inactive ${inactiveMinutes}min (threshold: ${effectiveDelay}min)`,
    );

    if (await discardTab(tabId, { settings, auto: true })) {
      unloadedCount++;
      // Notify if enabled
      if (settings.notifyOnAutoUnload) {
        const inactiveTime = formatUnit(inactiveMinutes, "minute");
        notifyAutoUnload(tab.title, "timer", t("notifyTimerDetail", [inactiveTime]));
      }
    }
  }

  return unloadedCount;
}

// Debounced save to prevent excessive writes
function debouncedSave() {
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(async () => {
    try {
      // Saving before the load would replace every stored time with a partial map
      await ensureTabActivityLoaded();
      await saveTabActivity(tabActivity, activeTabs);
    } catch (error) {
      console.warn("[TabRest] Saving tab activity failed:", error);
    }
  }, 1000);
}

// Clean up activity entries for tabs that no longer exist. Queries the tabs
// itself: with an older list, a tab replaced since then would look closed.
export async function cleanupStaleActivity() {
  const tabs = await chrome.tabs.query({});
  const validTabIds = new Set(tabs.map((t) => t.id));

  let cleaned = 0;
  for (const tabIdStr of Object.keys(tabActivity)) {
    const tabId = Number.parseInt(tabIdStr, 10);
    if (!validTabIds.has(tabId)) {
      delete tabActivity[tabId];
      cleaned++;
    }
  }
  for (const [windowId, tabId] of Object.entries(activeTabs)) {
    if (!validTabIds.has(tabId)) {
      delete activeTabs[windowId];
      cleaned++;
    }
  }

  if (cleaned > 0) {
    await saveTabActivity(tabActivity, activeTabs);
  }
}

// Initialize activity and the active tab of each window for all existing tabs
export async function syncAllTabs() {
  const tabs = await chrome.tabs.query({});
  const now = Date.now();

  for (const tab of tabs) {
    if (tab.active) setActiveTab(tab.windowId, tab.id, now);
    // Restored by Chrome but never loaded: nothing to unload, its time starts when it loads
    if (tab.status === "unloaded" && !tab.active) {
      delete tabActivity[tab.id];
      continue;
    }
    if (!tabActivity[tab.id]) {
      // New tab: active tabs get current time, others start 1 min old
      tabActivity[tab.id] = tab.active ? now : now - 60000;
    }
  }

  await saveTabActivity(tabActivity, activeTabs);
}
