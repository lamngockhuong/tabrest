# TabRest Feature Self-Test Checklist

Periodic manual QA checklist covering every user-visible feature. Run before each release, after major refactors, or whenever Chrome updates the extension APIs.

- **Scope:** v0.9.2
- **Estimated time:** 60–90 minutes for a full pass
- **Browser:** Chrome (or Chromium-based) latest stable
- **Locale coverage:** Verify both `en` and `vi` for any UI string changes

## How to Use

1. Load the extension as **Unpacked** from `chrome://extensions` (Developer mode on).
2. Open the service worker DevTools: `chrome://extensions` → TabRest → "Inspect views: service worker".
3. Walk through each section. Tick `[x]` when the expected result is observed; mark `[!]` and add a note if something fails.
4. Reset state between sections where indicated (e.g., reset stats, clear whitelist).

Legend: `[ ]` not tested · `[x]` pass · `[!]` fail · `[~]` skip / N/A.

---

## 0. Pre-flight

- [ ] Reload the unpacked extension; service worker boots without errors in DevTools console.
- [ ] `chrome://extensions/?errors=<id>` is empty for TabRest.
- [ ] Onboarding page opens automatically on first install (incognito profile or fresh user data dir).
- [ ] Toolbar icon and badge render at 16/48/128 px.
- [ ] Open popup → header shows logo, version, theme toggle, settings cog.
- [ ] Open Options → all sections render without overflow at 1280×800.
- [ ] Switch language to `vi` (Chrome → Settings → Languages → set Vietnamese as primary, then reload extension); popup + options strings reflect Vietnamese.
- [ ] Switch back to `en`; strings revert.

## 1. Auto-Unload - Inactivity Timer

- [ ] Set `Unload after` = 5 min (Options → Auto-Unload), `Min inactive tabs before discard` = Disabled.
- [ ] Open 3 tabs (any non-whitelisted sites). Focus tab A.
- [ ] Wait 5 min while staying on tab A.
- [ ] Tabs B and C are discarded (favicon dimmed, prefix shown). Tab A stays loaded.
- [ ] Click discarded tab B → reloads instantly, scroll position preserved (if `restoreScrollPosition` on).
- [ ] Stay on tab A for more than 5 min, then switch to another tab → A stays loaded and the popup countdown starts at 5m; A unloads 5 min after the switch. Repeat with two windows open.
- [ ] Right-click an unloaded tab → Reload, without switching to it → it stays loaded for the full delay, then unloads.
- [ ] Set delay = Disabled → auto-unload disabled; verify tabs no longer discard after 5 minutes.

## 2. Auto-Unload - Memory Threshold

- [ ] Set `Memory threshold` = 60% (Options → Memory Management).
- [ ] Open enough tabs to push RAM > 60% (or temporarily lower threshold to current RAM −5%).
- [ ] Within 30s, LRU tabs discard until RAM drops below threshold.
- [ ] Set threshold = 0 → memory-based discarding disabled.

## 3. Auto-Unload - Per-Tab JS Heap Limit

- [ ] Set `Per-tab JS heap limit` = 100 MB (Options). Test with `Memory threshold` on and with it Disabled: the limit works either way, and with the threshold Disabled no tab unloads because of RAM.
- [ ] If the form-checker host permission was previously granted, `chrome.scripting` injects the heap reporter; otherwise verify the recovery banner appears in the popup.
- [ ] Open a heavy site (e.g., Figma, large Google Sheet) and wait > 30s.
- [ ] Tab discards once heap > 100 MB.
- [ ] With form protection off, open 6 background tabs that fail to load (e.g. `http://127.0.0.1:1/`), then a heavy tab after them: the heavy tab still discards. Each 30 s check injects the reporter into at most 5 tabs, so allow 30 s for every 5 failing tabs.
- [ ] Take one of the failing tabs to a heavy page, in the background: it discards too.
- [ ] Set limit = 0 → heap monitoring disabled. With `Memory threshold` also Disabled, `chrome.alarms.getAll()` in the service worker console does not list `memory-check-alarm`.

