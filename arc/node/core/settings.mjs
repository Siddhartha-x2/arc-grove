// ARC's own settings (not Grove's): time zone used when no connector supplies
// one, the waking window for free-time search, and a default focus length.
import fs from 'node:fs';
import path from 'node:path';
import { validZone } from './time.mjs';

export const DEFAULT_SETTINGS = {
  timeZone: 'Asia/Kolkata',
  dayStart: 7 * 60,
  dayEnd: 22 * 60,
  focusMinutes: 45,
  // Daily briefing time in minutes from midnight, or null (off).
  briefingTime: null,
};
const minute = (v) => Number.isInteger(v) && v >= 0 && v <= 1440;
export function validSettings(s) {
  return (
    !!s &&
    typeof s === 'object' &&
    Object.keys(s).every((k) => k in DEFAULT_SETTINGS) &&
    (s.timeZone === undefined || (typeof s.timeZone === 'string' && validZone(s.timeZone))) &&
    (s.dayStart === undefined || minute(s.dayStart)) &&
    (s.dayEnd === undefined || minute(s.dayEnd)) &&
    (s.focusMinutes === undefined || (Number.isInteger(s.focusMinutes) && s.focusMinutes >= 15 && s.focusMinutes <= 120)) &&
    (s.briefingTime === undefined || s.briefingTime === null || minute(s.briefingTime))
  );
}
export function createSettings(dir) {
  const file = path.join(dir, 'settings.json');
  const load = () => {
    try {
      const s = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (validSettings(s)) {
        const merged = { ...DEFAULT_SETTINGS, ...s };
        if (merged.dayEnd > merged.dayStart) return merged;
      }
    } catch {}
    return { ...DEFAULT_SETTINGS };
  };
  return {
    get: load,
    set(changes) {
      const next = { ...load(), ...changes };
      if (!validSettings(next) || next.dayEnd <= next.dayStart) throw new Error('Those settings are not valid.');
      fs.writeFileSync(file + '.tmp', JSON.stringify(next, null, 2), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
      return next;
    },
  };
}
