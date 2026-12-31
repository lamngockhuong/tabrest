import {
  PAUSE_KEY,
  REPORT_REASONS,
  REPORTER_COMMANDS,
  SETTINGS_DEFAULTS,
  STORAGE_KEYS,
  UNLOAD_BLOCKED_MESSAGE_KEYS,
} from "../shared/constants.js";
import { sanitizeString } from "../shared/error-reporter.js";
import {
  formatMinutesShort,
  formatRelativeTime,
  formatUnit,
  localizeHtml,
  t,
} from "../shared/i18n.js";
import { icon, injectIcons } from "../shared/icons.js";
import { exportPayload, parseImport } from "../shared/import-export.js";
import {
  collectDiagnostics,
  formatDiagnosticsJSON,
  formatDiagnosticsText,
} from "../shared/log-collector.js";
import { requestHostPermission } from "../shared/permissions.js";
import { getSettings, saveSettings } from "../shared/storage.js";
import { initTheme, onThemeChange, toggleTheme, updateThemeIcon } from "../shared/theme.js";
import {
  faviconUrlFor,
  formatBytes,
  getBrowserInfo,
  getHostname,
  isSafeHttpUrl,
} from "../shared/utils.js";
import {
  dismissChanges,
  INFO_SLOT_KEYS,
  INFO_SLOT_REST_KEY,
  pickInfoItem,
  pickPromo,
  promoUrl,
} from "./info-slot.js";

// DOM Elements
const elements = {
  // Stats strip
  statSleeping: document.getElementById("stat-sleeping"),
  statProtected: document.getElementById("stat-protected"),
  statSaved: document.getElementById("stat-saved"),
  statRamUsage: document.getElementById("stat-ram-usage"),
  ramStat: document.getElementById("ram-stat"),
  // Settings
  timerSelect: document.getElementById("timer-select"),
  thresholdSelect: document.getElementById("threshold-select"),
  settingsBtn: document.getElementById("settings-btn"),
  sidePanelBtn: document.getElementById("side-panel-btn"),
  settingsToggle: document.getElementById("settings-toggle"),
  settingsBody: document.getElementById("settings-body"),
  resetSettings: document.getElementById("reset-settings"),
  resetConfirmGroup: document.getElementById("reset-confirm-group"),
  resetConfirm: document.getElementById("reset-confirm"),
  resetCancel: document.getElementById("reset-cancel"),
  // More actions
  moreToggle: document.getElementById("more-toggle"),
  moreBody: document.getElementById("more-body"),
  // Tab groups
  tabGroupsSection: document.getElementById("tab-groups-section"),
  tabGroupSelect: document.getElementById("tab-group-select"),
  // Tab list
  tabsToggle: document.getElementById("tabs-toggle"),
  tabsBody: document.getElementById("tabs-body"),
  tabList: document.getElementById("tab-list"),
  tabFilters: document.getElementById("tab-filters"),
  filterCountAll: document.getElementById("filter-count-all"),
  filterCountSleeping: document.getElementById("filter-count-sleeping"),
  filterCountSnoozed: document.getElementById("filter-count-snoozed"),
  filterCountProtected: document.getElementById("filter-count-protected"),
  copyTabs: document.getElementById("copy-tabs"),
  refreshTabs: document.getElementById("refresh-tabs"),
  toggleSearch: document.getElementById("toggle-search"),
  tabSearchRow: document.getElementById("tab-search-row"),
  tabSearchInput: document.getElementById("tab-search-input"),
  // Theme
  themeToggle: document.getElementById("theme-toggle"),
  themeIcon: document.getElementById("theme-icon"),
  // Global pause bar
  pauseBar: document.getElementById("pause-bar"),
  pauseStatusIcon: document.getElementById("pause-status-icon"),
  pauseTitle: document.getElementById("pause-title"),
  pauseSubtitle: document.getElementById("pause-subtitle"),
  pauseDropdown: document.getElementById("pause-dropdown"),
  pauseBtn: document.getElementById("pause-btn"),
  pauseMenu: document.getElementById("pause-menu"),
  resumeBtn: document.getElementById("resume-btn"),
  // Toast
  toast: document.getElementById("toast"),
  // Sessions
  sessionList: document.getElementById("session-list"),
  sessionNameInput: document.getElementById("session-name-input"),
  btnSaveSession: document.getElementById("btn-save-session"),
  exportSessions: document.getElementById("export-sessions"),
  importSessions: document.getElementById("import-sessions"),
  // Detailed stats
  statToday: document.getElementById("stat-today"),
  statAllTime: document.getElementById("stat-all-time"),
  statRam: document.getElementById("stat-ram"),
  statMemberSince: document.getElementById("stat-member-since"),
  // Info slot
  infoSlot: document.getElementById("info-slot"),
  reviewPrompt: document.getElementById("review-prompt"),
  reviewYes: document.getElementById("review-yes"),
  reviewNo: document.getElementById("review-no"),
  reviewDismiss: document.getElementById("review-dismiss"),
  promo: document.getElementById("promo"),
  promoLink: document.getElementById("promo-link"),
  promoName: document.getElementById("promo-name"),
  promoDesc: document.getElementById("promo-desc"),
  promoDismiss: document.getElementById("promo-dismiss"),
  // Site whitelist bar
  siteWhitelistBar: document.getElementById("site-whitelist-bar"),
  siteWhitelistFavicon: document.getElementById("site-whitelist-favicon"),
  siteWhitelistDomain: document.getElementById("site-whitelist-domain"),
  siteWhitelistStatus: document.getElementById("site-whitelist-status"),
  siteWhitelistBtn: document.getElementById("site-whitelist-btn"),
  siteWhitelistIcon: document.getElementById("site-whitelist-icon"),
  siteWhitelistLabel: document.getElementById("site-whitelist-label"),
  // Form permission recovery banner
  formPermBanner: document.getElementById("form-perm-banner"),
  formPermGrant: document.getElementById("form-perm-grant"),
  formPermDismiss: document.getElementById("form-perm-dismiss"),
  // Bug report
  reportBugBtn: document.getElementById("report-bug-btn"),
  bugReportModal: document.getElementById("bug-report-modal"),
  modalClose: document.getElementById("modal-close"),
  bugDescription: document.getElementById("bug-description"),
  diagnosticsPreview: document.getElementById("diagnostics-preview"),
  copyForGithub: document.getElementById("copy-for-github"),
  sendToSentryBtn: document.getElementById("send-to-sentry"),
  sentryDisabledHint: document.getElementById("sentry-disabled-hint"),
  openOptionsLink: document.getElementById("open-options-link"),
};

// --- Utility Functions ---

async function sendCommand(command, data = {}) {
  return await chrome.runtime.sendMessage({ command, ...data });
}

// The window this popup or side panel belongs to. Only the page itself knows it:
// the service worker can only guess, and may pick another window. A side panel
// stays in one window for life, so the id never goes stale.
const ownWindowId = chrome.windows
  .getCurrent()
  .then((win) => win.id)
  .catch(() => null);

