// Content script for YouTube timestamp tracking
// Saves video playback position before tab is discarded, restores on reload

// Current playback position, or null when there is nothing worth restoring.
// The service worker stores it under the video id from the tab URL; this script
// cannot reach extension storage.
function getCurrentPlayback() {
  const video = document.querySelector("video");
  if (!video || video.duration < 60) return null; // Skip short videos (<1 min)
  const timestamp = Math.floor(video.currentTime);
  if (timestamp < 10) return null; // Skip if <10s watched
  return { timestamp, duration: Math.floor(video.duration) };
}

const watchedVideoId = () => new URLSearchParams(window.location.search).get("v");

const SEEK_KEY_RE = /^(Arrow(Left|Right)|Home|End|[0-9jl])$/i;
const TEXT_FIELDS = "input, textarea, [contenteditable]";

// A link to another time of the video being watched, such as a chapter
function isTimeLink(link) {
  if (!link) return false;
  const params = new URL(link.href, window.location.href).searchParams;
  return params.has("t") && params.get("v") === watchedVideoId();
}

// True for a click or key press the user makes to choose a place in the video
function isUserSeek(event) {
  if (!event.isTrusted) return false;
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  if (event.type === "pointerdown") {
    // Other buttons and Shift open a menu, a tab or a window
    if (event.button !== 0 || event.shiftKey) return false;
    const { target } = event;
    return !!target?.closest?.(".ytp-progress-bar") || isTimeLink(target?.closest?.("a[href]"));
  }
  return SEEK_KEY_RE.test(event.key) && !event.target?.closest?.(TEXT_FIELDS);
}

// Seek to the saved position once the video can seek, however long that takes.
// The service worker forgets a position when it hands it over, so ask only then:
// a tab closed or unloaded while its video still loads keeps the position.
function restoreTimestamp() {
  const videoId = watchedVideoId();
  if (!videoId) return;

  let userSeeked = false;
  const onInput = (event) => {
    userSeeked ||= isUserSeek(event);
  };

  // Media events do not bubble, but they can be captured on the document. That
  // also covers a video element added later.
  const onMetadata = async () => {
    const video = document.querySelector("video");
    if (!(video?.readyState >= 1)) return; // HAVE_METADATA or higher
    document.removeEventListener("loadedmetadata", onMetadata, true);

    try {
      if (watchedVideoId() !== videoId) return;
      const response = await chrome.runtime.sendMessage({ action: "takeYouTubeTimestamp" });
      const saved = response?.playback;
      if (!saved || userSeeked || watchedVideoId() !== videoId) return;

      // Only restore if not near end (last 30s)
      if (saved.timestamp < saved.duration - 30) {
        video.currentTime = saved.timestamp;
      }
    } catch {
      // Ignore errors during restore
    } finally {
      document.removeEventListener("pointerdown", onInput, true);
      document.removeEventListener("keydown", onInput, true);
    }
  };

  document.addEventListener("pointerdown", onInput, true);
  document.addEventListener("keydown", onInput, true);
  document.addEventListener("loadedmetadata", onMetadata, true);
  onMetadata();
}

// Listen for messages from background
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action === "saveYouTubeTimestamp") {
    sendResponse({ playback: getCurrentPlayback() });
  }
});

// Restore timestamp on page load
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", restoreTimestamp);
} else {
  restoreTimestamp();
}

// Error bridge: forward extension-origin errors to SW for Sentry reporting
// Load-once guard prevents duplicate listeners on injection re-runs
if (!window.__tabrestYoutubeErrorBridgeLoaded) {
  window.__tabrestYoutubeErrorBridgeLoaded = true;

  const SENTRY_SURFACE_TAG = "content_youtube";
  const isExtensionFrame = (stack) =>
    typeof stack === "string" &&
    (stack.includes("chrome-extension://") || stack.includes(chrome.runtime.id));

  function forwardError(err, source) {
    try {
      const stack = err?.stack || "";
      if (!isExtensionFrame(stack)) return;
      chrome.runtime
        .sendMessage({
          command: "captureError",
          error: { name: err?.name || "Error", message: err?.message || String(err), stack },
          context: { surface: SENTRY_SURFACE_TAG, source },
        })
        .catch(() => {}); // extension context invalidated → swallow
    } catch {
      // never crash content script over telemetry
    }
  }

  window.addEventListener("error", (e) => {
    // Page-dispatched (untrusted) or cross-world errors carry no Error object we own
    if (!e.isTrusted || !e.error) return;
    forwardError(e.error, "uncaught");
  });
  window.addEventListener("unhandledrejection", (e) => {
    // Wrapping a non-Error reason here would stamp it with an extension frame
    if (!e.isTrusted || !(e.reason instanceof Error)) return;
    forwardError(e.reason, "unhandledrejection");
  });
}
