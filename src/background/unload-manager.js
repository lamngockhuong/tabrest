import {
  FORM_CHECK_TIMEOUT_MS,
  STARTUP_DISCARD_BATCH_SIZE,
  STARTUP_DISCARD_DELAY_MS,
  STARTUP_FOLLOWUP_DELAY_MS,
} from "../shared/constants.js";
import { getSettings } from "../shared/storage.js";
import { delay, queryCurrentWindowTabs, unwrapHostname } from "../shared/utils.js";
import { ensureFormCheckerInjected } from "./form-injector.js";
import { saveScrollPosition, saveYouTubeTimestamp } from "./page-state-store.js";
import { isPaused } from "./pause-manager.js";
import { isTabSnoozed } from "./snooze-manager.js";
import { recordUnload } from "./stats-collector.js";

// Pinned + whitelist gates only. Returns null if cleared, else { protected, reason }.
function passesStaticGates(tab, settings) {
  if (tab.pinned && !settings.unloadPinnedTabs) return { protected: true, reason: "pinned" };
  if (isWhitelisted(tab.url, settings)) return { protected: true, reason: "whitelist" };
  return null;
}

// Global pause or a per-tab/domain snooze, read fresh (not from a sweep snapshot).
async function isAutoDiscardSuspended(tabId, url) {
  return (await isPaused()) || (await isTabSnoozed(tabId, url));
}

/**
 * Check if tab should be protected from unloading
 * @param {object} tab - Chrome tab object
 * @param {object} settings - Current settings
 * @returns {Promise<{protected: boolean, reason?: string}>}
 */
async function shouldProtectTab(tab, settings) {
  // Audio protection - skip tabs playing audio
  if (settings.protectAudioTabs && tab.audible) {
    return { protected: true, reason: "audio" };
  }

  // Form protection - check for unsaved form data
  if (settings.protectFormTabs) {
    try {
      if (!(await ensureFormCheckerInjected(tab.id, tab.url))) {
        return { protected: false };
      }
      const response = await Promise.race([
        chrome.tabs.sendMessage(tab.id, { action: "checkFormData" }),
        new Promise((resolve) => setTimeout(() => resolve(null), FORM_CHECK_TIMEOUT_MS)),
      ]);
      if (response?.hasFormData) {
        return { protected: true, reason: "form" };
      }
    } catch {
      // Content script not loaded or restricted page; proceed with unload.
    }
  }

  return { protected: false };
}

// Starts watching whether the user opens a tab. The returned function stops the
// watch and tells if they did, also when they have left the tab again.
function watchTabOpened(tabId) {
  let opened = false;
  const onActivated = (activeInfo) => {
    if (activeInfo.tabId === tabId) opened = true;
  };
  chrome.tabs.onActivated.addListener(onActivated);
  return () => {
    chrome.tabs.onActivated.removeListener(onActivated);
    return opened;
  };
}

