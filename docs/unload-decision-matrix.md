# Unload Decision Matrix

How TabRest decides when to unload tabs.

## Triggers

| Trigger          | Frequency   | Purpose                                                      |
| ---------------- | ----------- | ------------------------------------------------------------ |
| **Timer**        | Every 1 min | Unload tabs inactive beyond `unloadDelayMinutes`             |
| **Memory**       | Every 30s   | Unload LRU tabs when RAM exceeds `memoryThresholdPercent`    |
| **Per-tab Heap** | Every 30s   | Unload tabs with JS heap exceeding `perTabJsHeapThresholdMB` |
| **Blacklist**    | With Timer  | Immediately unload tabs matching blacklisted domains         |

## Protection Matrix

| Protection          | Timer | Memory | Per-tab Heap | Blacklist |
| ------------------- | :---: | :----: | :----------: | :-------: |
| Globally paused     |  Yes  |  Yes   |     Yes      |    Yes    |
| Active tab          |  Yes  |  Yes   |     Yes      |    Yes    |
| Already discarded, or not loaded since a restart |  Yes  |  Yes   |     Yes      |    Yes    |
| Snoozed             |  Yes  |  Yes   |     Yes      |    Yes    |
| Pinned (if enabled) |  Yes  |  Yes   |     Yes      |    Yes    |
| Whitelist           |  Yes  |  Yes   |     Yes      |    Yes    |
| Audio playing       |  Yes  |  Yes   |     Yes      |    Yes    |
| Unsaved form        |  Yes  |  Yes   |     Yes      |    Yes    |
| Offline skip        |  Yes  |  Yes   |     Yes      |    Yes    |
| Idle-only           |  Yes  |   No   |      No      |    No     |
| Min tabs threshold  |  Yes  |   No   |      No      |    No     |

**Note:** Idle-only and Min tabs threshold only apply to Timer:

| Protection    | Why Timer only?                                                                 |
| ------------- | ------------------------------------------------------------------------------- |
| **Idle-only** | Memory is emergency - waiting for idle could cause system freeze if RAM is full |
| **Min tabs**  | Memory pressure needs immediate relief regardless of tab count                  |

Timer = convenience (non-urgent), Memory/Heap = emergency (must act immediately to prevent crash).

**Note:** Global pause is checked before every trigger above and short-circuits all four at once -
it is not a per-tab protection like the others. It never affects manual unload actions (Unload
Current/Others/Left/Right, context menu, keyboard shortcuts, toolbar click).

**Note:** Sweeps read settings, pause and snooze once, then discard tabs one by one. Automatic
discards (`auto` and not `force`) re-read global pause and per-tab/domain snooze before the warning
toast and again right before committing, together with the pinned/whitelist gates, so a pause, snooze
or whitelist edit made mid-sweep is honored for the remaining tabs, with or without the toast. Manual
discards (no `auto` flag) and startup discards (`force`) skip this re-check.

**Note:** Unload Current checks pinned, whitelist, audio and unsaved form before it switches tabs. If
the tab is protected, it stays active and loaded and the user is told why: a toast in the popup, a
system notification for the keyboard shortcut, context menus and toolbar click. The tabs are read again
after the check, so a user who switched tabs meanwhile is not moved. If the unload is refused only after
the switch, the user is taken back to the tab; the popup is closed by then, so it also uses the system
notification. The side panel stays open and shows its toast.

## Protection Priority

```
0. GLOBAL OVERRIDE (checked first, blocks all triggers)
   - Globally paused (pause-manager.isPaused())

1. ABSOLUTE (never unload)
   - Active tab
   - Already discarded

2. EXPLICIT USER PROTECTION
   - Snoozed tabs/domains

3. DATA PROTECTION
   - Unsaved form data
   - Offline mode (tab can't reload)

4. EXPERIENCE PROTECTION
   - Audio playing
   - Whitelist domains
   - Pinned tabs

5. CONDITIONAL (Timer only)
   - Idle-only check
   - Min tabs threshold
```

## Decision Flow

```
Trigger arrives (Timer/Memory/Heap/Blacklist)
                │
                ▼
┌───────────────────────────────┐
│ GLOBAL OVERRIDE (all)         │
│ • Globally paused? → SKIP ALL │
└───────────────────────────────┘
                │
                ▼
┌───────────────────────────────┐
│ ABSOLUTE CHECKS (all)         │
│ • Active? → SKIP              │
│ • Discarded? → SKIP           │
│ • Snoozed? → SKIP             │
└───────────────────────────────┘
                │
                ▼
┌───────────────────────────────┐
│ DATA PROTECTION (all)         │
│ • Unsaved form? → SKIP        │
│ • Offline? → SKIP             │
└───────────────────────────────┘
                │
                ▼
┌───────────────────────────────┐
│ EXPERIENCE (all)              │
│ • Audio playing? → SKIP       │
│ • Whitelisted? → SKIP         │
│ • Pinned (protected)? → SKIP  │
└───────────────────────────────┘
                │
                ▼
┌───────────────────────────────┐
│ CONDITIONAL (Timer only)      │
│ • User not idle? → SKIP       │
│ • Below minTabs? → SKIP       │
└───────────────────────────────┘
                │
                ▼
          ✓ UNLOAD TAB
```

## Power Modes

| Mode          | Delay Multiplier       | Memory Threshold Offset |
| ------------- | ---------------------- | ----------------------- |
| Battery Saver | 0.5x (more aggressive) | -10% (lower threshold)  |
| Normal        | 1.0x                   | 0%                      |
| Performance   | 2.0x (less aggressive) | +10% (higher threshold) |

## Coexistence with Chrome Memory Saver

Chrome ships its own tab discarding system (Memory Saver, `chrome://settings/performance`, since Chrome 108). This runs at the browser level and does **not** consult any extension, TabRest included.

### What this means in practice

- Whitelist and snooze are TabRest flags stored in `chrome.storage`. They prevent **TabRest** from discarding a tab. They do **not** prevent **Chrome Memory Saver** from discarding the same tab.
- Chrome Memory Saver respects its own conditions only: tabs playing audio, using camera/mic, with unsaved form input, pinned, or under "Always keep these sites active" in Chrome's own list.
- No Chrome Extension API allows opting a tab out of Memory Saver.

### Recommended user setups

| Setup                                                                                                          | Tradeoff                                                            |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Disable Chrome Memory Saver, use TabRest only                                                                  | Cleanest behavior; full control via TabRest settings                |
| Keep Chrome Memory Saver on AND duplicate critical domains into Chrome's "Always keep these sites active" list | Two systems running; user must maintain two lists                   |
| Keep Chrome Memory Saver on without duplicating                                                                | Whitelist/snooze appear "broken" for tabs Chrome decides to discard |

This is a Chrome platform constraint, not a TabRest limitation.
