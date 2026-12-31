import {
  ALARM_NAMES,
  CONSENT_RESET_MIGRATION_KEY,
  FORM_CHECK_TIMEOUT_MS,
  REPORTER_COMMANDS,
} from "../shared/constants.js";
import {
  captureError,
  captureMessage,
  initErrorReporter,
  isReporterConfigChange,
  reportBug,
  resetErrorReporter,
  takeContentErrorBudget,
} from "../shared/error-reporter.js";
import { t } from "../shared/i18n.js";
import { HOST_PERM_DEPENDENT_FLAGS, hasHostPermission } from "../shared/permissions.js";
import { getSettings, restrictStorageToTrustedContexts, saveSettings } from "../shared/storage.js";
import {
  createTabSafe,
  isMinorOrMajorBump,
  isValidDomainOrIp,
  notifyUnloadBlocked,
  queryCurrentWindowTabs,
  unwrapHostname,
} from "../shared/utils.js";
import { clearInjectedTab, ensureFormCheckerInjected } from "./form-injector.js";
import {
  clearAllFormModified,
  clearFormModified,
  isFormModified,
  markFormModified,
} from "./form-modified-store.js";
import {
  checkMemoryAndUnload,
  checkPerTabMemory,
  getMemoryInfo,
  initMemoryMonitor,
  recordTabPageChanged,
  removeTabMemory,
  reportTabMemory,
  setupMemoryCheckAlarm,
} from "./memory-monitor.js";
import { isExtensionPageSender, MESSAGE_ROUTES, resolveMessageRoute } from "./message-route.js";
import {
  cleanupStaleScrollPositions,
  moveScrollPosition,
  removeScrollPosition,
  takeScrollPosition,
  takeYouTubeTimestamp,
} from "./page-state-store.js";
import {
  cleanupExpiredPause,
  clearPause,
  getPauseInfo,
  isPaused,
  setPause,
} from "./pause-manager.js";
import {
  deleteSession,
  getSessions,
  importSessions,
  restoreSession,
  saveSession,
} from "./session-manager.js";
import {
  cancelDomainSnooze,
  cancelTabSnooze,
  cleanupExpiredSnooze,
  getActiveSnoozes,
  getSnoozeData,
  getTabSnoozeInfo,
  moveTabSnooze,
  snoozeDomain,
  snoozeTab,
} from "./snooze-manager.js";
import { getStats, initStats, resetStats } from "./stats-collector.js";
import {
  checkAndUnloadInactiveTabs,
  cleanupStaleActivity,
  ensureTabActivityLoaded,
  getEffectiveDelayMinutes,
  getTabActivityMap,
  initTabTracker,
  moveTabActivity,
  recordTabActivated,
  recordTabDetached,
  recordTabLoaded,
  recordTabRestored,
  removeTabActivity,
  setupTabCheckAlarm,
  syncAllTabs,
} from "./tab-tracker.js";
import {
  clearLeftoverFaviconRing,
  closeDuplicateTabs,
  discardAllTabsOnStartup,
  discardCurrentTab,
  discardOtherTabs,
  discardTab,
  discardTabGroup,
  discardTabsToLeft,
  discardTabsToRight,
  isUrlWhitelisted,
} from "./unload-manager.js";

// MV3 service workers can be killed and re-awoken by events (messages, alarms)
// without firing onStartup/onInstalled. Kick init off on every script load so a
// cold-wake message handler still has parsedDsn ready. initErrorReporter is
// idempotent - subsequent calls return early.
initErrorReporter().catch((e) => console.error("[ErrorReporter] eager init failed:", e));

// Content scripts reach storage only through the routes below, never directly
restrictStorageToTrustedContexts();

// Unload Current from the shortcut, menus and toolbar icon. The popup shows its
// own toast from the returned reason instead.
async function unloadCurrentTabOrNotify(windowId) {
  const { reason, title } = await discardCurrentTab(windowId);
  if (reason) notifyUnloadBlocked(title, reason);
}

// Side-panel mode takes precedence over toolbarClickAction.
async function configureToolbarAction() {
  const settings = await getSettings();
  // Native auto-open: sidePanel.open() loses its user-gesture token after awaiting settings.
  const useSidePanel = settings.useSidePanel && Boolean(chrome.sidePanel);
  if (useSidePanel || settings.toolbarClickAction !== "popup") {
    chrome.action.setPopup({ popup: "" });
  } else {
    chrome.action.setPopup({ popup: "src/popup/popup.html" });
  }
  if (chrome.sidePanel) {
    try {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: useSidePanel });
    } catch {}
  }
}

