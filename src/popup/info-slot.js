// Decides what the slot at the bottom of the popup shows: at most one item per open.
// No DOM code here, popup.js renders the result.

const PROMO_REF = "tabrest";
const REVIEW_MIN_UNLOADED_TABS = 10;
const REVIEW_MAX_DISMISSALS = 2;

// Closing any item keeps the whole slot empty for this long, so that another item
// does not take the place of the one just closed
export const INFO_SLOT_REST_MS = 7 * 24 * 60 * 60 * 1000;

export const INFO_SLOT_REST_KEY = "infoSlotRestUntil";

// Kept in local storage and not in the settings, which "Reset to Defaults" overwrites
export const INFO_SLOT_KEYS = [
  "stats",
  "reviewPromptCompleted",
  "reviewPromptDismissCount",
  "promoDismissed",
  "pendingHostPermBanner",
  INFO_SLOT_REST_KEY,
];

// The author's other projects. The list ships with the extension, so showing one
// makes no network request. Names are brands, only descriptions are translated.
export const PROMO_PRODUCTS = [
  {
    name: "GitHub Flex",
    descKey: "promoGithubFlexDesc",
    url: "https://github-flex.ohnice.app",
  },
  {
    name: "Termote",
    descKey: "promoTermoteDesc",
    url: "https://termote.ohnice.app",
  },
  {
    name: "Specpin",
    descKey: "promoSpecpinDesc",
    url: "https://specpin.ohnice.app",
  },
];

/**
 * Everything the slot can show. `isEligible` and `dismiss` get the stored values of
 * INFO_SLOT_KEYS; `dismiss` returns the values to save when the user closes the item.
 */
export const INFO_ITEMS = [
  {
    id: "review",
    isEligible: (state) =>
      (state.stats?.totalTabsSuspended ?? 0) >= REVIEW_MIN_UNLOADED_TABS &&
      !state.reviewPromptCompleted &&
      (state.reviewPromptDismissCount || 0) < REVIEW_MAX_DISMISSALS,
    dismiss: (state) => ({ reviewPromptDismissCount: (state.reviewPromptDismissCount || 0) + 1 }),
  },
  {
    id: "promo",
    isEligible: (state) => !state.promoDismissed,
    dismiss: () => ({ promoDismissed: true }),
  },
];

function pickRandom(list, random) {
  return list[Math.floor(random() * list.length)];
}

function isResting(state, now) {
  const remaining = (state[INFO_SLOT_REST_KEY] || 0) - now;
  // A longer wait than a full rest means that the system clock was set back
  return remaining > 0 && remaining <= INFO_SLOT_REST_MS;
}

/** Pick one eligible item with equal chance, or null to keep the slot empty */
export function pickInfoItem(
  state,
  { now = Date.now(), random = Math.random, items = INFO_ITEMS } = {},
) {
  // The permission banner reports lost protection, so nothing competes with it
  if (state.pendingHostPermBanner?.length) return null;
  if (isResting(state, now)) return null;
  return (
    pickRandom(
      items.filter((item) => item.isEligible(state)),
      random,
    ) ?? null
  );
}

/** Everything to save when the user closes an item, for a single storage write */
export function dismissChanges(item, state, now = Date.now()) {
  return { ...item.dismiss(state), [INFO_SLOT_REST_KEY]: now + INFO_SLOT_REST_MS };
}

/** Pick one of the author's projects with equal chance */
export function pickPromo(random = Math.random) {
  return pickRandom(PROMO_PRODUCTS, random);
}

/** Tag the link so the project's site can tell where the visit came from */
export function promoUrl(product) {
  const url = new URL(product.url);
  url.searchParams.set("ref", PROMO_REF);
  return url.href;
}
