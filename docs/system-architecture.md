# TabRest - System Architecture

## High-Level Overview

```text
┌─────────────────────────────────────────────────────────────────┐
│                        CHROME BROWSER                           │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌──────────────┐             │
│  │   Popup     │  │   Options   │  │    Pages     │             │
│  │  (popup.*)  │  │ (options.*) │  │  (pages/*)   │             │
│  └──────┬──────┘  └──────┬──────┘  └──────────────┘             │
│         │                │                                      │
│  ┌──────┴────────────────┴──────────────────────────────┐       │
│  │  Side Panel (optional, useSidePanel setting)         │       │
│  │  Reuses popup.html/js/css when active                │       │
│  └──────────────────────────────────────────────────────┘       │
│         │                │                                      │
│         │    chrome.runtime.sendMessage                         │
│         ▼                ▼                                      │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │                   SERVICE WORKER                            ││
│  │                 (service-worker.js)                         ││
│  │  ┌─────────────┬─────────────┬─────────────┬──────────────┐ ││
│  │  │ unload-mgr  │ tab-tracker │ memory-mon  │ snooze-mgr   │ ││
│  │  │             │             │             │              │ ││
│  │  │ session-mgr │ stats-coll  │ window mgr* │ form-inject  │ ││
│  │  ├─────────────┼─────────────┼─────────────┼──────────────┤ ││
│  │  │ pause-mgr   │             │             │              │ ││
│  │  └─────────────┴─────────────┴─────────────┴──────────────┘ ││
│  │  * chrome.windows.onFocusChanged listener                   ││
│  └──────┬──────────────────────────────────────────────────────┘│
│         │                                                       │
│         │    chrome.tabs.sendMessage                            │
│         ▼                                                       │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │                   CONTENT SCRIPTS                           ││
│  │                  (Lazy-injected)                            ││
│  │  ┌─────────────────────┐  ┌─────────────────────┐           ││
│  │  │   form-checker.js   │  │ youtube-tracker.js  │           ││
│  │  │ (on-demand inject)  │  │ (youtube.com/watch) │           ││
│  │  └─────────────────────┘  └─────────────────────┘           ││
│  └─────────────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────────────┘
```

## Component Details

### Service Worker (Background)

Central orchestrator handling all extension logic.

```text
service-worker.js
├── Event Listeners
│   ├── chrome.runtime.onStartup
│   ├── chrome.runtime.onInstalled
│   ├── chrome.tabs.onActivated
│   ├── chrome.tabs.onUpdated
│   ├── chrome.tabs.onRemoved
│   ├── chrome.tabs.onReplaced
│   ├── chrome.tabs.onDetached
│   ├── chrome.alarms.onAlarm
│   ├── chrome.commands.onCommand
│   ├── chrome.contextMenus.onClicked
│   ├── chrome.action.onClicked
│   ├── chrome.storage.onChanged
│   └── chrome.runtime.onMessage
├── Module Imports
│   ├── unload-manager.js
│   ├── tab-tracker.js
│   ├── memory-monitor.js
│   ├── snooze-manager.js
│   ├── pause-manager.js
│   ├── session-manager.js
│   ├── stats-collector.js
│   ├── form-injector.js
│   └── shared/permissions.js
└── Internal Functions
    ├── handleMessage()
    ├── getTabsWithStatus()
    ├── updateBadge()
    ├── configureToolbarAction()
    └── setupContextMenus()
```

### Module Responsibilities

| Module            | Primary Responsibility                          | Dependencies                               |
| ----------------- | ----------------------------------------------- | ------------------------------------------ |
| `unload-manager`  | Execute tab discards with protection checks     | stats-collector, pause-manager             |
| `tab-tracker`     | Track tab activity, trigger timer-based unloads | unload-manager, snooze-manager, pause-manager |
| `memory-monitor`  | Monitor RAM, trigger memory-based unloads       | tab-tracker, unload-manager, form-injector, pause-manager |
| `snooze-manager`  | Manage temporary protections                    | storage                                    |
| `pause-manager`   | Global switch: block all auto-discard triggers  | storage                                    |
| `session-manager` | Save/restore tab sessions                       | storage                                    |
| `stats-collector` | Track unload statistics                         | storage                                    |
| `form-injector`   | Inject form-checker (eager on page load + lazy) | permissions                                |

