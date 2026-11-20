// Google Calendar connector for ARC: separate from Grove, with its own
// authorization state and read-only scope. Uses the Google client below when
// configured; tests may supply a synthetic reader instead.
import { CALENDAR_SCOPE } from './google-calendar.mjs';

export { CALENDAR_SCOPE };
export const CALENDAR_CAPABILITIES = [
  { tool: 'calendar.list_events', scope: CALENDAR_SCOPE, effect: 'read' },
];
export function createCalendarConnector({ reader = null, google = null } = {}) {
  return {
    name: 'google-calendar',
    capabilities: CALENDAR_CAPABILITIES,
    google,
    async status() {
      if (reader) return { state: 'connected', scope: CALENDAR_SCOPE };
      if (google) return google.status();
      return {
        state: 'not-authorized',
        scope: CALENDAR_SCOPE,
        message: 'Google Calendar is not connected. Authorization is paused.',
      };
    },
    async listEvents(date, timeZone) {
      if (reader) return reader(date, timeZone);
      if (google) return google.listEvents(date, timeZone);
      throw Object.assign(new Error('Google Calendar is not connected.'), {
        code: 'not-authorized',
      });
    },
  };
}
