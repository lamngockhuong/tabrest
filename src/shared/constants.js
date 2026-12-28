// Default settings for TabRest extension
export const SETTINGS_DEFAULTS = {
  autoUnloadOnStartup: true,
  unloadDelayMinutes: 30,
  memoryThresholdPercent: 90,
  whitelist: ["youtube.com", "meet.google.com"],
  blacklist: [],
  unloadPinnedTabs: false,
  protectAudioTabs: true,
  protectFormTabs: true,
  showBadgeCount: true,
  enableTabGroups: true,
  enableStats: true,
  showDiscardedPrefix: true,
  discardedPrefix: "\u{1F4A4}",
  // Draw a dashed ring on the favicon of discarded tabs. Survives title
  // truncation when many tabs are open (title prefix does not).
  showFaviconIndicator: true,
  // Only auto-discard when inactive tabs exceed this count (0 = disabled)
  minTabsBeforeAutoDiscard: 6,
  // Toolbar click action: "popup" | "discard-current" | "discard-others"
  toolbarClickAction: "popup",
  // Save YouTube video position before discarding (disabled by default, YouTube has built-in resume)
  saveYouTubeTimestamp: false,
  // Only auto-discard when computer is idle
  onlyDiscardWhenIdle: false,
  idleThresholdMinutes: 5,
  // Power mode: "battery-saver" | "normal" | "performance"
  powerMode: "normal",
  // Per-tab JS heap threshold in MB (0 = disabled)
  perTabJsHeapThresholdMB: 0,
  // Competitor feature: Skip auto-discard when offline
  skipWhenOffline: true,
  // Competitor feature: Restore scroll position after reload
  restoreScrollPosition: true,
  // Notify when tabs are auto-unloaded
  notifyOnAutoUnload: false,
  // Error reporting (opt-in, default OFF for privacy) - send anonymous crash reports
  enableErrorReporting: false,
  // Custom Sentry DSN override (empty = use built-in SENTRY_DSN constant)
  customSentryDsn: "",
  // Show on-page warning toast before auto-discard (timer/memory paths only)
  showSuspendWarning: true,
  // Delay between toast appearance and discard, in ms
  suspendWarningDelayMs: 3000,
  // Open in side panel instead of popup
  useSidePanel: false,
};

// YouTube timestamp storage key
export const YOUTUBE_TIMESTAMPS_KEY = "youtube_timestamps";

// YouTube timestamp max age (7 days in milliseconds)
export const YOUTUBE_TIMESTAMP_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Curated whitelist suggestions surfaced by the onboarding wizard step 3.
// Single source of truth so future surfaces (options "starter pack" button,
// help docs) reuse the same list.
export const WHITELIST_SUGGESTIONS = Object.freeze([
  "gmail.com",
  "docs.google.com",
  "meet.google.com",
  "github.com",
  "notion.so",
  "figma.com",
  "miro.com",
  "youtube.com",
]);

// Maps powerMode setting value to the i18n key that names it. Reuses the
// existing keys defined in _locales/* (batterySaver / normalMode /
// performanceMode) so wizard + options page share one set of strings.
export const POWER_MODE_NAME_KEY = Object.freeze({
  "battery-saver": "batterySaver",
  normal: "normalMode",
  performance: "performanceMode",
});

export const POWER_MODE_DESC_KEY = Object.freeze({
  "battery-saver": "batterySaverDesc",
  normal: "normalModeDesc",
  performance: "performanceModeDesc",
});

// Power mode configuration - affects delay and memory thresholds
export const POWER_MODE_CONFIG = {
  "battery-saver": {
    delayMultiplier: 0.5, // 50% of normal delay
    memoryThresholdOffset: -10, // 10% lower threshold (more aggressive)
  },
  normal: {
    delayMultiplier: 1.0,
    memoryThresholdOffset: 0,
  },
  performance: {
    delayMultiplier: 2.0, // 200% of normal delay
    memoryThresholdOffset: 10, // 10% higher threshold (less aggressive)
  },
};

// Chrome alarm names for periodic checks
export const ALARM_NAMES = {
  TAB_CHECK: "tab-check-alarm",
  MEMORY_CHECK: "memory-check-alarm",
  SNOOZE_CLEANUP: "snooze-cleanup-alarm",
  // One-shot: fires at a timed pause's deadline to refresh the badge promptly
  // instead of waiting for the periodic cleanup sweep.
  PAUSE_EXPIRY: "pause-expiry-alarm",
};

// Scroll position storage
export const SCROLL_POSITIONS_KEY = "tabrest_scroll_positions";
export const SCROLL_MAX_ENTRIES = 100;

// Snooze storage
export const SNOOZE_KEY = "tabrest_snooze";

// Global pause storage - temporarily disables ALL auto-discard
export const PAUSE_KEY = "tabrest_pause";