// Discard a single tab by ID
// @param {number} tabId - Tab ID to discard
// @param {object} options - { settings, force, auto, onProtected }
//   - settings: Pre-fetched settings to avoid refetching in batch
//   - force: Bypass protection checks (for user-initiated unloads)
//   - auto: From alarm/memory-monitor - eligible for warning toast + recheck window
//   - onProtected: Called with the reason when protection refuses the unload up front (not after the toast)
export async function discardTab(tabId, options = {}) {
  const { settings: providedSettings = null, force = false, auto = false, onProtected } = options;

  try {
    const tab = await chrome.tabs.get(tabId);

    // Can't discard active tab or already discarded
    if (tab.active || tab.discarded) return false;

    const settings = providedSettings ?? (await getSettings());

    // Skip protection checks if force unload
    if (!force) {
      const protection =
        passesStaticGates(tab, settings) ?? (await shouldProtectTab(tab, settings));
      if (protection.protected) {
        onProtected?.(protection.reason);
        return false;
      }
    }

    // Sweeps snapshot pause/snooze once, then discard tabs one by one. Check
    // before the toast so a pause stops the sweep's warnings at the next tab.
    if (auto && !force && (await isAutoDiscardSuspended(tabId, tab.url))) return false;

    // Auto paths: show warning toast and re-check before committing.
    let currentTab = tab;
    if (auto && !force && settings.showSuspendWarning && currentTab.url?.startsWith("http")) {
      if (currentTab.status === "loading") return false;
      const message =
        chrome.i18n.getMessage("suspendWarningMessage") ||
        "TabRest will suspend this tab to free memory…";
      const stopWatching = watchTabOpened(tabId);
      await injectSuspendWarning(tabId, settings.suspendWarningDelayMs, message);
      await delay(settings.suspendWarningDelayMs);
      // The user just used the tab, even if they are on another one by now
      if (stopWatching()) return false;

      const refreshed = await chrome.tabs.get(tabId).catch(() => null);
      if (!refreshed || refreshed.active || refreshed.discarded) return false;
      if (refreshed.status === "loading") return false;
      const recheck = await shouldProtectTab(refreshed, settings);
      if (recheck.protected) return false;
      currentTab = refreshed;
    }

    // Re-check right before committing: the caller's snapshot may predate a
    // whitelist edit, pause or snooze made mid-sweep or while the toast showed.
    if (auto && !force) {
      if (passesStaticGates(currentTab, await getSettings())) return false;
      if (await isAutoDiscardSuspended(tabId, currentTab.url)) return false;
    }

    // Save YouTube timestamp before discarding
    if (settings.saveYouTubeTimestamp && isYouTubeWatchUrl(currentTab.url)) {
      try {
        const res = await chrome.tabs.sendMessage(tabId, { action: "saveYouTubeTimestamp" });
        if (res?.playback) await saveYouTubeTimestamp(currentTab.url, res.playback);
      } catch {
        // Content script not loaded, proceed without saving
      }
    }

    // Save scroll position before discarding
    if (settings.restoreScrollPosition) {
      try {
        const res = await chrome.tabs.sendMessage(tabId, { action: "saveScrollPosition" });
        if (res?.position) await saveScrollPosition(tabId, currentTab.url, res.position);
      } catch {
        // Content script not loaded, proceed without saving
      }
    }

    const preDiscard = [];
    if (settings.showDiscardedPrefix && settings.discardedPrefix) {
      preDiscard.push(addTitlePrefix(tabId, settings.discardedPrefix));
    }
    if (settings.showFaviconIndicator) {
      preDiscard.push(addFaviconIndicator(tabId, FAVICON_RING_COLOR));
    }
    if (preDiscard.length) await Promise.all(preDiscard);

    // Let Chrome commit the new favicon before the renderer is torn down.
    if (settings.showFaviconIndicator) await delay(FAVICON_SETTLE_MS);

    await chrome.tabs.discard(tabId);

    // Record stats if enabled
    if (settings.enableStats) {
      await recordUnload(1);
    }

    return true;
  } catch (error) {
    // Tab closed between query and discard - expected during batch operations
    if (!error.message?.includes("No tab with id")) {
      console.error(`Failed to discard tab ${tabId}:`, error);
    }
    return false;
  }
}

/**
 * Discard the current active tab (switches to the nearest loaded tab first).
 * A protected tab stays loaded and the user stays on it, or is taken back to it if
 * the protection only shows after the switch. The reason is returned, with
 * `tabSwitched` when the user or this function switched tabs in the meantime.
 * @param {number} [windowId] - Window to act in; Chrome's current window when omitted
 * @returns {Promise<{unloaded: boolean, reason?: "pinned"|"whitelist"|"audio"|"form", title?: string, tabSwitched?: true}>}
 */
export async function discardCurrentTab(windowId) {
  const activeTab = (await queryCurrentWindowTabs({}, windowId)).find((t) => t.active);
  if (!activeTab) return { unloaded: false };

  // Check before switching, so a refused unload never moves the user away
  const settings = await getSettings();
  const protection =
    passesStaticGates(activeTab, settings) ?? (await shouldProtectTab(activeTab, settings));
  if (protection.protected) {
    return { unloaded: false, reason: protection.reason, title: activeTab.title };
  }

  // The form check takes time: the user may have switched, closed or moved tabs since
  const tabs = await queryCurrentWindowTabs({}, activeTab.windowId);
  const currentIndex = tabs.findIndex((t) => t.id === activeTab.id);
  if (currentIndex === -1) return { unloaded: false };

  // Move the user only if they are still on the tab
  let nextTab = null;
  if (tabs[currentIndex].active) {
    // Activating a discarded tab reloads it, so prefer the nearest loaded tab
    // (right side first). Fall back to the adjacent tab when all are discarded.
    const candidates = [...tabs.slice(currentIndex + 1), ...tabs.slice(0, currentIndex).reverse()];
    nextTab = candidates.find((t) => !t.discarded) || candidates[0];
    if (!nextTab) return { unloaded: false };
    await chrome.tabs.update(nextTab.id, { active: true });
  }

  let reason;
  const unloaded = await discardTab(activeTab.id, {
    settings,
    onProtected: (protectedBy) => {
      reason = protectedBy;
    },
  });
  if (unloaded) return { unloaded };

  if (nextTab) await returnToTab(activeTab.id, nextTab.id);
  return reason ? { unloaded, reason, title: activeTab.title, tabSwitched: true } : { unloaded };
}

