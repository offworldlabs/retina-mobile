import type { SkyLaunch } from '@/api';

// Launch Library 2 says how exactly a launch time (NET, "No Earlier Than") is known by a precision
// name, one of the 17 in its own list (https://ll.thespacedevs.com/2.3.0/config/net_precisions/):
// "Second", "Minute", "Hour", "Morning", "Afternoon", "Day", "Week", "Month", "Quarter 1" to
// "Quarter 4", "Year Half 1", "Year Half 2", "Year", "Fiscal Year" and "Decade". Space Launch
// Now's own formatter reads every coarse NET in UTC:
// https://github.com/ItsCalebJones/SpaceLaunchNow-Server/blob/4d57157a3dbfb68e69cfa405a9c6dfc9942ed5c2/src/web/templatetags/sln_utils.py
// Only "Second" and "Minute" carry a clock time worth counting down to. A name not handled below
// reads as "No earlier than" its date, which is always true of a NET.
const EXACT_PRECISIONS: ReadonlySet<string> = new Set(['Second', 'Minute']);

// First and last month (0-based) of the periods a NET can be known to.
const PERIOD_MONTHS: ReadonlyMap<string, readonly [number, number]> = new Map([
  ['Quarter 1', [0, 2]],
  ['Quarter 2', [3, 5]],
  ['Quarter 3', [6, 8]],
  ['Quarter 4', [9, 11]],
  ['Year Half 1', [0, 5]],
  ['Year Half 2', [6, 11]],
]);

// Launch statuses by abbreviation as Launch Library 2's own list gives them, "Payload Deployed"
// (id 9) as 'Deployed' (https://ll.thespacedevs.com/2.3.0/config/launch_statuses/), worded after
// the status flowchart of The Space Devs' librarians
// (https://github.com/TheSpaceDevs/Librarian-Resources/blob/main/LL2_status_flowchart.png). A
// status not listed here is shown as it comes.
const STATUS_WORDS: ReadonlyMap<string, string> = new Map([
  ['Go', 'Go for launch'],
  ['TBC', 'To be confirmed'],
  ['TBD', 'To be determined'],
  ['Hold', 'On hold'],
  ['In Flight', 'In flight'],
  ['Success', 'Launch successful'],
  ['Deployed', 'Payload deployed'],
  ['Failure', 'Launch failure'],
  ['Partial Failure', 'Partial failure'],
]);

/** Statuses never marked in the sky view: a placeholder date, or a count stopped on the pad. */
export const HIDDEN_STATUSES: ReadonlySet<string> = new Set(['TBD', 'Hold']);

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_WORDS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** True only when the launch time is known to the minute or second, so a countdown is honest. */
export function hasExactTime(launch: Pick<SkyLaunch, 'net_precision'>): boolean {
  return launch.net_precision !== null && EXACT_PRECISIONS.has(launch.net_precision);
}

/**
 * 'Launch in 13 min' before the NET (whole minutes rounded up), 'Launched just now' in the minute
 * after it, then 'Launched 5 min ago' (rounded down).
 */
export function countdownText(net: string, at: Date): string {
  const untilMs = Date.parse(net) - at.getTime();
  if (Number.isNaN(untilMs)) return 'Time unknown';
  if (untilMs > 0) return `Launch in ${Math.max(1, Math.ceil(untilMs / MINUTE_MS))} min`;
  const minutes = Math.floor(-untilMs / MINUTE_MS);
  return minutes < 1 ? 'Launched just now' : `Launched ${minutes} min ago`;
}

/** 'Mon 21 Dec' and '14:32' in the phone's time zone on a 24-hour clock, English like the app. */
function localDayAndClock(at: Date): { day: string; clock: string } {
  // Each part is formatted on its own, so the line reads the same in every region.
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', options).format(at);
  return {
    day: `${format({ weekday: 'short' })} ${format({ day: 'numeric' })} ${format({ month: 'short' })}`,
    clock: format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  };
}

/**
 * The whole UTC hour nearest to `at`, half past rounding up: the hour a NET known to the hour
 * names. Never rounded on the phone's clock, whose hours start at half past in some zones.
 */
function nearestUtcHour(at: Date): Date {
  return new Date(Math.round(at.getTime() / HOUR_MS) * HOUR_MS);
}

/** '21 Dec 2026', read in UTC. */
const utcDate = (at: Date) =>
  `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;

/**
 * A launch's time in words that claim no more than Launch Library 2 knows: a clock time only for a
 * NET known to the minute or second; for one known to the hour, 'around' the whole UTC hour it
 * names, read on the phone's clock (14:00 UTC is 'around 19:30' in a +5:30 zone); and only a day,
 * week, month, quarter, half or year for coarser ones. Those are read in UTC: a date-only NET
 * moved into the phone's time zone could fall on the day before.
 */
export function launchTimeText(launch: Pick<SkyLaunch, 'net' | 'net_precision'>): string {
  const ms = Date.parse(launch.net);
  if (Number.isNaN(ms)) return 'Time unknown';
  const at = new Date(ms);
  const year = at.getUTCFullYear();
  const precision = launch.net_precision;
  const period = precision === null ? undefined : PERIOD_MONTHS.get(precision);
  if (period) return `${MONTH_WORDS[period[0]]} to ${MONTH_WORDS[period[1]]} ${year}`;
  switch (precision) {
    case 'Second':
    case 'Minute': {
      const { day, clock } = localDayAndClock(at);
      return `${day}, ${clock}`;
    }
    case 'Hour': {
      const { day, clock } = localDayAndClock(nearestUtcHour(at));
      return `${day}, around ${clock}`;
    }
    case 'Day':
      return `${WEEKDAYS[at.getUTCDay()]} ${utcDate(at)}`;
    case 'Week':
      return `Week of ${utcDate(at)}`;
    case 'Month':
      return `${MONTH_WORDS[at.getUTCMonth()]} ${year}`;
    case 'Year':
      return String(year);
    default:
      return `No earlier than ${utcDate(at)}`;
  }
}

/** A launch status in words, 'Go' -> 'Go for launch'; a status not listed comes back as it is. */
export function launchStatusText(abbrev: string): string {
  return STATUS_WORDS.get(abbrev) ?? abbrev;
}