## Data Flow

### Automatic Tab Unloading (Timer)

```text
1. chrome.alarms fires "tab-check-alarm" (every 1 min)
       │
       ▼
2. tab-tracker.checkAndUnloadInactiveTabs()
       │
       ├── Check settings.unloadDelayMinutes > 0
       ├── Check if globally paused (pause-manager.isPaused()) - abort entirely if true
       ├── Check navigator.onLine (if skipWhenOffline)
       ├── Check chrome.idle.queryState (if onlyDiscardWhenIdle)
       ├── Apply power mode delay multiplier
       │
       ▼
3. For each tab in tabActivity map:
       │
       ├── Verify tab exists, not active, not discarded
       ├── Check whitelist (skip - wins over blacklist)
       ├── Check if blacklisted (immediate unload)
       ├── Check if exceeded inactivity threshold
       ├── Check if snoozed
       │
       ▼
4. unload-manager.discardTab(tabId, { settings })
       │
       ├── Check whitelist
       ├── Check pinned protection
       ├── Check audio/form protection
       ├── Save YouTube timestamp (if applicable)
       ├── Save scroll position
       ├── Add title prefix
       │
       ▼
5. chrome.tabs.discard(tabId)
       │
       ▼
6. stats-collector.recordUnload()
```

### Automatic Tab Unloading (Memory)

```text
1. chrome.alarms fires "memory-check-alarm" (every 30 sec)
       │
       ▼
2. memory-monitor.checkMemoryAndUnload()
       │
       ├── Check settings.memoryThresholdPercent > 0
       ├── Check if globally paused (pause-manager.isPaused()) - abort entirely if true
       ├── Proactively ensure form-checker injected (for per-tab heap data)
       ├── chrome.system.memory.getInfo()
       ├── Calculate usage percent
       ├── Apply power mode threshold offset
       │
       ▼
3. If usage > effective threshold:
       │
       ├── Get LRU sorted tabs from tab-tracker
       │
       ▼
4. Unload up to MAX_TABS_PER_MEMORY_CHECK (3)
       │
       ▼
5. unload-manager.discardTab() for each
```

### Manual Tab Unload (Popup)

```text
1. User clicks "Unload" button in popup
       │
       ▼
2. popup.js: chrome.runtime.sendMessage({ command: "unload-tab", tabId })
       │
       ▼
3. service-worker.js: handleMessage()
       │
       ▼
4. unload-manager.discardTab(tabId, { force: true })
       │
       ├── Skip protection checks (force mode)
       │
       ▼
5. chrome.tabs.discard(tabId)
       │
       ▼
6. sendResponse(result)
       │
       ▼
7. popup.js: Refresh tab list
```

### Toggle Whitelist from Popup

```text
1. Popup opens: renderSiteWhitelistBar()
       │
       ├── Query active tab hostname
       ├── Check settings.whitelist for match
       │
       ▼
2. Show bar with domain, favicon, toggle button
       │
       ▼
3. User clicks toggle button
       │
       ▼
4. popup.js: sendCommand("toggle-whitelist", { hostname })
       │
       ▼
5. service-worker.js: handleMessage()
       │
       ├── Add hostname if not in whitelist
       ├── Remove hostname if already in whitelist
       │
       ▼
6. saveSettings() + return { whitelisted: boolean }
       │
       ▼
7. popup.js: Update button state + refresh tab list
```

## Storage Architecture

### chrome.storage.sync (Cross-device)

```javascript
{
  settings: {
    autoUnloadOnStartup: true,
    unloadDelayMinutes: 30,
    memoryThresholdPercent: 80,
    whitelist: ["youtube.com", "gmail.com", ...],
    blacklist: [],
    // ... all user preferences
  }
}
```

### chrome.storage.local (Device-specific)