// Send a command that acts on the tabs of this page's own window
async function sendWindowCommand(command, data = {}) {
  return await sendCommand(command, { ...data, windowId: await ownWindowId });
}

// Heuristic must stay in sync with the @media (min-height: 650px) rule in popup.css
function isSidePanel() {
  // The side panel loads popup.html with a ?sidepanel=1 marker (see manifest.json),
  // which is a reliable signal regardless of window height. Fall back to the height
  // heuristic for older Chrome that may not preserve the query string.
  if (new URLSearchParams(window.location.search).has("sidepanel")) return true;
  return window.matchMedia("(min-height: 650px)").matches;
}

// Cached at init so the click handler can call sidePanel.open() synchronously.
// chrome.sidePanel.open() loses its user-gesture token after any await (see service-worker.js).
let currentWindowId = null;

const HTML_ESCAPE_RE = /[&<>"']/g;
const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

// Escape HTML to prevent XSS
function escapeHtml(text) {
  return String(text ?? "").replace(HTML_ESCAPE_RE, (c) => HTML_ESCAPE_MAP[c]);
}

// Render a safe favicon <img> tag, or "" if URL is missing/unsafe
function safeFaviconImg(pageUrl, className = "") {
  const url = faviconUrlFor(pageUrl);
  if (!url) return "";
  const cls = className ? ` class="${className}"` : "";
  return `<img${cls} src="${escapeHtml(url)}" alt="">`;
}

// Attach error handlers to hide broken favicon images
function attachFaviconErrorHandlers(container, selector) {
  container.querySelectorAll(selector).forEach((img) => {
    img.addEventListener(
      "error",
      () => {
        img.style.display = "none";
      },
      { once: true },
    );
  });
}

// Translated text for use inside a double-quoted HTML attribute
function tooltip(key) {
  return escapeHtml(t(key));
}

// Get status badge HTML for a tab
function getStatusBadge(tab) {
  if (tab.active) {
    return `<span class="badge badge-active">${icon("zap", 12)} ${t("badgeActive")}</span>`;
  }
  if (tab.discarded) {
    return `<span class="badge badge-sleeping">${icon("moon", 12)} zzz</span>`;
  }
  // Pin badge shows for any pinned tab, including when unloadPinnedTabs=true
  // (pin is intrinsic; protectionReason from background omits it for this reason).
  if (tab.pinned) {
    return `<span class="badge badge-protected" title="${tooltip("tooltipPinned")}">${icon("pin", 12)} ${t("badgePinned")}</span>`;
  }
  if (tab.isProtected) {
    const badges = {
      whitelist: { icon: "shield", text: "badgeWhitelisted", title: "tooltipWhitelisted" },
      audio: { icon: "volume", text: "badgeAudio", title: "tooltipAudio" },
      form: { icon: "fileText", text: "badgeForm", title: "tooltipForm" },
      snooze: { icon: "pause", text: "badgeSnoozed", title: "tooltipSnoozed" },
    };
    const badge = badges[tab.protectionReason] || badges.whitelist;
    return `<span class="badge badge-protected" title="${tooltip(badge.title)}">${icon(badge.icon, 12)} ${t(badge.text)}</span>`;
  }
  if (tab.timeUntilUnload !== null && tab.timeUntilUnload > 0) {
    const label = formatMinutesShort(Math.ceil(tab.timeUntilUnload / 60000));
    return `<span class="badge badge-timer" title="${tooltip("tooltipTimeLeft")}">${icon("clock", 12)} ${label}</span>`;
  }
  return "";
}

// Toast notification
let toastTimer = null;

function showToast(message, duration = 2500) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elements.toast.classList.remove("show");
  }, duration);
}

const SECTION_STATE_KEY = "popup_section_state";
const SECTIONS = [
  { toggle: "tabs-toggle", body: "tabs-body", defaultOpen: true },
  { toggle: "settings-toggle", body: "settings-body", defaultOpen: false },
  { toggle: "more-toggle", body: "more-body", defaultOpen: false },
  { toggle: "sessions-toggle", body: "sessions-body", defaultOpen: false },
  { toggle: "stats-toggle", body: "stats-body", defaultOpen: false },
];
const SECTION_BY_TOGGLE = new Map(SECTIONS.map((s) => [s.toggle, s]));

function applySectionState(toggleId, isOpen) {
  const section = SECTION_BY_TOGGLE.get(toggleId);
  if (!section) return;
  const body = document.getElementById(section.body);
  const toggle = document.getElementById(toggleId);
  if (!body || !toggle) return;
  body.classList.toggle("open", isOpen);
  toggle.setAttribute("aria-expanded", String(isOpen));
}

async function loadSectionState() {
  const result = await chrome.storage.local.get(SECTION_STATE_KEY);
  const stored = result[SECTION_STATE_KEY] || {};
  for (const s of SECTIONS) {
    applySectionState(s.toggle, stored[s.toggle] ?? s.defaultOpen);
  }
}

async function persistSectionState(toggleId, isOpen) {
  const result = await chrome.storage.local.get(SECTION_STATE_KEY);
  const stored = result[SECTION_STATE_KEY] || {};
  stored[toggleId] = isOpen;
  await chrome.storage.local.set({ [SECTION_STATE_KEY]: stored });
}

function setupCollapsible(toggleId, bodyId) {
  const toggle = document.getElementById(toggleId);
  const body = document.getElementById(bodyId);
  if (!toggle || !body) return;

  toggle.addEventListener("click", async () => {
    const willOpen = !body.classList.contains("open");
    applySectionState(toggleId, willOpen);
    await persistSectionState(toggleId, willOpen);
  });
}

// --- Core Functions ---

// Load current settings into UI
async function loadSettings() {
  const settings = await getSettings();
  elements.timerSelect.value = settings.unloadDelayMinutes;
  elements.thresholdSelect.value = settings.memoryThresholdPercent;
}

// Update stats strip display, except PROTECTED (see updateFilterCounts)
async function updateStats() {
  // Batch all async operations
  const [allTabs, statsResult, settings, memoryInfo] = await Promise.all([
    chrome.tabs.query({}),
    chrome.storage.local.get(STORAGE_KEYS.STATS),
    getSettings(),
    sendCommand("get-memory-info"),
  ]);

  const discardedCount = allTabs.filter((t) => t.discarded).length;
  elements.statSleeping.textContent = discardedCount;

  // Use formatBytes from utils.js
  if (statsResult.stats?.memorySaved) {
    elements.statSaved.textContent = `~${formatBytes(statsResult.stats.memorySaved)}`;
  } else {
    elements.statSaved.textContent = "—";
  }

  // Display RAM usage with threshold indicator
  if (memoryInfo) {
    const used = memoryInfo.capacity - memoryInfo.availableCapacity;
    const usagePercent = Math.round((used / memoryInfo.capacity) * 100);
    elements.statRamUsage.textContent = `${usagePercent}%`;

    // Highlight if above threshold
    const threshold = settings.memoryThresholdPercent || 0;
    if (threshold > 0 && usagePercent >= threshold) {
      elements.ramStat.classList.add("warning");
      elements.ramStat.title = t("ramAboveThreshold", [`${usagePercent}%`, `${threshold}%`]);
    } else {
      elements.ramStat.classList.remove("warning");
      elements.ramStat.title = `${t("systemRamUsage")}: ${usagePercent}%`;
    }
  }
}