// Form-modified flags per tab, keyed by tab ID with the browser's document ID
// as the value, so a re-injected form-checker in the same document (after an
// extension update or reload) can recover a flag set by the previous copy.
export const FORM_MODIFIED_KEY = "tabrest_form_modified";

// Timeout for form data check (content script message)
export const FORM_CHECK_TIMEOUT_MS = 300;

// Grace period for Chrome to finish restoring session tabs before startup discard
export const STARTUP_DISCARD_DELAY_MS = 2000;

// Follow-up delay after first pass to catch tabs Chrome restores late
export const STARTUP_FOLLOWUP_DELAY_MS = 5000;

// Max tabs to discard concurrently during startup batch
export const STARTUP_DISCARD_BATCH_SIZE = 5;

// Per-tab memory staleness threshold (2 minutes)
export const MEMORY_STALE_THRESHOLD_MS = 120000;

// When the heap reporter was last injected into each tab that had no heap data, kept
// in storage.session (tab IDs mean nothing after a browser restart)
export const HEAP_INJECT_ATTEMPTS_KEY = "heap_inject_attempts";

// Memory report interval from content script (30 seconds)
export const MEMORY_REPORT_INTERVAL_MS = 30000;

// Max tabs to unload per memory check cycle
export const MAX_TABS_PER_MEMORY_CHECK = 3;

// Chrome storage keys
export const STORAGE_KEYS = {
  SETTINGS: "settings",
  TAB_ACTIVITY: "tabActivity",
  ACTIVE_TABS: "activeTabs",
  STATS: "stats",
};

// Error reporter: quota + dedup storage keys and limits
export const ERROR_QUOTA_KEY = "error_reporter_quota";
export const ERROR_DEDUP_KEY = "error_reporter_dedup";
export const ERROR_DAILY_CAP = 100;
export const ERROR_DEDUP_WINDOW_MS = 86400000; // 24 hours
export const ERROR_REPEAT_SAMPLE_RATE = 0.1;
export const ERROR_DEDUP_MAX_ENTRIES = 100;

// Anti-spam guards for user-initiated bug reports.
// Manual reports bypass error dedup, so they need their own throttle to
// prevent a malicious or impatient user from burning the shared daily cap.
export const MANUAL_REPORT_STATE_KEY = "manual_report_throttle";
export const MANUAL_REPORT_DAILY_CAP = 5;
export const MANUAL_REPORT_COOLDOWN_MS = 60000; // 1 minute between submits

// Content scripts share a renderer with the page, so a compromised page can
// forward made-up errors. Their reports get a budget per browser session, kept in
// storage.session (out of content-script reach), so they cannot use up the daily cap.
export const CONTENT_ERROR_BUDGET_KEY = "content_error_budget";
export const CONTENT_ERROR_SESSION_CAP = 20;

// One-time flag: marks that consent was reset to opt-in default during the
// v0.0.5 → v0.1.0 migration. Without this guard, every future extension update
// would silently re-flip a user's enabled opt-in back to false.
export const CONSENT_RESET_MIGRATION_KEY = "consent_reset_migration_v1_done";

// Sentry surface tags (event source). Content scripts duplicate these as
// literals because they cannot import ES modules - keep in sync.
export const SURFACES = Object.freeze({
  SERVICE_WORKER: "service_worker",
  POPUP: "popup",
  OPTIONS: "options",
  CONTENT_FORM: "content_form",
  CONTENT_YOUTUBE: "content_youtube",
  MANUAL_REPORT: "manual_report",
});

// Runtime message commands routed to the error reporter via the SW bridge.
export const REPORTER_COMMANDS = Object.freeze({
  CAPTURE_ERROR: "captureError",
  CAPTURE_MESSAGE: "captureMessage",
  REPORT_BUG: "reportBug",
});

export const REPORT_REASONS = Object.freeze({
  COOLDOWN: "cooldown",
  DAILY_CAP: "daily_cap",
  SEND_FAILED: "send_failed",
  NO_DSN: "no_dsn",
});

// Sentry DSN for anonymous crash reporting.
// DSNs are public by design: they are project-scoped, server-rate-limited,
// and contain only a public key (no secret). Safe to commit.
// US-region ingest endpoint.
export const SENTRY_DSN =
  "https://2b6ab992bad3bb998e5026532fabccb3@o4511298350612480.ingest.us.sentry.io/4511298353496064";

// i18n keys telling why Unload Current left a protected tab loaded, by protection reason
export const UNLOAD_BLOCKED_MESSAGE_KEYS = {
  pinned: "cannotUnloadPinned",
  whitelist: "cannotUnloadWhitelist",
  audio: "cannotUnloadAudio",
  form: "cannotUnloadForm",
};