## 4. Auto-Unload - Startup

- [ ] Toggle `Auto-unload on startup` ON (Options).
- [ ] Quit and relaunch Chrome with multiple tabs open from previous session.
- [ ] ALL non-active tabs discard within seconds of startup (including pinned and whitelisted).
- [ ] Tabs in all restored windows are discarded, not just the focused window.
- [ ] Toggle OFF → tabs remain loaded after relaunch.

## 5. Min Inactive Tabs Threshold

- [ ] Set `Min inactive tabs before auto-discard` = 5.
- [ ] With < 5 inactive tabs, auto-unload does NOT fire even if delay elapsed.
- [ ] Open more tabs to exceed threshold → auto-unload resumes.

## 6. Idle-Only Mode

- [ ] Toggle `Only auto-unload when idle` ON; `Idle threshold` = 2 min.
- [ ] Keep typing/moving mouse → no auto-unload triggers.
- [ ] Stop interaction for ≥ 2 min → auto-unload runs on next alarm.
- [ ] Toggle OFF → auto-unload runs regardless of idle state.

## 7. Skip When Offline

- [ ] Toggle `Skip when offline` ON.
- [ ] Disconnect network (DevTools → Network → Offline, or disable Wi-Fi).
- [ ] Wait beyond `unloadDelayMinutes` → no tabs discard.
- [ ] Reconnect → discards resume on next alarm.

## 8. Power Mode

- [ ] Switch to **Battery saver**: 0.5x delay, memory threshold 10 points lower, so tabs unload sooner.
- [ ] Switch to **Normal**: defaults applied.
- [ ] Switch to **Performance**: 2x delay, memory threshold 10 points higher, so tabs unload later.
- [ ] With a 5 min delay and `Min inactive tabs before auto-discard` = Disabled, an inactive tab unloads after about 2.5 min in Battery saver and 10 min in Performance. The alarm periods stay the same (1 min for tabs, 30 s for memory).
- [ ] With a 5 min delay, the popup countdown of a tab just left starts at 3m in Battery saver (2.5 min rounded up), 5m in Normal and 10m in Performance.

## 9. Manual Controls - Popup Buttons

- [ ] **Unload Current** → discards focused tab; popup closes; tab shows prefix.
- [ ] **Unload Current** with a sleeping tab next to it → Chrome switches to the closest loaded tab on the right, or on the left if none is loaded there, and the sleeping tab stays asleep. If every other tab is sleeping, the adjacent one wakes up. Repeat with two windows open: only the current window changes.
- [ ] **Unload Current** on a tab that is pinned, whitelisted, playing audio or holding unsaved form data (with that protection on) → the tab stays active and loaded, and the reason is shown: a toast in the popup, a system notification for the keyboard shortcut, the page and toolbar context menus, and toolbar click.
- [ ] **Unload Current**, then switch to another tab right away → you stay on the tab you chose, and the first tab is unloaded.
- [ ] **Unload Others** → all tabs except active discard.
- [ ] **More Actions → Unload Right** → only tabs to right of active discard.
- [ ] **More Actions → Unload Left** → only tabs to left.
- [ ] **More Actions → Close Duplicates** → in a window with 3+ duplicate URLs, one tab is kept: a pinned one first, then the active one, then the leftmost. Other pinned duplicates stay open too.
- [ ] Per-tab "Unload" icon in tab list discards only that row.
- [ ] **Copy tab list** icon → title and URL of every tab in the window are on the clipboard; toast shown.

## 10. Keyboard Shortcuts

Configurable at `chrome://extensions/shortcuts`.