// Toolbar click (only fires when popup is empty AND side-panel auto-open is off).
chrome.action.onClicked.addListener(async (tab) => {
  const settings = await getSettings();
  if (settings.useSidePanel) return;
  switch (settings.toolbarClickAction) {
    case "discard-current":
      await unloadCurrentTabOrNotify(tab?.windowId);
      break;
    case "discard-others":
      await discardOtherTabs(tab?.windowId);
      break;
  }
  updateBadge();
});

async function initCore() {
  await Promise.all([initErrorReporter(), initTabTracker(), initMemoryMonitor(), initStats()]);
  await Promise.all([
    syncAllTabs(),
    configureToolbarAction(),
    setupSnoozeCleanupAlarm(),
    cleanupStaleScrollPositions().catch((e) =>
      console.warn("[TabRest] Cleaning scroll positions failed:", e),
    ),
  ]);
}

// Browser startup - initialize trackers and auto-unload
chrome.runtime.onStartup.addListener(async () => {
  await initCore();
  await Promise.all([
    cleanupStaleActivity(),
    syncHostPermissionState(false),
    clearAllFormModified(),
  ]);
  // discardAllTabsOnStartup internally skips while globally paused.
  await discardAllTabsOnStartup();
  updateBadge();
});

// Extension installed/updated
chrome.runtime.onInstalled.addListener(async (details) => {
  // CWS/AMO compliance: no remote telemetry without explicit consent. Reset
  // enableErrorReporting once per profile during the v0.0.5 -> v0.1.0 rollout
  // (when remote transport first ships). The migration flag prevents future
  // updates from silently clobbering a user's deliberate opt-in.
  if (details.reason === "install" || details.reason === "update") {
    const flag = await chrome.storage.local.get(CONSENT_RESET_MIGRATION_KEY);
    if (!flag[CONSENT_RESET_MIGRATION_KEY]) {
      const current = await getSettings();
      await saveSettings({ ...current, enableErrorReporting: false });
      await chrome.storage.local.set({ [CONSENT_RESET_MIGRATION_KEY]: true });
    }
  }

  await initCore();
  setupContextMenus();
  updateBadge();

  // Open engagement pages
  const currentVersion = chrome.runtime.getManifest().version;

  if (details.reason === "install") {
    // First install - show onboarding, store version to track future bumps
    await chrome.storage.local.set({ tabrest_lastVersion: currentVersion });
    await createTabSafe({ url: "src/pages/onboarding.html" });
  } else if (details.reason === "update") {
    const stored = await chrome.storage.local.get("tabrest_lastVersion");
    const prevVersion = details.previousVersion || stored.tabrest_lastVersion;

    if (prevVersion && isMinorOrMajorBump(prevVersion, currentVersion)) {
      await createTabSafe({ url: "https://tabrest.ohnice.app/changelog" });
    }
    await chrome.storage.local.set({ tabrest_lastVersion: currentVersion });
  }

  // Migrate users moving to optional_host_permissions: if any host-permission-
  // dependent toggle was on but Chrome dropped the implicit grant, force-disable
  // and queue recovery banner.
  await syncHostPermissionState(details.reason === "update");
});

async function syncHostPermissionState(showBannerIfChanged) {
  if (await hasHostPermission()) return;
  const settings = await getSettings();
  const reset = HOST_PERM_DEPENDENT_FLAGS.filter((key) => settings[key]);
  if (reset.length === 0) return;
  for (const key of reset) settings[key] = false;
  await saveSettings(settings);
  if (showBannerIfChanged) {
    await chrome.storage.local.set({ pendingHostPermBanner: reset });
  }
}

// Add current site to whitelist
async function addCurrentSiteToWhitelist(windowId) {
  const [tab] = await queryCurrentWindowTabs({ active: true }, windowId);
  if (!tab?.url) return;

  try {
    const url = new URL(tab.url);
    const hostname = unwrapHostname(url.hostname).replace(/^www\./, "");
    if (!isValidDomainOrIp(hostname)) return;

    const settings = await getSettings();
    if (!settings.whitelist.includes(hostname)) {
      settings.whitelist.push(hostname);
      await saveSettings(settings);
    }
  } catch {
    // Ignore invalid URLs
  }
}