```javascript
{
  // Tab activity tracking
  tabActivity: {
    123: 1712345678000,  // tabId: when the user left the tab, or first seen / reloaded after an unload if later; none if not loaded since a restart
    456: 1712345600000,
    // ...
  },

  // Active tab of each window, to know which tab a switch leaves
  activeTabs: {
    10: 123,             // windowId: tabId
    // ...
  },

  // Statistics
  stats: {
    totalUnloaded: 150,
    memorySavedBytes: 1073741824,
    // ...
  },

  // Snooze data
  tabrest_snooze: {
    tabs: { 123: 1712350000000 },      // tabId: expiresAt
    domains: { "example.com": 1712350000000 }
  },

  // Global pause data (blocks ALL auto-discard, not synced)
  tabrest_pause: {
    until: 1712350000000  // epoch ms deadline, or -1 for "until resumed"
  },

  // Scroll positions, keyed by tab ID (written and read by page-state-store.js).
  // Removed when read, when the tab closes, and by a cleanup (startup, update, every 5 minutes)
  // once no tab with that ID shows that URL
  tabrest_scroll_positions: {
    "42": { x: 0, y: 500, url: "https://example.com/page", savedAt: 1712345678000 },
    // ... (max 100 entries)
  },

  // YouTube timestamps, keyed by video ID (written and read by page-state-store.js)
  youtube_timestamps: {
    "dQw4w9WgXcQ": { timestamp: 123, duration: 600, savedAt: 1712345678000 },
    // ... (max age: 7 days)
  },

  // Version tracking
  tabrest_lastVersion: "0.0.3"
}
```

## Event Handling

### Chrome Events → Actions

| Event                    | Handler                                          | Action                   |
| ------------------------ | ------------------------------------------------ | ------------------------ |
| `runtime.onStartup`      | Initialize trackers, sync tabs, force-discard all non-active tabs (all windows, skipped while globally paused) | Startup                  |
| `runtime.onInstalled`    | Same as startup + show onboarding/changelog      | Install/Update           |
| `tabs.onActivated`       | Start the inactivity time of the tab being left; remember the new active tab of the window | Tab focus                |
| `tabs.onDetached`        | Start the inactivity time of a tab moved out of the window where it was active | Tab moved to another window |
| `tabs.onUpdated`         | Start the time of a tab not seen before or loaded again after an unload (other loads do not restart it), refresh badge | Tab navigation           |
| `tabs.onRemoved`         | Cleanup activity, memory & scroll entries        | Tab close                |
| `tabs.onReplaced`        | Move activity, snooze & scroll entries to the new tab ID; drop memory, injection & form-flag entries of the old document | Unload that changes the tab ID (Chrome does not fire `onRemoved` for the old ID; some Chrome builds keep the ID and fire nothing) |
| `windows.onFocusChanged` | Update badge across windows (side panel mode)    | Window focus change      |
| `alarms.onAlarm`         | Route to appropriate check function              | Timer tick               |
| `commands.onCommand`     | Execute keyboard shortcut action                 | Hotkey                   |
| `contextMenus.onClicked` | Execute context menu action                      | Right-click              |
| `storage.onChanged`      | Reconfigure alarms, toolbar, badge               | Settings change          |
| `runtime.onMessage`      | Route to command handler                         | Message (include import) |

### Alarm Schedule

| Alarm                  | Interval   | Purpose                |
| ---------------------- | ---------- | ---------------------- |
| `tab-check-alarm`      | 1 minute   | Check inactive tabs    |
| `memory-check-alarm`   | 30 seconds | Check RAM usage and per-tab JS heap |
| `snooze-cleanup-alarm` | 5 minutes  | Remove expired snoozes and stale scroll positions |
| `pause-expiry-alarm` (`ALARM_NAMES.PAUSE_EXPIRY`) | One-shot, at pause deadline | Refresh badge when a timed pause expires (periodic tab-check alarm is the backstop) |

## Advanced Features (v0.0.4+)

### Side Panel Architecture

**Design:**