// Take the user back to a tab after an unload that did not happen, unless they
// have moved on from the tab they were switched to or closed the first one. A tab
// that is unloaded after all (only its stats failed to save) must not be woken.
async function returnToTab(tabId, switchedToId) {
  try {
    const [tab, switchedTo] = await Promise.all(
      [tabId, switchedToId].map((id) => chrome.tabs.get(id)),
    );
    if (switchedTo.active && !tab.discarded) await chrome.tabs.update(tabId, { active: true });
  } catch {
    // One of the two tabs is closed
  }
}

// Discard all tabs to the right of current tab
export async function discardTabsToRight(windowId) {
  const tabs = await queryCurrentWindowTabs({}, windowId);
  const activeTab = tabs.find((t) => t.active);
  if (!activeTab) return 0;

  const currentIndex = tabs.indexOf(activeTab);
  const tabsToRight = tabs.slice(currentIndex + 1);

  const settings = await getSettings();
  let count = 0;
  for (const tab of tabsToRight) {
    if (await discardTab(tab.id, { settings })) count++;
  }
  return count;
}

// Discard all tabs to the left of current tab
export async function discardTabsToLeft(windowId) {
  const tabs = await queryCurrentWindowTabs({}, windowId);
  const activeTab = tabs.find((t) => t.active);
  if (!activeTab) return 0;

  const currentIndex = tabs.indexOf(activeTab);
  const tabsToLeft = tabs.slice(0, currentIndex);

  const settings = await getSettings();
  let count = 0;
  for (const tab of tabsToLeft) {
    if (await discardTab(tab.id, { settings })) count++;
  }
  return count;
}

// Discard all tabs except current
export async function discardOtherTabs(windowId) {
  const tabs = await queryCurrentWindowTabs({}, windowId);
  const activeTab = tabs.find((t) => t.active);
  if (!activeTab) return 0;
  const settings = await getSettings();
  let count = 0;
  for (const tab of tabs) {
    if (tab.id !== activeTab.id && (await discardTab(tab.id, { settings }))) count++;
  }
  return count;
}

async function batchDiscardEligible(settings) {
  const tabs = await chrome.tabs.query({});
  const eligible = tabs.filter((t) => !t.active && !t.discarded);

  let count = 0;
  for (let i = 0; i < eligible.length; i += STARTUP_DISCARD_BATCH_SIZE) {
    const batch = eligible.slice(i, i + STARTUP_DISCARD_BATCH_SIZE);
    const results = await Promise.all(
      batch.map((tab) => discardTab(tab.id, { settings, force: true })),
    );
    count += results.filter(Boolean).length;
  }
  return count;
}

// Two passes: Chrome restores session tabs progressively over several seconds.
export async function discardAllTabsOnStartup() {
  const settings = await getSettings();
  if (!settings.autoUnloadOnStartup) return 0;

  // Skip startup auto-discard while globally paused (manual paths bypass this).
  if (await isPaused()) return 0;

  await delay(STARTUP_DISCARD_DELAY_MS);
  let totalCount = await batchDiscardEligible(settings);

  await delay(STARTUP_FOLLOWUP_DELAY_MS);
  totalCount += await batchDiscardEligible(settings);

  return totalCount;
}

// Discard all tabs in a specific tab group
export async function discardTabGroup(groupId) {
  const numericGroupId = Number(groupId);
  if (!Number.isInteger(numericGroupId) || numericGroupId < 0) {
    return 0;
  }

  const tabs = await chrome.tabs.query({ groupId: numericGroupId });
  const eligibleTabIds = tabs.filter((tab) => !tab.active && !tab.discarded).map((tab) => tab.id);

  const settings = await getSettings();
  let count = 0;
  for (const tabId of eligibleTabIds) {
    if (await discardTab(tabId, { settings })) count++;
  }
  return count;
}

// Normalize URL for duplicate detection: lowercase host, strip trailing slash + fragment, keep query
function normalizeUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!["http:", "https:"].includes(u.protocol)) return null;
    const path = u.pathname.replace(/\/$/, "") || "/";
    return `${u.protocol}//${u.hostname.toLowerCase()}${path}${u.search}`;
  } catch {
    return null;
  }
}