// Setup context menus. Titles reuse the existing localized i18n keys so the
// menu follows the browser UI language (chrome.i18n falls back to English when
// a key is missing). The second arg to menuTitle is that English fallback.
function menuTitle(key, fallback) {
  return chrome.i18n.getMessage(key) || fallback;
}

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "unload-tab",
      title: menuTitle("unloadCurrent", "Unload This Tab"),
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "unload-others",
      title: menuTitle("unloadOthers", "Unload Other Tabs"),
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "separator-1",
      type: "separator",
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "unload-right",
      title: menuTitle("unloadRight", "Unload Tabs to the Right"),
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "unload-left",
      title: menuTitle("unloadLeft", "Unload Tabs to the Left"),
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "separator-2",
      type: "separator",
      contexts: ["page"],
    });
    // Snooze context menus
    chrome.contextMenus.create({
      id: "snooze-tab-30",
      title: menuTitle("snoozeTab30", "Snooze Tab (30 min)"),
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "snooze-tab-60",
      title: menuTitle("snoozeTab60", "Snooze Tab (1 hour)"),
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "snooze-domain-60",
      title: menuTitle("snoozeDomain60", "Snooze Site (1 hour)"),
      contexts: ["page"],
    });

    // Open link in suspended tab
    chrome.contextMenus.create({
      id: "open-link-suspended",
      title: menuTitle("openLinkSuspended", "Open Link in Suspended Tab"),
      contexts: ["link"],
    });

    // Toolbar icon (action) context menu
    chrome.contextMenus.create({
      id: "action-unload-current",
      title: menuTitle("unloadCurrent", "Unload Current Tab"),
      contexts: ["action"],
    });
    chrome.contextMenus.create({
      id: "action-unload-others",
      title: menuTitle("unloadOthers", "Unload Other Tabs"),
      contexts: ["action"],
    });
    chrome.contextMenus.create({
      id: "action-never-unload-site",
      title: menuTitle("neverUnloadSite", "Never Unload This Site"),
      contexts: ["action"],
    });
  });
}

// Context menu click handler
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  switch (info.menuItemId) {
    case "unload-tab":
      if (tab?.id) {
        if (tab.active) {
          await unloadCurrentTabOrNotify(tab.windowId);
        } else {
          await discardTab(tab.id);
        }
      }
      break;
    case "unload-others":
      await discardOtherTabs(tab?.windowId);
      break;
    case "unload-right":
      await discardTabsToRight(tab?.windowId);
      break;
    case "unload-left":
      await discardTabsToLeft(tab?.windowId);
      break;
    // Snooze handlers
    case "snooze-tab-30":
      if (tab?.id) await snoozeTab(tab.id, 30);
      break;
    case "snooze-tab-60":
      if (tab?.id) await snoozeTab(tab.id, 60);
      break;
    case "snooze-domain-60":
      if (tab?.url) {
        try {
          const hostname = new URL(tab.url).hostname;
          await snoozeDomain(hostname, 60);
        } catch {
          // Invalid URL
        }
      }
      break;
    // Open link in suspended tab
    case "open-link-suspended":
      if (info.linkUrl) {
        await openLinkSuspended(info.linkUrl, tab?.windowId);
      }
      break;
    // Action (toolbar icon) menu handlers
    case "action-unload-current":
      await unloadCurrentTabOrNotify(tab?.windowId);
      break;
    case "action-unload-others":
      await discardOtherTabs(tab?.windowId);
      break;
    case "action-never-unload-site":
      await addCurrentSiteToWhitelist(tab?.windowId);
      break;
  }
  updateBadge();
});

// Keyboard shortcuts handler
chrome.commands.onCommand.addListener(async (command, tab) => {
  switch (command) {
    case "unload-current":
      await unloadCurrentTabOrNotify(tab?.windowId);
      break;
    case "unload-others":
      await discardOtherTabs(tab?.windowId);
      break;
    case "unload-right":
      await discardTabsToRight(tab?.windowId);
      break;
    case "unload-left":
      await discardTabsToLeft(tab?.windowId);
      break;
  }
  updateBadge();
});

// Tab activated - start the inactivity time of the tab the user left
chrome.tabs.onActivated.addListener((activeInfo) => {
  recordTabActivated(activeInfo.tabId, activeInfo.windowId);
});

