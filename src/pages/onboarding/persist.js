import { POWER_MODE_NAME_KEY, WHITELIST_SUGGESTIONS } from "../../shared/constants.js";
import { getSettings, saveSettings } from "../../shared/storage.js";

const ALLOWED_POWER_MODES = new Set(Object.keys(POWER_MODE_NAME_KEY));

// Each step passes the value picked on screen and the value shown when it
// opened. Only the difference is saved, on top of the settings stored right now,
// so a change made elsewhere while the step was open is kept.

export async function persistAutoUnload(value, shown) {
  if (value === shown) return;
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  const current = await getSettings();
  await saveSettings({ ...current, unloadDelayMinutes: minutes });
}

function suggestionSet(domains) {
  return new Set(
    domains
      .map((d) => String(d).trim().toLowerCase())
      .filter((d) => WHITELIST_SUGGESTIONS.includes(d)),
  );
}

// The wizard only controls the suggestion checkboxes, so entries the user added
// elsewhere (e.g. in Options) must survive a re-run of onboarding. Existing
// entries keep their position; newly checked suggestions are appended.
export async function persistWhitelist(domains, shown = []) {
  if (!Array.isArray(domains)) return;
  const checked = suggestionSet(domains);
  const before = suggestionSet(shown);
  const added = [...checked].filter((d) => !before.has(d));
  const removed = [...before].filter((d) => !checked.has(d));
  if (added.length === 0 && removed.length === 0) return;
  const current = await getSettings();
  const next = (current.whitelist || []).filter((d) => !removed.includes(String(d).toLowerCase()));
  const present = new Set(next.map((d) => String(d).toLowerCase()));
  for (const d of added) if (!present.has(d)) next.push(d);
  await saveSettings({ ...current, whitelist: next });
}

export async function persistPowerMode(mode, shown) {
  if (mode === shown) return;
  if (!ALLOWED_POWER_MODES.has(mode)) return;
  const current = await getSettings();
  await saveSettings({ ...current, powerMode: mode });
}

export async function persistNotifications(enabled, shown) {
  if (enabled === shown) return;
  const current = await getSettings();
  await saveSettings({ ...current, notifyOnAutoUnload: !!enabled });
}