// Pick best tab to keep from a duplicate group: pinned > active > lowest index
function pickKeeper(group) {
  const pinned = group.find((t) => t.pinned);
  if (pinned) return pinned;
  const active = group.find((t) => t.active);
  if (active) return active;
  return group.reduce((a, b) => (a.index <= b.index ? a : b));
}

export async function closeDuplicateTabs(windowId) {
  const tabs = await queryCurrentWindowTabs({}, windowId);
  const groups = new Map();

  for (const tab of tabs) {
    const key = normalizeUrl(tab.url);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tab);
  }

  const idsToClose = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const keeper = pickKeeper(group);
    for (const tab of group) {
      if (tab.id === keeper.id || tab.pinned) continue;
      idsToClose.push(tab.id);
    }
  }

  if (idsToClose.length === 0) return { closed: 0 };

  // chrome.tabs.remove(array) is all-or-nothing; on rejection no tabs are closed
  try {
    await chrome.tabs.remove(idsToClose);
    return { closed: idsToClose.length };
  } catch (error) {
    if (!error.message?.includes("No tab with id")) {
      console.error("Failed to close duplicate tabs:", error);
    }
    return { closed: 0 };
  }
}

// Check if hostname matches a domain list (exported for reuse)
export function matchesDomainList(url, domainList) {
  if (!url || !domainList?.length) return false;
  try {
    const hostname = unwrapHostname(new URL(url).hostname);
    return domainList.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

// Match by origin, not substring: a page URL like https://evil.test/#youtube.com/watch must not
// trigger the YouTube timestamp message (youtube-tracker.js only runs on youtube.com/watch)
function isYouTubeWatchUrl(url) {
  try {
    return new URL(url).pathname === "/watch" && matchesDomainList(url, ["youtube.com"]);
  } catch {
    return false;
  }
}

// Check if URL is in whitelist (sync - settings passed in)
function isWhitelisted(url, settings) {
  return matchesDomainList(url, settings?.whitelist);
}

// Check if URL is in blacklist (sync - settings passed in)
function isBlacklisted(url, settings) {
  return matchesDomainList(url, settings?.blacklist);
}

// Run a function inside the page, swallowing failures on tabs that reject
// injection (chrome://, about:, or no host permission granted). Awaits a
// promise the injected function returns, so callers can sequence work after
// the page-side changes commit.
function safeExecuteScript(tabId, func, args) {
  return chrome.scripting.executeScript({ target: { tabId }, func, args }).catch(() => {});
}

// Inject self-contained warning toast on the page. Silent on restricted URLs /
// missing permission. Page CSS must not move or hide it: `all` comes first because
// it resets whatever precedes it, inline !important beats any page rule, flex
// ignores the page's ::first-letter, and the popover's top layer escapes a
// transformed <html> and open modal dialogs.
function injectSuspendWarning(tabId, delayMs, message) {
  return safeExecuteScript(
    tabId,
    (d, m) => {
      if (window.__tabrestSuspendWarningShown) return;
      window.__tabrestSuspendWarningShown = true;
      const host = document.createElement("div");
      host.id = "__tabrest_warning_toast";
      host.popover = "manual";
      host.style.cssText =
        "all:initial!important;display:flex!important;direction:ltr!important;position:fixed!important;top:16px!important;right:16px!important;z-index:2147483647!important;";
      const root = host.attachShadow({ mode: "closed" });
      const style = document.createElement("style");
      style.textContent =
        ":host::before,:host::after,:host::backdrop{display:none!important}.toast{font:14px system-ui,-apple-system,Segoe UI,sans-serif;background:#1f2937;color:#fff;padding:12px 16px;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,.3);max-width:320px;line-height:1.4}";
      const div = document.createElement("div");
      div.className = "toast";
      div.textContent = m;
      root.append(style, div);
      document.documentElement.appendChild(host);
      setTimeout(() => {
        host.remove();
        delete window.__tabrestSuspendWarningShown;
      }, d);
      host.showPopover?.(); // Chrome 114+; older versions keep the fixed position
    },
    [delayMs, message],
  );
}

function addTitlePrefix(tabId, prefix) {
  return safeExecuteScript(
    tabId,
    (p) => {
      if (!document.title.startsWith(p)) {
        document.title = `${p} ${document.title}`;
      }
    },
    [prefix],
  );
}

// Chrome-native discarded tabs are marked with a grey dotted ring; mirror that.
const FAVICON_RING_COLOR = "#5f6368";

// Grace period after setting the favicon so Chrome captures it before discard
// tears the renderer down. Favicon updates commit asynchronously; without this
// the tab keeps its original icon (unlike the title, which propagates at once).
const FAVICON_SETTLE_MS = 300;

// Ends the ring icon's data URL, to tell it apart from an icon a site made
// itself. Chrome ignores the fragment when it decodes the image.
const FAVICON_RING_MARK = "#tabrest-ring";

// How long the empty icon that clears a left-over ring stays in the page
const FAVICON_CLEAR_MS = 500;

// Draw a dashed ring on the tab's favicon to mark it as discarded. Unlike the
// title prefix, this stays visible when many open tabs shrink each title away.
// Chrome keeps the last favicon while the tab sleeps and the real one returns
// on the reload that wakes it, or clearLeftoverFaviconRing removes the ring.
function addFaviconIndicator(tabId, ringColor) {
  return safeExecuteScript(
    tabId,
    /* v8 ignore start -- runs in the page (canvas/Image), verified via browser testing */
    (color, mark) => {
      if (window.__tabrestFaviconApplied) return;
      const SIZE = 32;

      const drawRing = (ctx) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2 - 2, 0, Math.PI * 2);
        ctx.stroke();
      };

      const links = Array.from(document.querySelectorAll('link[rel~="icon"]'));
      const currentHref = links.find((l) => l.href)?.href || `${location.origin}/favicon.ico`;

      const apply = (dataUrl) => {
        const head = document.head || document.documentElement;
        if (!head) return;
        for (const l of links) l.remove();
        const link = document.createElement("link");
        link.rel = "icon";
        link.href = dataUrl;
        head.appendChild(link);
        window.__tabrestFaviconApplied = true;
      };

      // Render on a fresh (untainted) canvas, optionally drawing the favicon
      // first. Returns false when a cross-origin favicon taints the canvas
      // (toDataURL throws) so the caller can retry ring-only on a clean canvas.
      const render = (drawImg) => {
        const c = document.createElement("canvas");
        c.width = SIZE;
        c.height = SIZE;
        const ctx = c.getContext("2d");
        if (!ctx) return false;
        if (drawImg) drawImg(ctx);
        drawRing(ctx);
        try {
          apply(c.toDataURL("image/png") + mark);
          return true;
        } catch {
          return false; // tainted canvas
        }
      };

      return new Promise((resolve) => {
        let done = false;
        const end = (fn) => {
          if (done) return;
          done = true;
          try {
            fn();
          } catch {}
          resolve();
        };

        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () =>
          end(() => {
            if (!render((ctx) => ctx.drawImage(img, 3, 3, SIZE - 6, SIZE - 6))) render();
          });
        img.onerror = () => end(() => render());
        img.src = currentHref;
        // Guard against a favicon that never loads or errors.
        setTimeout(() => end(() => render()), 1200);
      });
    },
    /* v8 ignore stop */
    [ringColor, FAVICON_RING_MARK],
  );
}