// Tab moved out of a window - it may have been the active tab there
chrome.tabs.onDetached.addListener((tabId, detachInfo) => {
  recordTabDetached(tabId, detachInfo.oldWindowId);
});

// Tab updated (navigation complete) - track new tabs and update badge
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.discarded === false) {
    // Only for a tab that was unloaded; a page reloading itself does not set this
    recordTabRestored(tabId);
  } else if (changeInfo.status === "complete" || changeInfo.url) {
    recordTabLoaded(tabId);
  }
  if (changeInfo.status === "loading" || changeInfo.discarded === true) {
    // Page navigating or Chrome dropped the tab - injected form-checker is
    // gone; force re-inject next check.
    clearInjectedTab(tabId);
  }
  // "complete" as well: a check during the load can still reach the old page
  if (changeInfo.status || changeInfo.url) {
    recordTabPageChanged(tabId);
  }
  if (changeInfo.discarded !== undefined) {
    updateBadge();
  }
  // Eagerly inject form-checker on page load so its input listener registers
  // before the user types. Otherwise edits to contenteditable editors (e.g.
  // GitHub's issue body) made prior to the first popup open go undetected.
  if (changeInfo.status === "complete" && tab?.url?.startsWith("http")) {
    eagerInjectFormChecker(tabId, tab.url);
    clearLeftoverFaviconRing(tab);
  }
});

async function eagerInjectFormChecker(tabId, tabUrl) {
  const settings = await getSettings();
  if (!settings.protectFormTabs) return;
  await ensureFormCheckerInjected(tabId, tabUrl);
}

// State of the document a tab showed; meaningless once that document is gone
function forgetTabDocument(tabId) {
  removeTabMemory(tabId);
  clearInjectedTab(tabId);
  clearFormModified(tabId).catch(() => {});
}

// Tab removed - clean up its entries and update badge
chrome.tabs.onRemoved.addListener((tabId) => {
  removeTabActivity(tabId);
  removeScrollPosition(tabId).catch(() => {});
  forgetTabDocument(tabId);
  updateBadge();
});

// Unloading a tab can give it a new id. Chrome reports that here and does not
// fire onRemoved for the old id, so move what belongs to the tab itself.
chrome.tabs.onReplaced.addListener((newId, oldId) => {
  moveTabActivity(newId, oldId);
  moveTabSnooze(newId, oldId).catch((e) => console.warn("[TabRest] Moving snooze failed:", e));
  moveScrollPosition(newId, oldId).catch(() => {});
  forgetTabDocument(oldId);
});

// Alarm handler for periodic checks
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAMES.TAB_CHECK) {
    // Pause gating lives inside the check functions (beside skipWhenOffline).
    const count = await checkAndUnloadInactiveTabs();
    if (count > 0) updateBadge();
  } else if (alarm.name === ALARM_NAMES.MEMORY_CHECK) {
    const systemCount = await checkMemoryAndUnload();
    const perTabCount = await checkPerTabMemory();
    if (systemCount + perTabCount > 0) updateBadge();
  } else if (alarm.name === ALARM_NAMES.SNOOZE_CLEANUP) {
    await cleanupExpiredSnooze();
    await cleanupStaleScrollPositions().catch(() => {});
    // Backstop for the one-shot PAUSE_EXPIRY alarm (e.g. if it was lost).
    if (await cleanupExpiredPause()) updateBadge();
  } else if (alarm.name === ALARM_NAMES.PAUSE_EXPIRY) {
    // Timed pause reached its deadline - clear state and refresh the badge.
    if (await cleanupExpiredPause()) updateBadge();
  }
});

// Setup snooze cleanup alarm (runs every 5 minutes)
async function setupSnoozeCleanupAlarm() {
  await chrome.alarms.clear(ALARM_NAMES.SNOOZE_CLEANUP);
  chrome.alarms.create(ALARM_NAMES.SNOOZE_CLEANUP, { periodInMinutes: 5 });
}

// Arm (or clear) a one-shot alarm at a timed pause's deadline so the badge
// refreshes exactly when it expires. Indefinite pauses (until === -1) have no
// deadline, so no alarm is armed.
async function schedulePauseExpiryAlarm() {
  await chrome.alarms.clear(ALARM_NAMES.PAUSE_EXPIRY);
  const info = await getPauseInfo();
  if (info.paused && info.until !== -1) {
    chrome.alarms.create(ALARM_NAMES.PAUSE_EXPIRY, { when: info.until });
  }
}