// --- Global Pause Bar ---

// Remaining pause time as a short label, e.g. "45m" or "1h20m".
function formatPauseRemaining(until) {
  return formatMinutesShort(Math.max(0, Math.ceil((until - Date.now()) / 60000)));
}

async function renderPauseBar() {
  const info = await sendCommand("get-pause-info");
  const paused = Boolean(info?.paused);
  // The .paused class alone drives which control shows (see popup.css);
  // JS only sets the class plus the icon and labels.
  elements.pauseBar.classList.toggle("paused", paused);

  if (paused) {
    elements.pauseDropdown.classList.remove("open");
    elements.pauseStatusIcon.setAttribute("data-icon", "pause");
    elements.pauseTitle.textContent = t("pausePausedTitle") || "Auto-suspend paused";
    elements.pauseSubtitle.textContent =
      info.until === -1
        ? t("pauseUntilResume") || "Until you resume"
        : t("pauseResumesIn", [formatPauseRemaining(info.until)]);
  } else {
    elements.pauseStatusIcon.setAttribute("data-icon", "zap");
    elements.pauseTitle.textContent = t("pauseActiveTitle") || "Auto-suspend on";
    elements.pauseSubtitle.textContent = t("pauseActiveSubtitle") || "Tabs suspend automatically";
  }
  injectIcons();
}

// --- Site Whitelist Bar ---

let currentSiteHostname = "";

async function renderSiteWhitelistBar() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !isSafeHttpUrl(tab.url)) {
    elements.siteWhitelistBar.style.display = "none";
    return;
  }

  const hostname = getHostname(tab.url);
  if (!hostname) {
    elements.siteWhitelistBar.style.display = "none";
    return;
  }

  currentSiteHostname = hostname;
  const settings = await getSettings();
  const isWhitelisted = settings.whitelist.includes(hostname);

  elements.siteWhitelistDomain.textContent = hostname;
  const faviconUrl = faviconUrlFor(tab.url);
  if (faviconUrl) {
    elements.siteWhitelistFavicon.src = faviconUrl;
    elements.siteWhitelistFavicon.style.display = "";
    attachFaviconErrorHandlers(elements.siteWhitelistBar, ".site-whitelist-favicon");
  } else {
    elements.siteWhitelistFavicon.style.display = "none";
  }

  updateWhitelistBtnState(isWhitelisted);
  elements.siteWhitelistBar.style.display = "";
  injectIcons();
}

function updateWhitelistBtnState(isWhitelisted) {
  elements.siteWhitelistIcon.innerHTML = isWhitelisted
    ? icon("shieldCheck", 14)
    : icon("shield", 14);
  elements.siteWhitelistLabel.textContent = isWhitelisted
    ? t("whitelistedClickRemove") || "Whitelisted"
    : t("neverUnloadSite") || "Never unload";
  elements.siteWhitelistStatus.textContent = isWhitelisted
    ? t("whitelistedStatus") || "Whitelisted - won't be unloaded"
    : t("activeStatus") || "Active";
  elements.siteWhitelistBtn.classList.toggle("active", isWhitelisted);
}

let lastTabGroupsKey = "";
const TAB_GROUP_ID_NONE = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;

async function loadTabGroups() {
  try {
    const settings = await getSettings();
    if (!settings.enableTabGroups || !chrome.tabGroups) {
      elements.tabGroupsSection.classList.add("hidden");
      lastTabGroupsKey = "hidden";
      return;
    }

    const [tabs, allGroups] = await Promise.all([
      chrome.tabs.query({ currentWindow: true }),
      chrome.tabGroups.query({}),
    ]);

    const counts = new Map();
    for (const tab of tabs) {
      if (tab.groupId !== TAB_GROUP_ID_NONE) {
        counts.set(tab.groupId, (counts.get(tab.groupId) ?? 0) + 1);
      }
    }

    const groups = allGroups.filter((g) => counts.has(g.id));
    if (groups.length === 0) {
      elements.tabGroupsSection.classList.add("hidden");
      lastTabGroupsKey = "hidden";
      return;
    }

    // Skip DOM rebuild when nothing visible changed; preserves user's current selection.
    const key = groups.map((g) => `${g.id}:${g.title ?? ""}:${counts.get(g.id)}`).join("|");
    if (key === lastTabGroupsKey) {
      elements.tabGroupsSection.classList.remove("hidden");
      return;
    }
    lastTabGroupsKey = key;

    elements.tabGroupSelect.innerHTML = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = t("selectTabGroup");
    elements.tabGroupSelect.appendChild(placeholder);

    for (const group of groups) {
      const option = document.createElement("option");
      option.value = group.id;
      const title = group.title || t("untitledTabGroup", [String(group.id)]);
      option.textContent = `${title} (${counts.get(group.id)})`;
      elements.tabGroupSelect.appendChild(option);
    }

    elements.tabGroupsSection.classList.remove("hidden");
  } catch (err) {
    console.error("[TabRest] loadTabGroups failed:", err);
    elements.tabGroupsSection.classList.add("hidden");
  } finally {
    // This section sits above the tab list, so showing or hiding it moves the rows.
    keepSnoozeMenuOpen();
  }
}

// Current filter, search query, and cached tabs
let currentFilter = "all";
let searchQuery = "";
let cachedTabs = [];

// Get tab filter category
function getTabCategory(tab) {
  if (tab.discarded) return "sleeping";
  if (tab.isSnoozed) return "snoozed";
  // Match the badge: pinned tabs always count as protected (even when unloadPinnedTabs=true
  // makes them eligible for unloading), so the filter chip and badge stay in sync.
  if (tab.isProtected || tab.pinned) return "protected";
  return "active";
}

// Update filter counts, and PROTECTED in the stats strip, which is the same number
function updateFilterCounts(tabs) {
  const counts = { all: tabs.length, sleeping: 0, snoozed: 0, protected: 0 };
  for (const tab of tabs) {
    const category = getTabCategory(tab);
    if (category === "sleeping") counts.sleeping++;
    else if (category === "snoozed") counts.snoozed++;
    else if (category === "protected") counts.protected++;
  }
  elements.filterCountAll.textContent = counts.all;
  elements.filterCountSleeping.textContent = counts.sleeping;
  elements.filterCountSnoozed.textContent = counts.snoozed;
  elements.filterCountProtected.textContent = counts.protected;
  elements.statProtected.textContent = counts.protected;

  setChipDisabled("sleeping", counts.sleeping === 0);
  setChipDisabled("snoozed", counts.snoozed === 0);
  setChipDisabled("protected", counts.protected === 0);
}