- [ ] Fresh profile → all four commands have a key assigned (Chrome drops a suggested key it already uses itself).
- [ ] `Alt+Shift+U` - unload current tab.
- [ ] `Alt+Shift+O` - unload other tabs.
- [ ] `Alt+Shift+→` - unload tabs to the right.
- [ ] `Alt+Shift+←` - unload tabs to the left.
- [ ] Rebind one shortcut → still fires the correct command.

## 11. Toolbar Click Action

- [ ] `popup` (default) → click icon opens popup.
- [ ] `discard-current` → click icon discards active tab; no popup.
- [ ] `discard-others` → click icon discards all other tabs.
- [ ] Setting takes effect after Options save without service-worker reload.

## 12. Context Menu

- [ ] Right-click on any page → TabRest submenu visible.
- [ ] "Unload Current", "Unload Others", "Unload tabs to right" and "Unload tabs to left" work.
- [ ] "Snooze Tab (30 min)", "Snooze Tab (1 hour)" and "Snooze Site (1 hour)" entries fire correctly.
- [ ] Right-click on a link → "Open Link in Suspended Tab" creates a discarded tab.
- [ ] Right-click the TabRest toolbar icon → "Unload Current", "Unload Others" and "Never unload" are listed and work.
- [ ] "Never unload" (toolbar icon menu only) adds the page's hostname to the whitelist (incl. localhost or IP).

## 13. Tab Search
- [ ] Click search toggle in popup → input appears, focused.
- [ ] Type substring → tab list filters by title and URL (case-insensitive).
- [ ] Combined with filter chips (All / Sleeping / Snoozed / Protected) → AND intersection.
- [ ] Clear input → full list returns.
- [ ] Close & reopen popup → search input collapses back (does not persist value).

## 14. Filter Chips

- [ ] **All** chip shows every tab.
- [ ] **Sleeping** shows only discarded tabs.
- [ ] **Snoozed** shows tabs/domains under snooze.
- [ ] **Protected** shows pinned/audio/form/whitelisted tabs with badge icons.
- [ ] The PROTECTED number at the top is the same as the number on the **Protected** chip.
- [ ] The selected chip is clearly highlighted in the dark theme.
- [ ] Counts on each chip update live as tabs change state.

## 15. Persistent Section State
- [ ] Collapse "Sessions", "More Actions", and "Stats" sections.
- [ ] Close popup. Reopen popup → previously collapsed sections stay collapsed.
- [ ] Open them, close popup, reopen → expanded state persists.
- [ ] Same behaviour in side panel mode.

## 16. Whitelist (incl. localhost & IP)

- [ ] Add `youtube.com` via Options text field → whitelist saves; visiting youtube.com is protected from auto-unload.
- [ ] Add `localhost` → tabs on `http://localhost:*` protected.
- [ ] Add `127.0.0.1` → tabs on `http://127.0.0.1:*` protected.
- [ ] Add `::1` (IPv6) → protected.
- [ ] Invalid entry (e.g., `http://`) → input shows error, not saved.
- [ ] Remove an entry → next auto-unload may discard that domain.
- [ ] Toolbar icon menu "Never unload" on a localhost or IP tab works end-to-end.
- [ ] Popup site bar shows the current site; its button adds the site to the whitelist, and clicking again removes it.
- [ ] With Options open, whitelist a site from the popup, then change any setting in Options → the site stays in the whitelist.
- [ ] Add a domain that already exists in blacklist → toast shows conflict message, not added.

## 17. Blacklist

- [ ] Add a low-priority domain to blacklist.
- [ ] Tabs on that domain discard on the very next timer tick (ignoring delay).
- [ ] Removing entry stops aggressive discard.
- [ ] Add a domain that already exists in whitelist → toast shows conflict message, not added.
- [ ] Domain in both lists (e.g., via legacy state) → whitelist wins, tab is protected.

## 18. Pinned / Audio / Form Protection

