import {
  ALARM_NAMES,
  HEAP_INJECT_ATTEMPTS_KEY,
  MAX_TABS_PER_MEMORY_CHECK,
  MEMORY_STALE_THRESHOLD_MS,
  POWER_MODE_CONFIG,
} from "../shared/constants.js";
import { t } from "../shared/i18n.js";
import { hasHostPermission } from "../shared/permissions.js";
import { getSettings } from "../shared/storage.js";
import { notifyAutoUnload } from "../shared/utils.js";
import { ensureFormCheckerInjected } from "./form-injector.js";
import { isPaused } from "./pause-manager.js";
import { getSnoozeData, isTabSnoozed } from "./snooze-manager.js";
import { ensureTabActivityLoaded, getLRUSortedTabs } from "./tab-tracker.js";
import { discardTab } from "./unload-manager.js";

let lastMemoryInfo = null;

// Initialize memory monitor and setup alarm
export async function initMemoryMonitor() {
  await setupMemoryCheckAlarm();
}

// Setup periodic memory check alarm based on settings. The alarm drives both the
// RAM threshold and the per-tab JS heap limit, so either one needs it.
export async function setupMemoryCheckAlarm() {
  await chrome.alarms.clear(ALARM_NAMES.MEMORY_CHECK);

  const settings = await getSettings();
  if (settings.memoryThresholdPercent > 0 || settings.perTabJsHeapThresholdMB > 0) {
    // Check every 30 seconds
    chrome.alarms.create(ALARM_NAMES.MEMORY_CHECK, {
      periodInMinutes: 0.5,
    });
  }
}

// Get current system memory info
export async function getMemoryInfo() {
  try {
    const info = await chrome.system.memory.getInfo();
    lastMemoryInfo = info;
    return info;
  } catch (error) {
    console.error("Failed to get memory info:", error);
    return null;
  }
}

// Get last cached memory info (for UI without API call)
export function getLastMemoryInfo() {
  return lastMemoryInfo;
}

// Calculate memory usage percentage
export function calculateMemoryUsagePercent(memoryInfo) {
  if (!memoryInfo) return 0;
  const used = memoryInfo.capacity - memoryInfo.availableCapacity;
  return Math.round((used / memoryInfo.capacity) * 100);
}

// Check memory and unload tabs if threshold exceeded
export async function checkMemoryAndUnload() {
  const settings = await getSettings();
  if (settings.memoryThresholdPercent <= 0) return 0;

  // Skip while globally paused (auto-discard only; manual paths bypass this).
  if (await isPaused()) return 0;

  // Skip if offline and setting enabled - tabs can't reload anyway
  if (settings.skipWhenOffline && !navigator.onLine) {
    return 0;
  }

  const memoryInfo = await getMemoryInfo();
  if (!memoryInfo) return 0;

  const usagePercent = calculateMemoryUsagePercent(memoryInfo);

  // Apply power mode offset to threshold
  const powerConfig = POWER_MODE_CONFIG[settings.powerMode] || POWER_MODE_CONFIG.normal;
  const effectiveThreshold = settings.memoryThresholdPercent + powerConfig.memoryThresholdOffset;

  if (usagePercent < effectiveThreshold) {
    return 0; // Under threshold
  }

  await ensureTabActivityLoaded();
  let unloadedCount = 0;

  // Load snooze data once before loop to avoid N+1 storage reads
  const snoozeData = await getSnoozeData();

  console.log(
    `[TabRest] MEMORY check: RAM ${usagePercent}% (threshold: ${effectiveThreshold}%), unloading up to ${MAX_TABS_PER_MEMORY_CHECK} tabs`,
  );

  // Unload the oldest tabs first. Take the order again for each tab: the user can
  // leave a tab while others unload, which makes it the most recent one.
  const checkedTabs = new Set();
  while (unloadedCount < MAX_TABS_PER_MEMORY_CHECK) {
    const tabId = getLRUSortedTabs().find((id) => !checkedTabs.has(id));
    if (tabId === undefined) break;
    checkedTabs.add(tabId);

    // Get tab info for snooze check and notification
    let tab = null;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      // Tab may not exist
      continue;
    }

    // Skip if tab or domain is snoozed (using preloaded data)
    if (await isTabSnoozed(tabId, tab.url, snoozeData)) continue;

    if (await discardTab(tabId, { settings, auto: true })) {
      unloadedCount++;
      // Notify if enabled
      if (settings.notifyOnAutoUnload && tab.title) {
        notifyAutoUnload(tab.title, "memory", t("notifyRamDetail", [`${usagePercent}%`]));
      }
    }
  }

  return unloadedCount;
}

// Per-tab memory tracking map: tabId -> { heapMB, lastUpdate }
const tabMemoryMap = new Map();

// Handle memory report from content script. The page can influence the
// value, so anything other than a finite, non-negative number is dropped.
export function reportTabMemory(tabId, heapMB) {
  if (!Number.isFinite(heapMB) || heapMB < 0) return;
  tabMemoryMap.set(tabId, {
    heapMB,
    lastUpdate: Date.now(),
  });
}