function setChipDisabled(filter, disabled) {
  const chip = document.querySelector(`.filter-chip[data-filter="${filter}"]`);
  if (!chip) return;
  chip.classList.toggle("disabled", disabled);
  chip.disabled = disabled;
}

// Apply search query (case-insensitive substring on title or url)
function applySearch(tabs) {
  if (!searchQuery) return tabs;
  const q = searchQuery.toLowerCase();
  return tabs.filter(
    (t) => (t.title || "").toLowerCase().includes(q) || (t.url || "").toLowerCase().includes(q),
  );
}

// Filter tabs by current chip filter, then by search query (AND composition).
// Filter chip counts intentionally reflect pre-search totals - they represent
// category sizes, not visible result count.
function filterTabs(tabs) {
  const filtered =
    currentFilter === "all" ? tabs : tabs.filter((tab) => getTabCategory(tab) === currentFilter);
  return applySearch(filtered);
}

// Generate HTML for a single tab item
function renderTabItem(tab) {
  const statusBadge = getStatusBadge(tab);
  const favicon =
    safeFaviconImg(tab.url, "tab-favicon") ||
    `<span class="tab-favicon-placeholder">${icon("globe", 14)}</span>`;
  const title = escapeHtml(tab.title);
  const hostname = escapeHtml(getHostname(tab.url));
  const snoozeBtn = renderSnoozeButton(tab, hostname);

  return `
    <div class="tab-item ${tab.active ? "active" : ""} ${tab.discarded ? "discarded" : ""}"
         data-tab-id="${tab.id}"
         title="${title}">
      <div class="tab-info">
        ${favicon}
        <div class="tab-details">
          <span class="tab-title">${title}</span>
          <span class="tab-hostname">${hostname}</span>
        </div>
      </div>
      <div class="tab-status">
        ${snoozeBtn}
        ${!tab.active && !tab.discarded ? `<button class="tab-unload-btn" data-tab-id="${tab.id}" title="${tab.isProtected ? tooltip("forceUnloadTab") : tooltip("unloadTab")}">${icon("moon", 14)}</button>` : ""}
        ${statusBadge}
      </div>
    </div>
  `;
}

function renderSnoozeButton(tab, hostname) {
  if (tab.active || tab.discarded) return "";
  if (tab.isSnoozed) {
    const snoozeType = escapeHtml(tab.snoozeInfo?.type || "tab");
    const snoozeDomain = escapeHtml(tab.snoozeInfo?.domain || "");
    return `<button class="tab-snooze-btn unsnooze" data-tab-id="${tab.id}" data-snooze-type="${snoozeType}" data-snooze-domain="${snoozeDomain}" title="${tooltip("cancelSnooze")}">${icon("play", 14)}</button>`;
  }
  return `<div class="snooze-dropdown">
          <button class="tab-snooze-btn" data-tab-id="${tab.id}" title="${tooltip("snooze")}">${icon("pause", 14)}</button>
          <div class="snooze-menu">
            <button data-tab-id="${tab.id}" data-minutes="30">${formatUnit(30, "minute", "short")}</button>
            <button data-tab-id="${tab.id}" data-minutes="60">${formatUnit(1, "hour")}</button>
            <button data-tab-id="${tab.id}" data-minutes="120">${formatUnit(2, "hour")}</button>
            <hr>
            <button data-tab-id="${tab.id}" data-domain="${hostname}" data-minutes="60">${t("snoozeSiteFor", [formatMinutesShort(60)])}</button>
          </div>
        </div>`;
}

function closeSnoozeMenus() {
  for (const d of document.querySelectorAll(".snooze-dropdown.open")) {
    d.classList.remove("open");
  }
}

// The menu is position: fixed so the scrolling tab list cannot clip it, which means
// its place on screen has to be worked out from its button.
function placeSnoozeMenu(dropdown) {
  const menu = dropdown.querySelector(".snooze-menu");
  const btn = dropdown.querySelector(".tab-snooze-btn").getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = menu;
  const gapAbove = 4;

  let top = btn.bottom;
  if (top + height > window.innerHeight) {
    const above = btn.top - gapAbove - height;
    // Neither side has room: keep every option on screen, even over the button.
    top = above >= 0 ? above : Math.max(0, window.innerHeight - height);
  }
  menu.style.top = `${top}px`;
  menu.style.left = `${Math.max(0, btn.right - width)}px`;
}

function isSnoozeButtonInView(dropdown) {
  const btn = dropdown.querySelector(".tab-snooze-btn").getBoundingClientRect();
  const list = elements.tabList.getBoundingClientRect();
  const visibleTop = Math.max(list.top, 0);
  const visibleBottom = Math.min(list.bottom, window.innerHeight);
  return btn.bottom > visibleTop && btn.top < visibleBottom;
}

// Keep an open menu next to its button, or close it once the button is out of view.
function followSnoozeButton() {
  const dropdown = document.querySelector(".snooze-dropdown.open");
  if (!dropdown) return;
  if (isSnoozeButtonInView(dropdown)) {
    dropdown.classList.remove("row-moved-away");
    placeSnoozeMenu(dropdown);
  } else if (!dropdown.classList.contains("row-moved-away")) {
    closeSnoozeMenus();
  }
}

// Same after a refresh, which can move the row out of view, e.g. to the top when the tab
// is pinned. The user did not leave the menu then, so it stays open where it is.
function keepSnoozeMenuOpen() {
  const dropdown = document.querySelector(".snooze-dropdown.open");
  if (dropdown && !isSnoozeButtonInView(dropdown)) dropdown.classList.add("row-moved-away");
  followSnoozeButton();
}

// Open the menu of a row drawn again if it was open in the old row
function carryOverSnoozeMenu(oldRow, newRow) {
  const from = oldRow.querySelector(".snooze-dropdown.open");
  const to = newRow?.querySelector(".snooze-dropdown");
  if (!from || !to) return;
  to.className = from.className;
  to.querySelector(".snooze-menu").style.cssText = from.querySelector(".snooze-menu").style.cssText;
}

// The button in a row that takes the place of one in the old version of that row. Snooze
// and Cancel snooze share a place, so cancelling with the keyboard keeps the focus there.
function findSameButton(row, button) {
  return [...row.querySelectorAll("button")].find(
    (other) =>
      other.classList[0] === button.classList[0] &&
      other.dataset.minutes === button.dataset.minutes &&
      "domain" in other.dataset === "domain" in button.dataset,
  );
}

// Taking a row off the page, even just to move it, drops the keyboard focus inside it
function restoreRowFocus(row, focused) {
  const target = row.contains(focused) ? focused : findSameButton(row, focused);
  if (target && target !== document.activeElement) target.focus({ preventScroll: true });
}

// Rows in the tab list now: tab id -> { html, favIconUrl, row }
let tabRows = new Map();