- Reuses `popup.html`, `popup.js`, `popup.css` for consistent UI
- Setting `useSidePanel` controls popup vs side panel mode
- `chrome.sidePanel.setOptions()` enables/disables side panel in manifest
- On toolbar click: handler checks `useSidePanel` setting to route to popup or side panel
- Popup header button (`#side-panel-btn`) opens the side panel directly via `chrome.sidePanel.open({ windowId })` and closes the popup, independent of the `useSidePanel` toolbar-click setting; hidden when the UI is already rendered as the side panel or when `chrome.sidePanel` is unavailable

**Window Synchronization:**

- `chrome.windows.onFocusChanged` listener updates badge across main window + side panel
- Side panel stays visible while switching tabs within same window
- Responsive layout via CSS media query for sidebar width (~400px)

**Communication:**

- Popup and side panel both use standard `chrome.runtime.sendMessage()` to background
- Background response format identical for both UI surfaces
- State shared via `chrome.storage.local` (e.g., filter state, section collapse)

### Optional Host Permissions & On-Demand Injection

**Flow:**

1. Manifest declares `optional_host_permissions: ["http://*/*", "https://*/*"]`
2. `protectFormTabs` setting gate: if false, form checking skipped
3. Form checker injected via `chrome.scripting.executeScript()` from two paths:
   - **Eager** (`tabs.onUpdated` with `status="complete"`): so the input listener registers before the user types - required for React-controlled inputs and contenteditable editors (Lexical/ProseMirror) where `value`/`defaultValue` tracking is unreliable
   - **Lazy** (auto-unload timer / memory check): catches tabs already open before the extension loaded
4. On any trusted (user-generated) `input` event, form-checker sets a `formModified` variable in its own isolated world - single robust signal that survives SPA navigation and React re-renders. The flag is not stored in the DOM, so the page can neither set it nor read it, and script-dispatched events (`isTrusted: false`) are ignored. The first trusted input also sends `markFormModified`; the background stores the sender's `documentId` per tab in `chrome.storage.local` (`form-modified-store.js`), and a copy injected again after an extension update or reload asks `getFormModified` to recover the flag. A new document has a new `documentId`, so navigation resets it; entries are cleared when the tab closes and on browser startup
5. Permission recovery: if user revokes access, banner appears in options with "Grant permission" button
6. `permissions.requestHostPermissions()` uses `chrome.permissions.request()` with silent fallback

**Rationale:**

- User can protect unsaved forms without granting hosts permission upfront
- Reduced trust friction on install (optional rather than required)
- Eager injection is the only reliable way to detect modifications in modern rich-text editors (which never expose values via `defaultValue`)

### Suspend Warning Toast

**Execution:**

