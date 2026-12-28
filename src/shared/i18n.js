// Internationalization helper module
// Uses Chrome's built-in i18n API

/**
 * Get translated message
 * @param {string} key - Message key from messages.json
 * @param {string|string[]} substitutions - Optional substitution values
 * @returns {string} Translated message or key if not found
 */
export function t(key, substitutions) {
  const message = chrome.i18n.getMessage(key, substitutions);
  return message || key; // Fallback to key if not found
}

// Language of the messages Chrome picked. It differs from the browser language when
// the extension has no translation for that one and falls back to English.
function messageLocale() {
  return chrome.i18n.getMessage("localeCode") || "en";
}

/**
 * Format an amount of time in the language of the messages
 * @param {number} value
 * @param {string} unit - "second", "minute", "hour" or "day"
 * @param {"long"|"short"|"narrow"} display
 */
export function formatUnit(value, unit, display = "long") {
  const locale = messageLocale();
  // The narrow units of Japanese are Latin letters ("5m")
  const unitDisplay = locale === "ja" && display === "narrow" ? "short" : display;
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay }).format(value);
}

/**
 * Format a minute count as a compact label: "45m", "2h", "1h20m"
 * @param {number} mins
 */
export function formatMinutesShort(mins) {
  const parts = [
    [Math.floor(mins / 60), "hour"],
    [mins % 60, "minute"],
  ]
    .filter(([value, unit]) => value > 0 || (unit === "minute" && mins === 0))
    .map(([value, unit]) => formatUnit(value, unit, "narrow"));
  // "1h20m", but "1 giờ 20 phút" in languages that put a space before the unit
  return parts.join(/\s/.test(parts[0]) ? " " : "");
}

/**
 * Format how long ago something happened, as a date once it is a week old
 * @param {number} timestamp
 */
export function formatRelativeTime(timestamp) {
  const mins = Math.floor((Date.now() - timestamp) / 60000);
  if (mins < 1) return t("justNow");
  if (mins < 60) return t("timeAgo", [formatUnit(mins, "minute", "narrow")]);
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t("timeAgo", [formatUnit(hrs, "hour", "narrow")]);
  const days = Math.floor(hrs / 24);
  if (days === 1) {
    return new Intl.RelativeTimeFormat(messageLocale(), { numeric: "auto" }).format(-1, "day");
  }
  if (days < 7) return t("timeAgo", [formatUnit(days, "day", "narrow")]);
  return new Date(timestamp).toLocaleDateString();
}

/**
 * Apply translations to elements with data-i18n attributes, and set the page
 * language so Chrome does not offer to translate a translated page
 * Call after DOM is ready or after dynamic content is added
 */
export function localizeHtml() {
  document.documentElement.lang = messageLocale();

  // Text content, with an optional value for the message, e.g. data-i18n-arg="3"
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    const msg = chrome.i18n.getMessage(key, el.getAttribute("data-i18n-arg") ?? undefined);
    if (msg) el.textContent = msg;
  });

  // Placeholders
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    const msg = chrome.i18n.getMessage(key);
    if (msg) el.placeholder = msg;
  });

  // Titles (tooltips)
  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const key = el.getAttribute("data-i18n-title");
    const msg = chrome.i18n.getMessage(key);
    if (msg) el.title = msg;
  });

  // Durations: "<value> <unit>" with an optional display width, e.g. "30 minute short"
  document.querySelectorAll("[data-i18n-duration]").forEach((el) => {
    const [value, unit, display] = el.getAttribute("data-i18n-duration").split(" ");
    el.textContent = formatUnit(Number(value), unit, display);
  });
}

/**
 * Get current UI language
 * @returns {string} Language code (e.g., 'en', 'vi')
 */
export function getUILanguage() {
  return chrome.i18n.getUILanguage();
}

const DOCS_BASE = "https://tabrest.ohnice.app";

// Anchors are slugified headings in website/src/content/docs/{en,vi}/whitelist-config.mdx.
// Vietnamese diacritics are stripped by Astro's slugger.
export function getMemorySaverDocsUrl() {
  const lang = getUILanguage().toLowerCase();
  if (lang.startsWith("vi")) {
    return `${DOCS_BASE}/vi/docs/whitelist-config#cung-ton-tai-voi-chrome-memory-saver`;
  }
  return `${DOCS_BASE}/docs/whitelist-config#coexistence-with-chrome-memory-saver`;
}