function showTabListMessage(key) {
  tabRows = new Map();
  elements.tabList.innerHTML = `<div class="tab-item-empty">${escapeHtml(t(key))}</div>`;
}

function createTabRow(html, favIconUrl) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const row = template.content.firstElementChild;
  attachFaviconErrorHandlers(row, ".tab-favicon");
  return { html, favIconUrl, row };
}

// Render filtered tabs to DOM. The list refreshes while the user works in it, so only
// rows that changed are drawn again: the scroll position, an open menu and the keyboard
// focus stay.
function renderFilteredTabs(tabs) {
  if (tabs.length === 0) {
    showTabListMessage("noTabsMatchFilter");
    return;
  }

  if (tabRows.size === 0) elements.tabList.innerHTML = ""; // May hold a message
  const nextRows = new Map();
  for (const tab of tabs) {
    const html = renderTabItem(tab);
    const shown = tabRows.get(tab.id);
    // The HTML asks Chrome for the icon by page address, so it stays the same for a new icon
    const unchanged = shown?.html === html && shown.favIconUrl === tab.favIconUrl;
    nextRows.set(tab.id, unchanged ? shown : createTabRow(html, tab.favIconUrl));
  }

  const focused = document.activeElement;
  const focusedRow = focused?.closest(".tab-item");
  let focusedId = null;
  for (const [id, { row }] of tabRows) {
    if (row === focusedRow) focusedId = id;
    const newRow = nextRows.get(id)?.row;
    if (newRow === row) continue;
    carryOverSnoozeMenu(row, newRow);
    row.remove();
  }

  let next = elements.tabList.firstElementChild;
  for (const { row } of nextRows.values()) {
    if (row === next) next = next.nextElementSibling;
    else elements.tabList.insertBefore(row, next);
  }
  tabRows = nextRows;
  if (nextRows.has(focusedId)) restoreRowFocus(nextRows.get(focusedId).row, focused);
  keepSnoozeMenuOpen();
}

let tabListRequests = 0;
let shownTabListRequest = 0;

// Render tab list with status indicators
async function renderTabList() {
  tabListRequests += 1;
  const request = tabListRequests;
  const tabs = await sendWindowCommand("get-tabs-with-status");
  // Checking forms takes time, so an answer can arrive after that of a later request
  if (request < shownTabListRequest) return;
  shownTabListRequest = request;
  if (!tabs) {
    showTabListMessage("tabListFailed");
    return;
  }

  cachedTabs = tabs;
  updateFilterCounts(tabs);
  renderFilteredTabs(filterTabs(tabs));
}

// Render sessions list
async function renderSessions() {
  const sessions = await sendCommand("get-sessions");

  if (!sessions?.length) {
    elements.sessionList.innerHTML = "";
    return;
  }

  elements.sessionList.innerHTML = sessions
    .map((s) => {
      const favicons = s.tabs
        .slice(0, 4)
        .map((tab) => safeFaviconImg(tab.url))
        .join("");

      return `
      <div class="session-card" data-session-id="${escapeHtml(s.id)}">
        <div class="session-favicon-stack">${favicons}</div>
        <div class="session-info">
          <div class="session-name" title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</div>
          <div class="session-meta">${t("nTabs", [String(s.tabs.length)])} · ${formatRelativeTime(s.createdAt)}</div>
        </div>
        <div class="session-actions">
          <button class="btn btn-sm session-restore" data-id="${escapeHtml(s.id)}" title="${tooltip("openTabs")}">
            <span data-icon="play"></span>
          </button>
          <button class="btn btn-sm session-delete" data-id="${escapeHtml(s.id)}" title="${tooltip("deleteSession")}">
            <span data-icon="trash"></span>
          </button>
        </div>
      </div>
    `;
    })
    .join("");

  attachFaviconErrorHandlers(elements.sessionList, ".session-favicon-stack img");

  injectIcons();
}

// Render detailed stats section
async function renderDetailedStats() {
  const stats = await sendCommand("get-stats");
  if (!stats) return;

  elements.statToday.textContent = stats.totalTabsSuspendedToday || 0;
  elements.statAllTime.textContent = stats.totalTabsSuspended || 0;

  // Format RAM
  const ramMb = stats.estimatedRamSaved || 0;
  elements.statRam.textContent =
    ramMb >= 1024 ? `~${(ramMb / 1024).toFixed(1)} GB` : `~${ramMb} MB`;

  // Format member since
  if (stats.installDate) {
    elements.statMemberSince.textContent = new Date(stats.installDate).toLocaleDateString(
      undefined,
      {
        month: "short",
        day: "numeric",
        year: "numeric",
      },
    );
  }
}

// Review prompt URLs
const REVIEW_URL =
  "https://chromewebstore.google.com/detail/tabrest-rest-your-tabs-fr/agajndkecodedlklmpnjgikglkpeopib/reviews";
const ISSUES_URL = "https://github.com/lamngockhuong/tabrest/issues";
const NEW_BUG_ISSUE_URL =
  "https://github.com/lamngockhuong/tabrest/issues/new?template=bug_report.md";

// The item in the slot at the bottom, chosen once per open
let infoItem = null;

const INFO_ELEMENTS = {
  review: () => elements.reviewPrompt,
  promo: () => {
    const product = pickPromo();
    elements.promoLink.href = promoUrl(product);
    elements.promoName.textContent = product.name;
    elements.promoDesc.textContent = t(product.descKey);
    return elements.promo;
  },
};

async function showInfoSlot() {
  infoItem = pickInfoItem(await chrome.storage.local.get(INFO_SLOT_KEYS));
  if (!infoItem) return;
  INFO_ELEMENTS[infoItem.id]().hidden = false;
  elements.infoSlot.hidden = false;
}

function hideInfoSlot() {
  elements.infoSlot.hidden = true;
}

// Hides the slot only once saved: after a failed save the item would come back on
// the next open, so it stays for the user to try again
async function closeInfoItem() {
  try {
    const state = await chrome.storage.local.get(INFO_SLOT_KEYS);
    await chrome.storage.local.set(dismissChanges(infoItem, state));
    hideInfoSlot();
  } catch (error) {
    console.warn("[Popup] Failed to save the closed item:", error);
  }
}

async function readPendingHostPermFlags() {
  const { pendingHostPermBanner } = await chrome.storage.local.get("pendingHostPermBanner");
  return Array.isArray(pendingHostPermBanner) && pendingHostPermBanner.length
    ? pendingHostPermBanner
    : null;
}

async function checkFormPermBanner() {
  if (!(await readPendingHostPermFlags())) return;
  elements.formPermBanner.style.display = "flex";
  injectIcons();
}

async function dismissFormPermBanner() {
  elements.formPermBanner.style.display = "none";
  await chrome.storage.local.remove("pendingHostPermBanner");
}

async function handleFormPermGrant() {
  const flags = await readPendingHostPermFlags();
  const granted = await requestHostPermission();
  if (granted && flags?.length) {
    const settings = await getSettings();
    for (const key of flags) settings[key] = true;
    await saveSettings(settings);
    showToast(t("formPermGranted"));
  }
  await dismissFormPermBanner();
}