- [ ] Pinned tab + `Protect pinned tabs` ON → never discards via auto-unload.
- [ ] Pinned tab + `Include pinned tabs` ON (i.e., pinned tabs eligible) → popup row still shows "pin" badge (intrinsic), and the protected filter chip count includes it.
- [ ] Tab playing YouTube audio + `Protect audio tabs` ON → never discards.
- [ ] Tab with unsaved form (e.g., partially filled Google Form) + `Protect form tabs` ON → not discarded; popup row shows "Form" badge.
- [ ] Tab with unsaved form on a React/contenteditable editor (e.g., GitHub issue body) → after typing, popup row shows "Form" badge (eager-injection captures keystrokes).
- [ ] Whitelisted tab that is also pinned/audio/form → popup shows the more specific badge (pin/audio/form), not "safe" - whitelist is the lowest-priority reason.
- [ ] Disable a protection → matching tabs become eligible.
- [ ] **Force unload** (moon icon on the popup row) overrides all protections.

## 19. Optional Host Permissions + Form Injector
- [ ] On a fresh install, host permissions NOT granted by default.
- [ ] Toggle `Protect form tabs` OFF then ON → permission prompt or recovery banner appears.
- [ ] Grant permission → form-checker injects eagerly on every page load (and lazily for already-open tabs on first check); verify via popup row badges and `window.__tabrestFormCheckLoaded` in DevTools.
- [ ] Revoke via `chrome://extensions` → recovery banner reappears in popup with "Enable" CTA.
- [ ] Toggle `Discarded tab title prefix` ON → if `scripting`/host perms not granted, requests them.

## 20. Snooze

- [ ] Snooze menu shows all four options on the first, middle and last row, after scrolling the list, and with a single row (popup and side panel).
- [ ] Scroll the list, open a snooze menu, then pin or unpin a tab, start or stop sound in one, or let one unload in the background → the list, the filter counts and PROTECTED update at once; the menu stays open while its tab is still in the filtered list, and the list does not scroll away (popup and side panel). When the tab leaves that list, for example unpinned under the Protected filter, its menu closes with it; that is correct.
- [ ] Tab to a snooze button, a snooze menu option or an unload button, then let that tab's title or icon change, or pin the tab → the keyboard focus stays on the same control and the list does not scroll (popup and side panel).
- [ ] Snooze a tab for 30 min → shows "Snoozed" badge; auto-unload skips it.
- [ ] Snooze a domain for 1 h → all current and new tabs on that domain protected.
- [ ] Cancel snooze → tab/domain returns to normal eligibility.
- [ ] Snooze persists across browser restart (within window).
- [ ] Snooze expires automatically when the timer elapses.
- [ ] Snooze a tab, unload it by hand, open it again → still snoozed.

## 21. Suspend Warning Toast
- [ ] Toggle `Show suspend warning` ON; delay = 3000 ms.
- [ ] Open a tab and let it become eligible for auto-unload.
- [ ] Toast appears in-page 3 s before the discard fires.
- [ ] Switch to a long, scrolled page while the toast shows → it is fixed at the top right of the window.
- [ ] Switching to the tab cancels the discard, also when leaving it again before the toast ends.
- [ ] Starting audio/video, modifying a form, or snoozing within the 3 s also cancels.
- [ ] Toggle OFF → no toast; tab discards silently.
- [ ] Custom delay (e.g., 5000 ms) honored.

## 22. YouTube Timestamp Restore

- [ ] Toggle `Save YouTube timestamp` ON.
- [ ] Play a YouTube video to 1:00 then unload the tab.
- [ ] Reload the discarded tab → playback resumes ≥ 0:55.
- [ ] Same on a slow network (DevTools throttling, video loads after more than 5 s) → still resumes; closing the tab before the video loads keeps its entry in `youtube_timestamps`.
- [ ] Click the progress bar while the video still loads → it starts where you clicked, not at the saved position.
- [ ] Visit > 7 days later → cache expired (manual: unload the tab again, then, before reopening it, set `savedAt` back in `youtube_timestamps`, `chrome.storage.local`).

