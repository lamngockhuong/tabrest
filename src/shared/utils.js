import { UNLOAD_BLOCKED_MESSAGE_KEYS } from "./constants.js";
import { t } from "./i18n.js";

export function getBrowserInfo() {
  const ua = navigator.userAgent;

  // Extract version from user agent
  const getVersion = (pattern) => {
    const match = ua.match(pattern);
    return match ? match[1] : null;
  };

  if (ua.includes("Edg/")) {
    return {
      name: "Edge",
      version: getVersion(/Edg\/(\d+[\d.]*)/),
      shortcutsUrl: "edge://extensions/shortcuts",
    };
  }
  if (ua.includes("OPR/") || ua.includes("Opera")) {
    return {
      name: "Opera",
      version: getVersion(/OPR\/(\d+[\d.]*)/),
      shortcutsUrl: "opera://extensions/shortcuts",
    };
  }
  if (ua.includes("Brave")) {
    return {
      name: "Brave",
      version: getVersion(/Chrome\/(\d+[\d.]*)/),
      shortcutsUrl: "brave://extensions/shortcuts",
    };
  }
  if (ua.includes("Vivaldi")) {
    return {
      name: "Vivaldi",
      version: getVersion(/Vivaldi\/(\d+[\d.]*)/),
      shortcutsUrl: "vivaldi://extensions/shortcuts",
    };
  }
  if (ua.includes("Arc")) {
    return {
      name: "Arc",
      version: getVersion(/Chrome\/(\d+[\d.]*)/),
      shortcutsUrl: "chrome://extensions/shortcuts",
    };
  }

  return {
    name: "Chrome",
    version: getVersion(/Chrome\/(\d+[\d.]*)/),
    shortcutsUrl: "chrome://extensions/shortcuts",
  };
}

const RE_IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d)$/;
const RE_IPV6_GROUP = /^[0-9a-f]{1,4}$/i;
const RE_DOMAIN = /^[a-z0-9]+([-.][a-z0-9]+)*\.[a-z]{2,}$/i;

function isIPv6(v) {
  if (!/^[0-9a-f:]+$/i.test(v)) return false;
  if (v.includes(":::")) return false;
  const compressedCount = v.split("::").length - 1;
  if (compressedCount > 1) return false;

  if (compressedCount === 0) {
    const parts = v.split(":");
    return parts.length === 8 && parts.every((p) => RE_IPV6_GROUP.test(p));
  }

  const groups = v.split(":").filter((p) => p !== "");
  if (groups.length > 7) return false;
  return groups.every((p) => RE_IPV6_GROUP.test(p));
}

// URL.hostname returns IPv6 wrapped in brackets ([::1]); strip for plain comparison/storage
export function unwrapHostname(host) {
  return host?.replace(/^\[|\]$/g, "") ?? "";
}

// Display hostname without a leading "www." label ("gwww.oogle.com" stays intact)
export function getHostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// Validate whitelist/blacklist entry: domain, IPv4, IPv6, or 'localhost'
export function isValidDomainOrIp(input) {
  if (!input || typeof input !== "string") return false;
  const v = input.trim().toLowerCase();
  if (!v) return false;
  if (v === "localhost") return true;
  if (RE_IPV4.test(v)) return true;
  if (isIPv6(v)) return true;
  if (RE_DOMAIN.test(v)) return true;
  return false;
}

export function parseSemver(version) {
  if (!version || typeof version !== "string") return null;
  const m = version.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3] };
}

// True if curr bumps major or minor compared to prev. Patch-only or downgrade returns false.
export function isMinorOrMajorBump(prev, curr) {
  const a = parseSemver(prev);
  const b = parseSemver(curr);
  if (!a || !b) return false;
  if (b.major > a.major) return true;
  if (b.major === a.major && b.minor > a.minor) return true;
  return false;
}

// True only for http(s) URLs. Used to gate any code path that loads or
// restores a URL from untrusted input (saved sessions, imports, favicons).
export function isSafeHttpUrl(url) {
  if (typeof url !== "string" || !url) return false;
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

// Favicon of an http(s) page from Chrome's own favicon store (the "favicon"
// permission), so showing it never requests the image from the site. Returns ""
// for any other URL.
export function faviconUrlFor(pageUrl, size = 32) {
  if (!isSafeHttpUrl(pageUrl)) return "";
  const params = new URLSearchParams({ pageUrl, size: String(size) });
  return `${chrome.runtime.getURL("_favicon/")}?${params}`;
}

// Tabs of the window the user acted in. The service worker has no window of its
// own: there, currentWindow is Chrome's guess, which can be another window (e.g.
// after a restart restores several). Pass the window id whenever the caller knows it.
// Without one, the query fails when all windows are minimized/unfocused.
export async function queryCurrentWindowTabs(extraQuery = {}, windowId = undefined) {
  // Negative ids are Chrome placeholders (WINDOW_ID_NONE, WINDOW_ID_CURRENT)
  const target =
    Number.isInteger(windowId) && windowId >= 0 ? { windowId } : { currentWindow: true };
  try {
    return await chrome.tabs.query({ ...target, ...extraQuery });
  } catch {
    return [];
  }
}

// chrome.tabs.create() targets the "current window" when windowId is omitted,
// throwing "No current window" if none is focused (all windows minimized, or the
// service worker woke on an event with no focused window - e.g. onInstalled during
// a background update). Resolve an explicit target so tab creation never rejects
// on that condition. Non-window errors are re-thrown so genuine bugs still surface.
// Pass the id of the window the user acted in whenever the caller knows it, because
// the "current window" can be another one (see queryCurrentWindowTabs). If that window
// has closed, the tab opens as if no id was given.
export async function createTabSafe(createProps, windowId = undefined) {
  if (Number.isInteger(windowId) && windowId >= 0) {
    try {
      return await chrome.tabs.create({ ...createProps, windowId });
    } catch (error) {
      if (!error?.message?.includes("No window with id")) throw error;
    }
  }
  try {
    return await chrome.tabs.create(createProps);
  } catch (error) {
    if (!error?.message?.includes("No current window")) throw error;
    // Fall back to the most recently focused normal window, else open a new one.
    const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    if (win?.id != null) {
      return await chrome.tabs.create({ ...createProps, windowId: win.id });
    }
    const created = await chrome.windows.create({ url: createProps.url });
    return created?.tabs?.[0] ?? null;
  }
}

// Format bytes to human readable string
export function formatBytes(bytes) {
  if (!bytes || bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${Number.parseFloat((bytes / k ** i).toFixed(1))} ${sizes[i]}`;
}

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function shortenTabTitle(tabTitle) {
  return `${tabTitle?.slice(0, 40) || "Tab"}${tabTitle?.length > 40 ? "..." : ""}`;
}

function showNotification(title, message) {
  chrome.notifications.create(`tabrest-${Date.now()}`, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon-48.png"),
    title,
    message,
    silent: true,
  });
}

// Show notification for auto-unloaded tab
export function notifyAutoUnload(tabTitle, reason, detail) {
  const title = reason === "timer" ? "💤 Tab unloaded (Timer)" : "💤 Tab unloaded (RAM)";
  showNotification(title, `${shortenTabTitle(tabTitle)} - ${detail}`);
}

// Tell the user why a protected tab was not unloaded, for actions without a popup
export function notifyUnloadBlocked(tabTitle, reason) {
  showNotification(t(UNLOAD_BLOCKED_MESSAGE_KEYS[reason]), shortenTabTitle(tabTitle));
}