// Setup event listeners
function setupEventListeners() {
  // Settings button
  elements.settingsBtn.addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });

  // Open side panel button. Call open() first (no await) to keep the user-gesture token.
  elements.sidePanelBtn?.addEventListener("click", () => {
    if (!chrome.sidePanel || currentWindowId === null) return;
    chrome.sidePanel
      .open({ windowId: currentWindowId })
      .then(() => window.close())
      .catch((e) => console.error("[TabRest] Failed to open side panel:", e));
  });

  // Theme toggle button
  elements.themeToggle.addEventListener("click", async () => {
    const newTheme = await toggleTheme();
    updateThemeIcon(elements.themeIcon, elements.themeToggle, newTheme);
  });

  // Copy tabs button
  elements.copyTabs.addEventListener("click", async (e) => {
    e.stopPropagation();
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const tabListText = tabs.map((tab) => `${tab.title}\n${tab.url}`).join("\n\n");
    await navigator.clipboard.writeText(tabListText);
    showToast(t("tabListCopied"));
  });

  // Refresh tabs button
  elements.refreshTabs.addEventListener("click", async (e) => {
    e.stopPropagation();
    await Promise.all([renderTabList(), updateStats()]);
    showToast(t("refreshed"));
  });

  function clearSearch() {
    searchQuery = "";
    elements.tabSearchInput.value = "";
    renderFilteredTabs(filterTabs(cachedTabs));
  }

  elements.toggleSearch.addEventListener("click", async (e) => {
    e.stopPropagation();
    const willHide = !elements.tabSearchRow.classList.contains("hidden");
    if (willHide) {
      clearSearch();
      elements.tabSearchRow.classList.add("hidden");
      return;
    }
    // Search input lives inside the Tabs collapsible - force it open so the input is visible
    const tabsBody = document.getElementById("tabs-body");
    if (tabsBody && !tabsBody.classList.contains("open")) {
      applySectionState("tabs-toggle", true);
      await persistSectionState("tabs-toggle", true);
    }
    elements.tabSearchRow.classList.remove("hidden");
    elements.tabSearchInput.focus();
  });

  let searchDebounce = null;
  elements.tabSearchInput.addEventListener("input", () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      searchQuery = elements.tabSearchInput.value.trim();
      renderFilteredTabs(filterTabs(cachedTabs));
    }, 50);
  });

  elements.tabSearchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      clearSearch();
      elements.tabSearchRow.classList.add("hidden");
      elements.toggleSearch.focus();
    }
  });

  // Filter chips click handler
  elements.tabFilters.addEventListener("click", (e) => {
    const chip = e.target.closest(".filter-chip");
    if (!chip || chip.disabled) return;

    // Update active state
    for (const c of document.querySelectorAll(".filter-chip")) {
      c.classList.remove("active");
    }
    chip.classList.add("active");

    // Apply filter and re-render
    currentFilter = chip.dataset.filter;
    renderFilteredTabs(filterTabs(cachedTabs));
  });

  // Setup collapsible sections
  setupCollapsible("tabs-toggle", "tabs-body");
  setupCollapsible("settings-toggle", "settings-body");
  setupCollapsible("more-toggle", "more-body");
  setupCollapsible("sessions-toggle", "sessions-body");
  setupCollapsible("stats-toggle", "stats-body");

  // Tab list event delegation
  elements.tabList.addEventListener("click", async (e) => {
    const item = e.target.closest(".tab-item");
    if (!item) return;

    const snoozeBtn = e.target.closest(".tab-snooze-btn");
    if (snoozeBtn && !snoozeBtn.classList.contains("unsnooze")) {
      e.stopPropagation();
      const dropdown = snoozeBtn.closest(".snooze-dropdown");
      if (dropdown) {
        closeSnoozeMenus();
        dropdown.classList.remove("row-moved-away");
        // Open first: a hidden menu has no size to measure.
        dropdown.classList.add("open");
        placeSnoozeMenu(dropdown);
      }
      return;
    }

    // Handle unsnooze
    const unsnoozeBtn = e.target.closest(".unsnooze");
    if (unsnoozeBtn) {
      e.stopPropagation();
      const tabId = Number.parseInt(unsnoozeBtn.dataset.tabId, 10);
      const snoozeType = unsnoozeBtn.dataset.snoozeType;
      const snoozeDomain = unsnoozeBtn.dataset.snoozeDomain;

      if (snoozeType === "domain" && snoozeDomain) {
        await sendCommand("cancel-domain-snooze", { domain: snoozeDomain });
      } else {
        await sendCommand("cancel-tab-snooze", { tabId });
      }
      await renderTabList();
      showToast(t("snoozeRemoved") || "Snooze removed");
      return;
    }

    // Handle snooze menu item click
    if (e.target.closest(".snooze-menu button")) {
      e.stopPropagation();
      const btn = e.target.closest(".snooze-menu button");
      const tabId = Number.parseInt(btn.dataset.tabId, 10);
      const minutes = Number.parseInt(btn.dataset.minutes, 10);
      const domain = btn.dataset.domain;

      if (domain) {
        await sendCommand("snooze-domain", { domain, minutes });
        showToast(t("domainSnoozed") || `Site snoozed for ${minutes} min`);
      } else {
        await sendCommand("snooze-tab", { tabId, minutes });
        showToast(t("tabSnoozed") || `Tab snoozed for ${minutes} min`);
      }

      closeSnoozeMenus();
      await renderTabList();
      return;
    }

    const unloadBtn = e.target.closest(".tab-unload-btn");
    if (unloadBtn) {
      e.stopPropagation();
      const tabId = Number.parseInt(unloadBtn.dataset.tabId, 10);
      await sendCommand("unload-tab", { tabId });
      await Promise.all([renderTabList(), updateStats()]);
      showToast(t("tabUnloaded"));
    } else if (!e.target.closest(".snooze-dropdown")) {
      const tabId = Number.parseInt(item.dataset.tabId, 10);
      await chrome.tabs.update(tabId, { active: true });
      if (!isSidePanel()) window.close();
    }
  });

  // Close snooze dropdowns when clicking outside. Capture phase: some header buttons
  // stop propagation, and the search button moves the list from under an open menu.
  document.addEventListener(
    "click",
    (e) => {
      if (!e.target.closest(".snooze-dropdown")) closeSnoozeMenus();
    },
    true,
  );

  // Capture phase again: scroll events from the tab list do not bubble.
  document.addEventListener("scroll", followSnoozeButton, true);
  window.addEventListener("resize", followSnoozeButton);

  // Quick action buttons - unified handler
  const handleUnloadAction = async (command, data = {}) => {
    const result = await sendWindowCommand(command, data);
    if (command === "unload-current") {
      const blockedKey = UNLOAD_BLOCKED_MESSAGE_KEYS[result?.reason] ?? "cannotUnloadActive";
      showToast(t(result?.unloaded ? "tabUnloaded" : blockedKey));
    } else {
      showToast(t("tabsUnloaded", [result || 0]));
    }
    renderTabList();
    updateStats();
  };

  document
    .getElementById("unload-current")
    .addEventListener("click", () => handleUnloadAction("unload-current"));
  document
    .getElementById("unload-others")
    .addEventListener("click", () => handleUnloadAction("unload-others"));
  document
    .getElementById("unload-right")
    .addEventListener("click", () => handleUnloadAction("unload-right"));
  document
    .getElementById("unload-left")
    .addEventListener("click", () => handleUnloadAction("unload-left"));

  document.getElementById("unload-group")?.addEventListener("click", () => {
    const groupId = Number.parseInt(elements.tabGroupSelect.value, 10);
    if (groupId) handleUnloadAction("unload-group", { groupId });
  });

  document.getElementById("close-duplicates")?.addEventListener("click", async () => {
    const result = await sendWindowCommand("close-duplicates");
    if (!result || result.closed === 0) {
      showToast(t("noDuplicatesFound"));
    } else {
      showToast(t("closedNDuplicates", [String(result.closed)]));
    }
    await Promise.all([renderTabList(), updateStats()]);
  });

  // Quick settings
  elements.timerSelect.addEventListener("change", async (e) => {
    const settings = await getSettings();
    settings.unloadDelayMinutes = Number.parseInt(e.target.value, 10);
    await saveSettings(settings);
    await renderTabList();
    showToast(t("timerUpdated"));
  });

  elements.thresholdSelect.addEventListener("change", async (e) => {
    const settings = await getSettings();
    settings.memoryThresholdPercent = Number.parseInt(e.target.value, 10);
    await saveSettings(settings);
    showToast(t("thresholdUpdated"));
  });

  // Reset settings to defaults (inline confirm to avoid Chrome popup clipping)
  elements.resetSettings.addEventListener("click", () => {
    elements.resetSettings.style.display = "none";
    elements.resetConfirmGroup.style.display = "";
  });

  elements.resetCancel.addEventListener("click", () => {
    elements.resetConfirmGroup.style.display = "none";
    elements.resetSettings.style.display = "";
  });

  elements.resetConfirm.addEventListener("click", async () => {
    await saveSettings({ ...SETTINGS_DEFAULTS });
    await Promise.all([loadSettings(), renderTabList(), renderSiteWhitelistBar(), updateStats()]);
    elements.resetConfirmGroup.style.display = "none";
    elements.resetSettings.style.display = "";
    showToast(t("settingsReset") || "Settings reset to defaults");
  });

  // Session save button
  elements.btnSaveSession.addEventListener("click", async () => {
    const result = await sendWindowCommand("save-session", {
      name: elements.sessionNameInput.value.trim(),
    });

    if (result.success) {
      elements.sessionNameInput.value = "";
      showToast(t("sessionSaved"));
      renderSessions();
    } else {
      showToast(result.error || t("failedToSave"));
    }
  });

  // Session export - copy current sessions as JSON to clipboard
  elements.exportSessions?.addEventListener("click", async () => {
    const sessions = (await sendCommand("get-sessions")) || [];
    try {
      await exportPayload("sessions", { sessions });
      showToast(t("exportedToClipboard"));
    } catch {
      showToast(t("exportFailed"));
    }
  });

  // Session import - parse pasted JSON, additive merge by name
  elements.importSessions?.addEventListener("click", async () => {
    const text = prompt(t("pasteImportJson"));
    if (!text) return;
    const result = parseImport(text, "sessions");
    if (!result.ok) {
      showToast(t(`importFailed_${result.error}`));
      return;
    }
    const res = await sendCommand("import-sessions", { sessions: result.data.sessions });
    showToast(t("importedNAdded", [String(res?.added || 0), String(res?.skipped || 0)]));
    await renderSessions();
  });

  // Session list event delegation
  elements.sessionList.addEventListener("click", async (e) => {
    const restoreBtn = e.target.closest(".session-restore");
    const deleteBtn = e.target.closest(".session-delete");

    if (restoreBtn) {
      const id = restoreBtn.dataset.id;
      const result = await sendWindowCommand("restore-session", { id, mode: "open" });
      showToast(result.success ? t("restoredTabs", [result.count]) : result.error);
    }

    if (deleteBtn) {
      const id = deleteBtn.dataset.id;
      await sendCommand("delete-session", { id });
      renderSessions();
      showToast(t("sessionDeleted"));
    }
  });

  // Info slot handlers. Opening a tab closes the popup, so save first.
  elements.reviewYes.addEventListener("click", async () => {
    try {
      await chrome.storage.local.set({ reviewPromptCompleted: true });
      hideInfoSlot();
    } catch (error) {
      console.warn("[Popup] Failed to save the review state:", error);
    }
    chrome.tabs.create({ url: REVIEW_URL });
  });

  elements.reviewNo.addEventListener("click", async () => {
    await closeInfoItem();
    chrome.tabs.create({ url: ISSUES_URL });
  });

  elements.reviewDismiss.addEventListener("click", closeInfoItem);
  elements.promoDismiss.addEventListener("click", closeInfoItem);

  // Site whitelist toggle
  elements.siteWhitelistBtn?.addEventListener("click", async () => {
    if (!currentSiteHostname) return;
    const result = await sendCommand("toggle-whitelist", { hostname: currentSiteHostname });
    updateWhitelistBtnState(result.whitelisted);
    showToast(
      result.whitelisted
        ? t("siteWhitelisted") || "Site whitelisted"
        : t("siteRemovedFromWhitelist") || "Site removed from whitelist",
    );
    await renderTabList();
  });

  // Global pause bar handlers
  elements.pauseBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    elements.pauseDropdown.classList.toggle("open");
  });

  elements.pauseMenu?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-minutes]");
    if (!btn) return;
    const minutes = Number.parseInt(btn.dataset.minutes, 10);
    await sendCommand("set-pause", { minutes });
    elements.pauseDropdown.classList.remove("open");
    await Promise.all([renderPauseBar(), renderTabList()]);
    showToast(t("pausedToast") || "Auto-suspend paused");
  });

  elements.resumeBtn?.addEventListener("click", async () => {
    await sendCommand("clear-pause");
    await Promise.all([renderPauseBar(), renderTabList()]);
    showToast(t("resumedToast") || "Auto-suspend resumed");
  });

  // Close pause dropdown when clicking outside
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".pause-dropdown")) {
      elements.pauseDropdown?.classList.remove("open");
    }
  });

  // Form permission recovery banner handlers
  elements.formPermGrant?.addEventListener("click", handleFormPermGrant);
  elements.formPermDismiss?.addEventListener("click", dismissFormPermBanner);

  // Bug report modal handlers
  let cachedDiagnostics = null;

  elements.reportBugBtn?.addEventListener("click", async () => {
    cachedDiagnostics = await collectDiagnostics();
    elements.diagnosticsPreview.textContent = formatDiagnosticsJSON(cachedDiagnostics);
    const settings = await getSettings();
    const consentOn = settings.enableErrorReporting === true;
    elements.sendToSentryBtn.hidden = !consentOn;
    elements.sentryDisabledHint.hidden = consentOn;
    elements.bugReportModal.style.display = "flex";
  });

  elements.modalClose?.addEventListener("click", () => {
    elements.bugReportModal.style.display = "none";
  });

  elements.bugReportModal?.addEventListener("click", (e) => {
    if (e.target === elements.bugReportModal) {
      elements.bugReportModal.style.display = "none";
    }
  });

  elements.copyForGithub?.addEventListener("click", async () => {
    // Sanitize user description to prevent accidental PII sharing
    const description = sanitizeString(elements.bugDescription.value.trim());
    const text = formatDiagnosticsText(cachedDiagnostics);
    const fullReport = description ? `## Description\n${description}\n\n${text}` : text;

    try {
      await navigator.clipboard.writeText(fullReport);
      showToast(t("copiedToClipboard") || "Copied! Paste in GitHub issue.");
    } catch {
      showToast(t("copyFailed"));
    }
    chrome.tabs.create({ url: NEW_BUG_ISSUE_URL });
    elements.bugReportModal.style.display = "none";
    elements.bugDescription.value = "";
  });

  elements.sendToSentryBtn?.addEventListener("click", async () => {
    if (!cachedDiagnostics) return;
    const description = sanitizeString(elements.bugDescription.value.trim());
    elements.sendToSentryBtn.disabled = true;
    try {
      const response = await chrome.runtime.sendMessage({
        command: REPORTER_COMMANDS.REPORT_BUG,
        description,
        diagnostics: cachedDiagnostics,
      });
      if (response?.ok === true) {
        showToast(t("reportSentSuccess") || "Report sent. Thank you!");
        elements.bugReportModal.style.display = "none";
        elements.bugDescription.value = "";
      } else if (response?.reason === REPORT_REASONS.COOLDOWN) {
        showToast(t("reportCooldown") || "Please wait a minute before sending another report.");
      } else if (response?.reason === REPORT_REASONS.DAILY_CAP) {
        showToast(t("reportDailyCap") || "Daily report limit reached. Use GitHub copy instead.");
      } else {
        showToast(t("reportSentFailed") || "Failed to send. Try GitHub copy instead.");
      }
    } catch {
      showToast(t("reportSentFailed") || "Failed to send. Try GitHub copy instead.");
    } finally {
      elements.sendToSentryBtn.disabled = false;
    }
  });

  elements.openOptionsLink?.addEventListener("click", (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });
}