## 23. Scroll Position Restore

- [ ] Toggle `Restore scroll position` ON.
- [ ] Scroll halfway down a long page; let tab discard.
- [ ] Re-open tab → restores within ±50 px of original scroll position.
- [ ] After closing the tab, or re-opening it with form protection on, its entry is gone from `tabrest_scroll_positions`.
- [ ] Cap of 100 entries: discard 110 distinct tabs and verify the oldest entries drop from `tabrest_scroll_positions` (chrome.storage.local).

## 24. Tab Groups

- [ ] Create a tab group with 3 tabs.
- [ ] Popup `Tab groups` selector lists the group with tab count.
- [ ] "Unload this group" discards every tab in the group while keeping the group structure.
- [ ] Toggle `Enable tab groups` OFF → selector hidden.
- [ ] Multi-window: open two windows with different groups → each popup lists only its own window's groups.
- [ ] Side panel mode: with the panel open, create/rename/remove a group → selector updates without reopening.

## 25. Visual Indicators

- [ ] Badge count = number of discarded tabs (toggle `Show badge count`).
- [ ] Discarded tab title prefix shows configured glyph (default `💤`); custom glyph (max 4 chars) saves and applies after the host permission prompt.
- [ ] Toggle prefix OFF → titles unchanged on next discard.
- [ ] Toggle `Mark unloaded tabs with a favicon ring` ON → the favicon of an unloaded tab gets a dashed ring; OFF → no ring on next discard.
- [ ] Wake a ringed tab of a site with no icon, whose server answers `/favicon.ico` with an HTML page → the ring is gone after about 1 s.
- [ ] Popup header RAM percentage updates every ~5 s.

## 26. Memory Estimate Tooltip
- [ ] Hover the RAM stat in popup → tooltip explains the estimate (e.g., "~150 MB per discarded tab").
- [ ] Tooltip text localized in `vi`.
- [ ] Tooltip dismisses on mouse-out.

## 27. Notifications

- [ ] Toggle `Notify on auto-unload` ON.
- [ ] Trigger an auto-unload → desktop notification with tab count + memory saved.
- [ ] Notification respects OS focus-assist / Do Not Disturb.

## 28. Statistics

- [ ] After unloading several tabs, popup `Stats` shows correct today + all-time totals.
- [ ] Keep `Stats` open and unload tabs → the card updates without reopening the popup or side panel.
- [ ] "RAM saved" estimate increases.
- [ ] "Member since" reflects install date.
- [ ] "Reset stats" zeroes counters and confirms via toast.
- [ ] Clear `reviewPromptCompleted`, `reviewPromptDismissCount`, `promoDismissed` and `infoSlotRestUntil` from `chrome.storage.local` first. With fewer than 10 unloaded tabs in total, the slot pinned to the bottom of the popup shows only the card for one of the author's projects.
- [ ] After 10 unloaded tabs in total, reopening the popup shows either the review prompt or the project card, about half of the time each. The Unload buttons stay in the same place.
- [ ] Closing either one empties the slot for 7 days (`infoSlotRestUntil`). Set that value to 0 to skip the wait.
- [ ] Close the project card, use "Reset to Defaults", set `infoSlotRestUntil` to 0, then reopen the popup several times: the project card does not come back.
- [ ] Clear `reviewPromptDismissCount`, then dismiss the review prompt twice, setting `infoSlotRestUntil` to 0 after each time: the prompt does not come back.
- [ ] Clear `reviewPromptDismissCount` again, set `infoSlotRestUntil` to 0, then choose "Leave a review": the prompt does not come back.
- [ ] While the form permission banner is pending, the slot stays empty.

## 29. Sessions

- [ ] Save current window as session "test-1" (popup → Sessions → name → Save).
- [ ] Close all tabs.
- [ ] Restore "test-1" → exact tab list reopens (URLs match, order preserved).
- [ ] Delete "test-1" → entry disappears.
- [ ] With 20 saved sessions the popup layout holds; saving one more is refused with a message.