/**
 * Open a link in a new suspended (discarded) tab
 * @param {string} url - URL to open
 * @param {number} [windowId] - Window to open it in; Chrome's current window when omitted
 */
async function openLinkSuspended(url, windowId) {
  // Validate URL (security - only http/https)
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return false;
    }
  } catch {
    return false;
  }

  // Create tab in background (not active)
  const tab = await createTabSafe({ url, active: false }, windowId);
  if (!tab?.id) return false;

  let timeoutId = null;

  // Cleanup function to remove all listeners and clear timeout
  const cleanup = () => {
    chrome.tabs.onUpdated.removeListener(updateListener);
    chrome.tabs.onRemoved.removeListener(removeListener);
    if (timeoutId) clearTimeout(timeoutId);
  };

  // Wait for tab to finish loading, then discard
  const updateListener = (tabId, changeInfo) => {
    if (tabId === tab.id && changeInfo.status === "complete") {
      cleanup();
      // Small delay to ensure page is fully ready
      setTimeout(() => {
        chrome.tabs.discard(tab.id).catch(() => {});
      }, 500);
    }
  };

  // Handle tab closed before load completes
  const removeListener = (tabId) => {
    if (tabId === tab.id) {
      cleanup();
    }
  };

  chrome.tabs.onUpdated.addListener(updateListener);
  chrome.tabs.onRemoved.addListener(removeListener);

  // Timeout fallback - cleanup and discard after 30s regardless
  timeoutId = setTimeout(() => {
    cleanup();
    chrome.tabs.discard(tab.id).catch(() => {});
  }, 30000);

  return true;
}

// Settings changed - reconfigure alarms, toolbar action, and badge
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === "sync" && changes.settings) {
    if (isReporterConfigChange(changes.settings.oldValue, changes.settings.newValue)) {
      // Apply consent/DSN changes now, not at the next service-worker restart
      resetErrorReporter();
      await initErrorReporter().catch((e) => console.error("[ErrorReporter] re-init failed:", e));
    }
    await setupTabCheckAlarm();
    await setupMemoryCheckAlarm();
    await configureToolbarAction();
    updateBadge();
  }
});

// Message handler for popup commands and content script reports
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const route = resolveMessageRoute(message, sender, chrome.runtime.getURL(""));

  // Content scripts may only use the routes below; the rest is for extension pages
  if (route === MESSAGE_ROUTES.FORBIDDEN) {
    sendResponse({ ok: false, reason: "forbidden" });
    return false;
  }

  // Handle per-tab memory reports from content script
  if (route === MESSAGE_ROUTES.TAB_MEMORY) {
    reportTabMemory(sender.tab.id, message.heapMB);
    sendResponse({ received: true });
    return true;
  }

  // Scroll and playback state saved for this tab, matched against the URL the browser reports
  if (route === MESSAGE_ROUTES.TAKE_SCROLL_POSITION) {
    takeScrollPosition(sender.tab.id, sender.url)
      .catch(() => null)
      .then((position) => sendResponse({ position }));
    return true;
  }
  if (route === MESSAGE_ROUTES.TAKE_YOUTUBE_TIMESTAMP) {
    takeYouTubeTimestamp(sender.url)
      .catch(() => null)
      .then((playback) => sendResponse({ playback }));
    return true;
  }

  // Form-modified flag, scoped to the sender's own tab and document
  if (route === MESSAGE_ROUTES.MARK_FORM_MODIFIED) {
    markFormModified(sender.tab.id, sender.documentId)
      .catch(() => {})
      .then(() => sendResponse({ received: true }));
    return true;
  }
  if (route === MESSAGE_ROUTES.GET_FORM_MODIFIED) {
    isFormModified(sender.tab.id, sender.documentId)
      .catch(() => false)
      .then((modified) => sendResponse({ modified }));
    return true;
  }

  // Bridge content script errors to error-reporter (consent gate is inside captureError)
  if (route === MESSAGE_ROUTES.CAPTURE_ERROR) {
    const errPayload = message.error || {};
    const err = new Error(errPayload.message || "Unknown error");
    err.name = errPayload.name || "Error";
    err.stack = errPayload.stack || "";
    const fromExtensionPage = isExtensionPageSender(sender, chrome.runtime.getURL(""));
    const allowed = fromExtensionPage ? Promise.resolve(true) : takeContentErrorBudget();
    allowed.then((ok) => {
      if (ok) captureError(err, message.context || {});
      sendResponse({ ok });
    });
    return true;
  }
  if (message.command === REPORTER_COMMANDS.CAPTURE_MESSAGE) {
    captureMessage(message.message || "", message.level || "info", message.context || {});
    sendResponse({ ok: true });
    return false;
  }
  if (message.command === REPORTER_COMMANDS.REPORT_BUG) {
    // Await init so a cold-wake message doesn't race with DSN setup -
    // otherwise reportBug returns {ok:true, reason:"no_dsn"} and the popup
    // shows a misleading success toast while Sentry receives nothing.
    initErrorReporter()
      .then(() => reportBug(message.description || "", message.diagnostics || null))
      .then((result) => sendResponse(result))
      .catch(() => sendResponse({ ok: false, reason: "send_failed" }));
    return true;
  }

  handleMessage(message, sender).then((result) => {
    sendResponse(result);
    updateBadge();
  });
  return true; // Keep channel open for async response
});

