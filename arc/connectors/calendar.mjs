// Google Calendar connector: separate from Grove, with its own authorization
// state. Read-only scope only. Real OAuth is paused by the owner; the existing
// tested OAuth/DPAPI implementation (scripts/arc-calendar.mjs) is the code to
// move behind this interface when the trial is approved.
export const CALENDAR_SCOPE =
  'https://www.googleapis.com/auth/calendar.events.readonly';
export const CALENDAR_CAPABILITIES = [
  { tool: 'calendar.list_events', scope: CALENDAR_SCOPE, effect: 'read' },
];
export function createCalendarConnector({ reader = null } = {}) {
  return {
    name: 'google-calendar',
    capabilities: CALENDAR_CAPABILITIES,
    async status() {
      return reader
        ? { state: 'connected', scope: CALENDAR_SCOPE }
        : {
            state: 'not-authorized',
            scope: CALENDAR_SCOPE,
            message: 'Google Calendar is not connected. Authorization is paused.',
          };
    },
    async listEvents(date) {
      if (!reader)
        throw Object.assign(new Error('Google Calendar is not connected.'), {
          code: 'not-authorized',
        });
      return reader(date);
    },
  };
}