## 30. Import / Export

For each of: **whitelist**, **blacklist**, **sessions**:

- [ ] Export → JSON copied to clipboard with `version: 1` schema.
- [ ] Empty the list, then Import the previously exported JSON → list restored, no duplicates.
- [ ] Import a JSON with overlap → additive merge, dedup by name (sessions) or domain (whitelist/blacklist).
- [ ] Import whitelist/blacklist with entries already in opposite list → those entries skipped (counted in skipped), no conflict created.
- [ ] Malformed JSON → error toast, no state change.
- [ ] Wrong schema version → rejected with clear message.

## 31. Side Panel Mode

- [ ] Options → Toolbar Action → enable `Open in side panel`.
- [ ] Click toolbar icon → side panel opens (popup does not).
- [ ] Side panel layout responsive at 360 px and 480 px wide.
- [ ] In a window shorter than 650 px, widen the panel → the content fills the panel width.
- [ ] With the panel open, unload a tab (panel button, shortcut or timer) → the numbers at the top update, also with `Track statistics` off.
- [ ] Side panel stays open while switching tabs and windows.
- [ ] Disable side panel → toolbar reverts to popup.
- [ ] All popup interactions (search, filter, snooze, save session, import/export) work in side panel.
- [ ] Open popup (toolbar action set to `popup`) → header shows a side panel icon button.
- [ ] Click the header side panel button → Chrome side panel opens and the popup closes.
- [ ] Open the side panel itself → the header side panel button is hidden (no button when already in side panel view).

## 32. Auto-Open Changelog

- [ ] Bump manifest version from `0.0.4` → `0.0.5` (patch). Reload extension → changelog tab does NOT auto-open.
- [ ] Bump from `0.0.4` → `0.1.0` (minor) → changelog page opens in new tab.
- [ ] Bump from `0.1.0` → `1.0.0` (major) → changelog opens.
- [ ] Restore version; clear `tabrest_lastVersion` from `chrome.storage.local` to retest.

## 33. Theme (Dark / Light)

- [ ] Toggle dark mode in popup → applies instantly.
- [ ] Reopen the popup, side panel and Options in the dark theme → the theme button shows a sun.
- [ ] Open Options in another window → already in dark mode (cross-page sync).
- [ ] Toggle in Options → popup follows.
- [ ] Onboarding & changelog pages match the chosen theme.
- [ ] OS dark mode preference is respected on first install.

## 34. Bug Report / Error Reporting

- [ ] Click "Report a bug" in popup footer → modal opens with auto-filled diagnostics (extension version, Chrome version, platform).
- [ ] Submit → opens the GitHub issue link with prefilled body.
- [ ] Toggle `Send anonymous error reports` OFF → service-worker errors are NOT exfiltrated (verify no outbound network in DevTools).
- [ ] Toggle ON → errors collected via `error-reporter.js` and surfaced (manual: throw a test error).

## 35. Onboarding

- [ ] Fresh install → onboarding tab opens automatically.
- [ ] Walks through key features and links to Options.
- [ ] Theme matches user preference.
- [ ] Re-run onboarding after adding a custom whitelist domain in Options → custom domain is kept; only the suggested domains are added/removed per the checkboxes.
- [ ] Leave an onboarding step open, change that setting from the popup or Options, then press Next without touching the step → the outside change is kept (timer, whitelist, power mode, notifications).
- [ ] Set the timer to Disabled in Options, re-run onboarding with Next only → no timer choice is preselected, the timer stays disabled, and the summary says so.

## 36. i18n Coverage

- [ ] Switch Chrome UI language to Vietnamese.
- [ ] Every string in popup, options, onboarding, changelog, toast, notification, error message renders in Vietnamese (no `__MSG_*__` placeholders, no fallback English unless intentional).
- [ ] Tooltips, badges and durations are translated, and Chrome does not offer to translate the page.
- [ ] Numbers/dates use locale-appropriate formatting.