// Handle messages from popup
async function handleMessage(message, sender) {
  const {
    command,
    windowId,
    groupId,
    tabId,
    name,
    id,
    mode,
    minutes,
    domain,
    url,
    sessions,
    hostname,
  } = message;

  switch (command) {
    case "unload-current": {
      const result = await discardCurrentTab(windowId);
      // Chrome closes the popup when the tab changes, so its toast would not be
      // seen. The side panel stays open and shows the reason itself.
      if (result.tabSwitched && !sender.url.includes("?sidepanel")) {
        notifyUnloadBlocked(result.title, result.reason);
      }
      return result;
    }
    case "unload-others":
      return await discardOtherTabs(windowId);
    case "unload-right":
      return await discardTabsToRight(windowId);
    case "unload-left":
      return await discardTabsToLeft(windowId);
    case "unload-group":
      return await discardTabGroup(groupId);
    case "get-memory-info":
      return await getMemoryInfo();
    case "get-tabs-with-status":
      return await getTabsWithStatus(windowId);
    case "unload-tab":
      return await discardTab(tabId, { force: true });
    case "close-duplicates":
      return await closeDuplicateTabs(windowId);
    // Session commands
    case "get-sessions":
      return await getSessions();
    case "save-session":
      return await saveSession(name, windowId);
    case "delete-session":
      return await deleteSession(id);
    case "restore-session":
      return await restoreSession(id, mode, windowId);
    case "import-sessions":
      return await importSessions(sessions);
    // Stats commands
    case "get-stats":
      return await getStats();
    case "reset-stats":
      return await resetStats();
    // Snooze commands
    case "snooze-tab":
      await snoozeTab(tabId, minutes);
      return { success: true };
    case "snooze-domain":
      await snoozeDomain(domain, minutes);
      return { success: true };
    case "cancel-tab-snooze":
      await cancelTabSnooze(tabId);
      return { success: true };
    case "cancel-domain-snooze":
      await cancelDomainSnooze(domain);
      return { success: true };
    case "get-snooze-info":
      return await getTabSnoozeInfo(tabId, url);
    case "get-active-snoozes":
      return await getActiveSnoozes();
    // Global pause commands
    case "set-pause":
      await setPause(minutes);
      await schedulePauseExpiryAlarm();
      return { success: true };
    case "clear-pause":
      await clearPause();
      await chrome.alarms.clear(ALARM_NAMES.PAUSE_EXPIRY);
      return { success: true };
    case "get-pause-info":
      return await getPauseInfo();
    case "toggle-whitelist": {
      const normalized = unwrapHostname(hostname ?? "").replace(/^www\./, "");
      if (!normalized || !isValidDomainOrIp(normalized)) return { whitelisted: false };
      const s = await getSettings();
      const idx = s.whitelist.indexOf(normalized);
      if (idx >= 0) {
        s.whitelist.splice(idx, 1);
      } else {
        s.whitelist.push(normalized);
      }
      await saveSettings(s);
      return { whitelisted: idx < 0 };
    }
    default:
      return null;
  }
}