// Clean up memory entry when tab closes
export function removeTabMemory(tabId) {
  tabMemoryMap.delete(tabId);
}

// Get tab memory (returns null if stale or not available)
export function getTabMemory(tabId) {
  const data = tabMemoryMap.get(tabId);
  if (data && Date.now() - data.lastUpdate < MEMORY_STALE_THRESHOLD_MS) {
    return data.heapMB;
  }
  return null;
}

// Tabs the heap reporter was injected into, or failed to be: { tabId: { at, pageChanged } }.
// The per-check cap means a check may not reach every tab, so this decides whose turn
// is next. Loaded once per service worker start, so a restart does not begin again
// from the first tab.
let injectAttemptsPromise = null;

function loadInjectAttempts() {
  injectAttemptsPromise ??= chrome.storage.session
    .get(HEAP_INJECT_ATTEMPTS_KEY)
    .then((data) => data[HEAP_INJECT_ATTEMPTS_KEY] || {})
    .catch(() => ({}));
  return injectAttemptsPromise;
}

function saveInjectAttempts(attempts) {
  chrome.storage.session.set({ [HEAP_INJECT_ATTEMPTS_KEY]: attempts }).catch(() => {});
}

// The tab loaded a page, so an earlier failure to measure it says nothing any more
export async function recordTabPageChanged(tabId) {
  const attempts = await loadInjectAttempts();
  if (!attempts[tabId] || attempts[tabId].pageChanged) return;
  attempts[tabId].pageChanged = true;
  saveInjectAttempts(attempts);
}

// Pick the unmeasured tabs to inject into in this check. Tabs not tried on their
// current page come first, then the rest; in both groups the one that has waited
// longest is first. Tabs that cannot be measured, even ones that keep reloading,
// therefore never hold up a tab that has not had its turn on its page.
async function takeTabsToInject(unmeasuredTabs, openTabs) {
  if (unmeasuredTabs.length === 0) return [];
  const attempts = await loadInjectAttempts();

  const openIds = new Set(openTabs.map((tab) => String(tab.id)));
  for (const id of Object.keys(attempts)) {
    if (!openIds.has(id)) delete attempts[id];
  }

  const triedOnPage = (tab) => (attempts[tab.id] && !attempts[tab.id].pageChanged ? 1 : 0);
  const lastTried = (tab) => attempts[tab.id]?.at ?? 0;
  const picked = [...unmeasuredTabs]
    .sort((a, b) => triedOnPage(a) - triedOnPage(b) || lastTried(a) - lastTried(b))
    .slice(0, MAX_BOOTSTRAP_INJECTS_PER_TICK);

  const now = Date.now();
  for (const tab of picked) attempts[tab.id] = { at: now, pageChanged: false };
  saveInjectAttempts(attempts);
  return picked;
}

// Check individual tab memory and unload heavy tabs.
// Memory reports come from form-checker.js - when form protection is off but
// per-tab memory monitoring is on, we still need the script injected so the
// 30s reporter loop fires. Bootstrap it here on tabs missing memory data.
export async function checkPerTabMemory() {
  const settings = await getSettings();
  if (settings.perTabJsHeapThresholdMB <= 0) return 0;

  // Skip while globally paused (auto-discard only; manual paths bypass this).
  if (await isPaused()) return 0;

  // Skip if offline and setting enabled - tabs can't reload anyway
  if (settings.skipWhenOffline && !navigator.onLine) {
    return 0;
  }

  const tabs = await chrome.tabs.query({});
  let unloadedCount = 0;

  const canInject = await hasHostPermission();
  // Load snooze data once before loop to avoid N+1 storage reads
  const snoozeData = await getSnoozeData();

  const unmeasuredTabs = [];
  const otherTabs = [];

  for (const tab of tabs) {
    if (tab.active || tab.discarded || tab.status === "unloaded") continue;

    // Skip if tab or domain is snoozed
    if (await isTabSnoozed(tab.id, tab.url, snoozeData)) continue;

    if (getTabMemory(tab.id) === null && canInject && tab.url?.startsWith("http")) {
      unmeasuredTabs.push(tab);
    } else {
      otherTabs.push(tab);
    }
  }

  // Inject before unloading, which can take seconds per tab
  for (const tab of await takeTabsToInject(unmeasuredTabs, tabs)) {
    ensureFormCheckerInjected(tab.id, tab.url);
  }

  for (const tab of otherTabs) {
    // Read the heap only now: it can have dropped while earlier tabs unloaded
    const heapMB = getTabMemory(tab.id);
    if (heapMB && heapMB > settings.perTabJsHeapThresholdMB) {
      if (await discardTab(tab.id, { settings, auto: true })) {
        unloadedCount++;
      }
    }
  }

  return unloadedCount;
}

// Cap bootstrap injections per tick to avoid thundering-herd executeScript
// on session restore with many tabs missing memory data.
const MAX_BOOTSTRAP_INJECTS_PER_TICK = 5;

// Re-export formatBytes from shared utils for backwards compatibility
export { formatBytes } from "../shared/utils.js";