## 37. Reset Settings to Defaults

- [ ] Popup → Quick Settings → click "Reset to Defaults" → inline confirm shows "Are you sure?" with Yes/Cancel.
- [ ] Click "Cancel" → returns to original button, no changes.
- [ ] Click "Yes" → all settings reset to `SETTINGS_DEFAULTS`; timer and threshold selects update immediately; toast shown.
- [ ] Options → footer → click "Reset to Defaults" → browser confirm dialog appears.
- [ ] Confirm → all settings (checkboxes, selects, radios, whitelist, blacklist) revert to defaults; status toast shown.
- [ ] After reset, verify whitelist contains only default entries (`youtube.com`, `meet.google.com`).
- [ ] After reset, verify power mode reverts to "Normal".

## 38. Settings Sync

- [ ] Sign in to Chrome with a sync-enabled account.
- [ ] Modify settings on Profile A; on Profile B (signed in same account) verify sync within ~1 min.
- [ ] Settings, including the whitelist and blacklist, propagate across devices (`chrome.storage.sync`).
- [ ] Sessions, statistics, snoozes and tab activity stay per-device (`chrome.storage.local`).

## 39. Service Worker Resilience

- [ ] Set `Memory threshold` and `Per-tab JS heap limit` = Disabled first; their 30 s alarm keeps the worker alive and can hide problems.
- [ ] Open a few tabs, then stop the worker at `chrome://serviceworker-internals` (or close its DevTools and wait > 30 s for Chrome to stop it).
- [ ] Leave the tabs alone until the delay has passed.
- [ ] Worker auto-wakes via `chrome.alarms`; auto-unload still fires.
- [ ] Long sessions (≥ 4 h) do not leak memory (`chrome://serviceworker-internals` shows stable heap).

## 40. Cross-Browser Smoke (Chromium variants)

Spot-check on:

- [ ] Brave latest
- [ ] Edge latest
- [ ] Vivaldi latest
- [ ] Opera latest

Verify popup loads, manual unload works, side panel renders (where supported), shortcuts respond.

## 41. Uninstall / Cleanup

- [ ] Remove extension → all alarms cleared.
- [ ] Storage entries cleaned up by Chrome (verify via fresh reinstall: stats reset, no leftover snooze/pause/sessions).
- [ ] No orphaned content scripts in previously injected tabs after reinstall.

## 42. Global Pause

- [ ] Pause for 30 min / 1 h / 2 h / "Until I resume" via the popup pause bar dropdown → bar shows a Resume button plus the remaining time (or "Until I resume").
- [ ] While paused, auto-unload (timer, memory, per-tab heap, startup) does NOT discard any tab.
- [ ] While paused, manual unload actions (Unload Current/Others/Left/Right, context menu, keyboard shortcuts, toolbar-click) still work normally.
- [ ] Toolbar badge shows `❚❚` while paused.
- [ ] Popup tab list hides per-tab countdown timers while paused.
- [ ] A timed pause (30 min/1 h/2 h) auto-resumes when the deadline passes, without user action; badge and countdowns return to normal.
- [ ] "Until I resume" pause stays active until the user clicks Resume.
- [ ] Pause state is device-local (`chrome.storage.local`) - a paused state on one profile does NOT appear on another synced profile.
- [ ] Side panel mode: pause bar reflects the same paused/resumed state as the popup.

---

## Issue Reporting Template

When a check fails, file an issue with:

- Section + checklist item ID (e.g., `§21 Suspend Warning Toast`).
- Steps reproduced.
- Expected vs actual.
- Browser + OS + extension version.
- Service worker DevTools console excerpt.
- Screenshots or screen recording where helpful.

Repository: <https://github.com/lamngockhuong/tabrest/issues>