// Check if tab has unsaved form data
async function checkTabFormData(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!(await ensureFormCheckerInjected(tabId, tab.url))) return false;
    const response = await Promise.race([
      chrome.tabs.sendMessage(tabId, { action: "checkFormData" }),
      new Promise((resolve) => setTimeout(() => resolve(null), FORM_CHECK_TIMEOUT_MS)),
    ]);
    return response?.hasFormData || false;
  } catch {
    return false;
  }
}

// Get all tabs in the given window with their status info
async function getTabsWithStatus(windowId) {
  const tabs = await queryCurrentWindowTabs({}, windowId);
  const settings = await getSettings();
  await ensureTabActivityLoaded();
  const tabActivity = getTabActivityMap();
  const now = Date.now();
  const unloadDelay = getEffectiveDelayMinutes(settings) * 60 * 1000;
  // While globally paused, no tab is on a countdown - hide per-tab timers.
  const paused = await isPaused();

  // Check form data for eligible tabs in parallel (only if form protection enabled)
  const formDataMap = new Map();
  if (settings.protectFormTabs) {
    const eligibleTabs = tabs.filter((t) => !t.discarded && !t.active && t.url?.startsWith("http"));
    const formChecks = await Promise.all(
      eligibleTabs.map(async (t) => ({ id: t.id, hasForm: await checkTabFormData(t.id) })),
    );
    for (const { id, hasForm } of formChecks) {
      formDataMap.set(id, hasForm);
    }
  }

  // Load snooze data once and check all tabs (avoids N storage reads)
  const snoozeData = await getSnoozeData();
  const snoozeMap = new Map();
  for (const t of tabs) {
    snoozeMap.set(t.id, await getTabSnoozeInfo(t.id, t.url, snoozeData));
  }

  return tabs.map((tab) => {
    const lastActive = tabActivity[tab.id] || now;
    const elapsed = now - lastActive;
    const timeUntilUnload = unloadDelay > 0 ? Math.max(0, unloadDelay - elapsed) : null;

    // Determine protection status and reason
    const isWhitelisted = isUrlWhitelisted(tab.url, settings);
    const isPinned = tab.pinned && !settings.unloadPinnedTabs;
    const isAudioPlaying = settings.protectAudioTabs && tab.audible;
    const hasFormData = settings.protectFormTabs && formDataMap.get(tab.id);
    const snoozeInfo = snoozeMap.get(tab.id) || { snoozed: false };
    const isSnoozed = snoozeInfo.snoozed;
    const isProtected = isWhitelisted || isPinned || isAudioPlaying || hasFormData || isSnoozed;

    // Pin is rendered directly from tab.pinned in the UI (intrinsic property,
    // shown even when unloadPinnedTabs=true), so it's not part of this chain.
    let protectionReason = null;
    if (isProtected) {
      if (isAudioPlaying) protectionReason = "audio";
      else if (hasFormData) protectionReason = "form";
      else if (isSnoozed) protectionReason = "snooze";
      else if (isWhitelisted) protectionReason = "whitelist";
    }

    return {
      id: tab.id,
      title: tab.title || t("newTab"),
      url: tab.url,
      favIconUrl: tab.favIconUrl,
      active: tab.active,
      discarded: tab.discarded,
      pinned: tab.pinned,
      audible: tab.audible,
      isProtected,
      isWhitelisted,
      isSnoozed,
      snoozeInfo,
      protectionReason,
      timeUntilUnload:
        paused || tab.active || tab.discarded || tab.status === "unloaded" || isProtected
          ? null
          : timeUntilUnload,
    };
  });
}

// Update badge with discarded tab count
async function updateBadge() {
  // Paused state overrides the count so users always see auto-discard is off.
  if ((await getPauseInfo()).paused) {
    chrome.action.setBadgeText({ text: "❚❚" });
    // Match the brand indigo used for the count badge so the pill blends with
    // the toolbar icon instead of standing out.
    chrome.action.setBadgeBackgroundColor({ color: "#4338CA" });
    return;
  }

  const settings = await getSettings();

  if (!settings.showBadgeCount) {
    chrome.action.setBadgeText({ text: "" });
    return;
  }

  const tabs = await chrome.tabs.query({});
  const count = tabs.filter((t) => t.discarded).length;

  chrome.action.setBadgeText({ text: count > 0 ? count.toString() : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#4338CA" });
}