1. Timer/memory trigger identifies tab for auto-discard
2. If `showSuspendWarning` enabled:
   - Skipped entirely when TabRest is paused or the tab is snoozed (read fresh, not from the sweep's snapshot)
   - Inject warning content script via `chrome.scripting.executeScript()`
   - Warning toast appears on-page (3s default, configurable via `suspendWarningDelayMs`)
3. User can interact during warning:
   - Click tab (switches focus) → cancels discard, also if the user leaves it again before the delay ends
   - Play audio/video → triggers audio protection
   - Edit form → triggers form protection
   - Snooze button in toast → suspends discard
4. After delay: re-check all protections (pinned/whitelist gates use freshly read settings, not the
   sweep's snapshot; global pause and snooze are re-read too)
   - If tab now protected, abort discard
   - Otherwise, proceed with discard

**Storage:**

- Settings: `showSuspendWarning`, `suspendWarningDelayMs`
- No persistent state for warnings (ephemeral toast)

### Import/Export

**Schema:**

```javascript
{
  version: 1,                    // Schema version for forward compat
  type: "whitelist" | "sessions",
  data: [
    // Whitelists
    { domain: "example.com", description: "Work site" },
    // Sessions
    { name: "Research", tabs: [{ url, title }], savedAt: timestamp }
  ]
}
```

**Operations:**

- **Export:** User clicks "Export" → clipboard contains versioned JSON
- **Import:** User pastes JSON → `import-export.js` validates schema version
  - Merge (not replace): append new entries, dedup by domain/session name
  - Validation: check URL format, sanitize domains
- **Storage:** Imports written to `chrome.storage.sync` (cross-device)

**Dedup Strategy:**

- Sessions: Compare by name; if exists, merge tabs (add unique URLs)
- Whitelists: Check domain exists; skip if present

## Message Protocol

### Popup → Background

```javascript
// Commands
{ command: "unload-current" }  // → { unloaded, reason?, title? }; reason: pinned | whitelist | audio | form
{ command: "unload-others" }
{ command: "unload-tab", tabId: 123 }
{ command: "unload-group", groupId: 5 }
{ command: "get-memory-info" }
{ command: "get-tabs-with-status" }
{ command: "get-stats" }
{ command: "snooze-tab", tabId: 123, minutes: 30 }
{ command: "snooze-domain", domain: "example.com", minutes: 60 }
{ command: "cancel-tab-snooze", tabId: 123 }
{ command: "set-pause", minutes: 30 }  // or -1 for "until resumed"
{ command: "clear-pause" }
{ command: "get-pause-info" }
{ command: "get-sessions" }
{ command: "save-session", name: "Research" }
{ command: "restore-session", id: "abc123", mode: "replace", windowId: 2 }
{ command: "import-sessions", data: [...] }  // Import with merge & dedup
{ command: "toggle-whitelist", hostname: "example.com" }
```

### Content Script → Background

```javascript
// Memory report (from form-checker.js)
{ action: "reportTabMemory", heapMB: 150 }

// Saved state for the sender's own tab, removed once handed back
{ action: "takeScrollPosition" }    // -> { position: {x, y} | null }, matched on sender.url
{ action: "takeYouTubeTimestamp" }  // -> { playback: {timestamp, duration} | null }, video ID from sender.url;
                                    // sent once the video can seek, so an unused position stays stored

// Form-modified flag for the sender's own tab and document
{ action: "markFormModified" }
{ action: "getFormModified" }  // -> { modified: boolean }
```

**Sender routing:** the service worker passes every runtime message through `resolveMessageRoute` (`src/background/message-route.js`) before running it. Content scripts live inside web pages, so they may only send `reportTabMemory`, `takeScrollPosition`, `takeYouTubeTimestamp`, `markFormModified`, `getFormModified` and `captureError`, and the first five act only on the sender's own tab. Content scripts never touch extension storage themselves: before a discard the service worker asks them for the scroll position or playback time and stores it, and after the reload they ask for it back. A content script's `captureError` is accepted only when the error's stack runs through extension code, and only within a budget of `CONTENT_ERROR_SESSION_CAP` reports per browser session, counted in `chrome.storage.session` where content scripts cannot reset it. Every other command needs a sender whose `url` starts with `chrome.runtime.getURL("")` (popup, side panel, options, onboarding); anything else gets `{ ok: false, reason: "forbidden" }`.

### Background → Content Script

```javascript
// Form check
{ action: "checkFormData" }

// Scroll/YouTube save
{ action: "saveScrollPosition", tabId: 123 }
{ action: "saveYouTubeTimestamp" }
```

## Security Model

### Permission Scope

- `tabs`: Query and modify tabs
- `storage`: Persist settings and data
- `alarms`: Schedule periodic checks
- `system.memory`: Monitor RAM usage
- `contextMenus`: Add right-click options
- `tabGroups`: Manage tab groups
- `scripting`: Inject title prefix script
- `idle`: Detect user activity state
- `notifications`: Alert on auto-unload
- `favicon`: Show site icons in the popup from Chrome's favicon cache

### Host Permissions

- `http://*/*`, `https://*/*`: Optional (requested on-demand for form detection)

### Data Security

- Sends data to only one external service: optional Sentry error reporting (off by default)
- The popup and side panel show tab and saved-session favicons from Chrome's favicon cache (`chrome-extension://<id>/_favicon/?pageUrl=…`, `favicon` permission), so opening TabRest sends no request to the sites
- `chrome.storage.local` and `chrome.storage.sync` are restricted to trusted contexts (`setAccessLevel`, called on every service-worker start), so content scripts cannot read or write sessions and settings
- All data stored locally
- No user tracking or analytics

## Error Reporting (Sentry, v0.1.0+)

### Overview

Optional anonymous error reporting via Sentry SaaS (disabled by default). Helps identify and fix bugs faster while maintaining privacy.

### Data Flow

```text
content-script.js (form-checker, youtube-tracker)
        │ chrome.runtime.sendMessage({command: "captureError"})
        ▼
service-worker.js (onMessage handler)
        │
        ▼
error-reporter.js
        ├── sanitizeString() - strip URLs, emails, IPs → [REDACTED]
        ├── computeFingerprint() - FNV-1a hash of name + first 3 stack frames
        ├── checkDedup() - skip if identical error within 24h window
        ├── checkAndIncrementQuota() - 100 events/day/user cap, LRU evict at 100 dedup entries
        ├── sample() - 0.1 sample rate for repeated errors
        │
        ├─► fetch(SENTRY_INGEST_URL) - POST JSON envelope
        │   └─► Sentry ingest (200 OK = success)
        │
        └─► chrome.storage.local buffer - fallback when offline/disabled/quota exceeded
```

### Configuration

**DSN (public constant):**

```
https://o4511298350612480.ingest.us.sentry.io/api/4511298353496064/envelope/
```

Embedded in `src/shared/constants.js:SENTRY_DSN`. Users can optionally override via `customSentryDsn` setting.

**Manifest Host Permission:**

```
"host_permissions": ["https://*.ingest.us.sentry.io/*"]
```

### Privacy Contract

- **Client-side sanitization:** All error payloads run through `sanitizeString()` before dispatch. URLs, emails, IPv4, IPv6 → `[REDACTED]`. Whitelist/blacklist domain counts never sent.
- **No IP tracking:** Server-side `user.ip_address: null` + Sentry dashboard "Prevent Storing of IP Addresses" setting.
- **Opt-in default OFF:** Setting `enableErrorReporting: false` on fresh install + update. No events sent until explicitly enabled in Options → Privacy & Diagnostics.
- **Consent persistence:** Force-flipped to `false` on `chrome.runtime.onInstalled` (install + update events) to prevent stale user settings from v0.0.5.

### Rate Limiting & Dedup

Auto errors and manual bug reports have **independent caps** so a noisy user-initiated reporter cannot crowd out genuine error events.

| Aspect                     | Limit                                                              |
| -------------------------- | ------------------------------------------------------------------ |
| **Auto-error daily cap**   | 100 events/day/user, UTC midnight reset                            |
| **Dedup window**           | 24 hours (FNV-1a fingerprint of error name + first 3 stack frames) |
| **Repeat sampling**        | 0.1 sample rate for duplicate fingerprints (send 10% of repeats)   |
| **Dedup table max**        | LRU evict at 100 entries to prevent unbounded memory               |
| **Manual report cap**      | 5/day/user, UTC midnight reset (separate from auto-error cap)      |
| **Manual report cooldown** | 60 s between submits, blocks rapid-fire / double-click             |

Manual reports bypass dedup (intentional submission) and skip the auto-error daily counter - exhausting the manual cap does not consume auto-error quota.

### Error Surfaces (Tags)

Five surfaces report errors:

- `service_worker` - Background service worker exceptions
- `popup` - Popup UI errors
- `options` - Options page errors
- `content_form` - Form-checker content script
- `content_youtube` - YouTube-tracker content script

### Storage (Fallback Buffer)

When Sentry endpoint unreachable (offline, 4xx/5xx), error saved to `chrome.storage.local` buffer under `error_buffer_*` keys (max 10 entries per surface, auto-evict oldest on overflow).

### Settings

| Key                    | Type   | Default | Description                                   |
| ---------------------- | ------ | ------- | --------------------------------------------- |
| `enableErrorReporting` | bool   | `false` | Master toggle for error reporting             |
| `customSentryDsn`      | string | `""`    | Advanced: override DSN (empty = use built-in) |

Both stored in `chrome.storage.sync` (cross-device) so setting persists across browsers.