// --- Initialize ---

async function init() {
  // Lets popup.css drop the fixed popup width. The panel can be any height, so a
  // media query alone cannot tell it from the popup.
  document.documentElement.classList.toggle("side-panel", isSidePanel());

  // Before anything asynchronous, so the page never shows in English first
  localizeHtml();

  // Initialize theme first to prevent flash
  const theme = await initTheme();
  updateThemeIcon(elements.themeIcon, elements.themeToggle, theme);
  onThemeChange((theme) => updateThemeIcon(elements.themeIcon, elements.themeToggle, theme));

  // Set version from manifest with browser name
  const browser = getBrowserInfo();
  document.getElementById("app-version").textContent =
    `TabRest v${chrome.runtime.getManifest().version} · ${browser.name}`;

  // Inject SVG icons
  injectIcons();

  // Side panel button starts hidden (see popup.html). Reveal it only in the popup,
  // when the API exists, and only after the target windowId is cached - so it never
  // flashes in the side panel and is never clickable before it can actually work.
  if (!isSidePanel() && chrome.sidePanel) {
    ownWindowId.then((id) => {
      if (id === null) return;
      currentWindowId = id;
      elements.sidePanelBtn.style.display = "";
    });
  }

  // Unloads also happen in the background, and one click can record many of them
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEYS.STATS]) scheduleStatsRefresh();
    // Closed in another open popup or side panel
    if (area === "local" && changes[INFO_SLOT_REST_KEY]?.newValue) hideInfoSlot();
  });
  // Before the first load, so a change made during it is not missed
  setupTabEventSync();

  // loadSectionState only flips classes; safe to run alongside renderers
  await Promise.allSettled([
    loadSectionState(),
    loadSettings(),
    updateStats(),
    loadTabGroups(),
    renderPauseBar(),
    renderTabList(),
    renderSessions(),
    renderDetailedStats(),
    renderSiteWhitelistBar(),
    showInfoSlot(),
    checkFormPermBanner(),
  ]);
  setupEventListeners();
}