/**
 * Remove the ring from a tab that is awake again but got no icon of its own.
 * For a page without an icon link Chrome asks for /favicon.ico, and it drops the
 * old icon only when the answer is 404. Any other failure (an error status, or a
 * page sent instead of an image) counts as temporary, so the ring would stay,
 * also after later reloads. An empty data: icon has no status at all, which
 * makes Chrome drop the ring too.
 * @param {chrome.tabs.Tab} tab - a tab that finished loading
 */
export async function clearLeftoverFaviconRing(tab) {
  if (tab.discarded || !tab.favIconUrl?.endsWith(FAVICON_RING_MARK)) return;
  await safeExecuteScript(
    tab.id,
    (clearMs) => {
      const hasIconLink = () => document.querySelector('link[rel~="icon"]');
      if (hasIconLink()) return;
      return new Promise((resolve) => {
        const siteIcon = new Image();
        siteIcon.onload = resolve; // only slow: Chrome shows it by itself
        siteIcon.onerror = () => {
          const head = document.head || document.documentElement;
          if (!head || hasIconLink()) return resolve();
          const link = document.createElement("link");
          link.rel = "icon";
          link.href = "data:,";
          head.appendChild(link);
          setTimeout(() => {
            // The site may have reused the link for an icon of its own
            if (link.getAttribute("href") === "data:,") link.remove();
            resolve();
          }, clearMs);
        };
        siteIcon.src = `${location.origin}/favicon.ico`;
      });
    },
    [FAVICON_CLEAR_MS],
  );
}

// Export for external use
export { isBlacklisted as isUrlBlacklisted, isWhitelisted as isUrlWhitelisted };