const SYNC_DEBOUNCE_MS = 150;

function leadingDebounce(fn, delay = SYNC_DEBOUNCE_MS) {
  let pending = false;
  return () => {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      fn();
    }, delay);
  };
}

const scheduleStatsRefresh = leadingDebounce(() => {
  updateStats();
  renderDetailedStats();
});

// Tab changes that the list, its filter or the PROTECTED count shows
const TAB_LIST_CHANGES = ["discarded", "pinned", "audible", "title", "favIconUrl"];

let tabEventSyncBound = false;
function setupTabEventSync() {
  if (tabEventSyncBound) return;
  tabEventSyncBound = true;

  const scheduleRefresh = leadingDebounce(renderTabList);
  const scheduleWhitelistRefresh = leadingDebounce(renderSiteWhitelistBar);
  chrome.tabs.onActivated.addListener(() => {
    scheduleRefresh();
    scheduleWhitelistRefresh();
    elements.resetConfirmGroup.style.display = "none";
    elements.resetSettings.style.display = "";
  });
  chrome.tabs.onUpdated.addListener((_id, changeInfo) => {
    if (TAB_LIST_CHANGES.some((key) => key in changeInfo)) scheduleRefresh();
    // Not covered by the stats listener: statistics can be off, and tabs wake up too
    if ("discarded" in changeInfo) scheduleStatsRefresh();
  });
  chrome.tabs.onRemoved.addListener(() => {
    scheduleRefresh();
    scheduleStatsRefresh();
  });
  chrome.tabs.onCreated.addListener(scheduleRefresh);

  // Reflect pause changes made elsewhere (expiry from the service worker, another surface).
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[PAUSE_KEY]) renderPauseBar();
  });

  if (!chrome.tabGroups) return;
  const scheduleGroupsRefresh = leadingDebounce(loadTabGroups);
  chrome.tabGroups.onCreated.addListener(scheduleGroupsRefresh);
  chrome.tabGroups.onUpdated.addListener(scheduleGroupsRefresh);
  chrome.tabGroups.onRemoved.addListener(scheduleGroupsRefresh);
  chrome.tabs.onAttached.addListener(scheduleGroupsRefresh);
  chrome.tabs.onDetached.addListener(scheduleGroupsRefresh);
}

init();
