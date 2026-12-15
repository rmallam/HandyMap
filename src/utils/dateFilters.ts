import { Job } from '../types';

export type DateFilterType = 'all' | 'today' | 'yesterday' | 'tomorrow' | 'this_week' | 'last_week' | 'date_range';

/**
 * Parses a YYYY-MM-DD or ISO date string into a local Date object.
 */
export function parseLocalDate(dateStr: string): Date | null {
  if (!dateStr) return null;
  const parts = dateStr.split('-').map(Number);
  if (parts.length === 3 && !parts.some(isNaN)) {
    return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Extracts target date for a job.
 * Only returns a date if the job has an explicit appointmentTime scheduled.
 * Unscheduled jobs return null so they are not falsely treated as today's visits.
 */
export function getJobTargetDate(job: Job): Date | null {
  if (!job.appointmentTime) return null;
  const d = new Date(job.appointmentTime);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Returns the effective date of a job for filtering.
 * If allowFallback is true, falls back to quoteRequestedDate or createdAt if appointmentTime is not set.
 */
export function getJobDate(job: Job, allowFallback: boolean = false): Date | null {
  if (job.appointmentTime) {
    const d = new Date(job.appointmentTime);
    if (!isNaN(d.getTime())) return d;
  }
  if (allowFallback) {
    const fallbackStr = job.quoteRequestedDate || job.createdAt;
    if (fallbackStr) {
      const d = new Date(fallbackStr);
      if (!isNaN(d.getTime())) return d;
    }
  }
  return null;
}

/**
 * Checks whether two Date objects share the same local calendar day.
 */
export function isSameDay(d1: Date, d2: Date): boolean {
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
}

/**
 * Checks whether a job is scheduled or created/requested today.
 */
export function isJobToday(job: Job, now: Date = new Date()): boolean {
  const d = getJobDate(job, true);
  if (!d) return false;
  return isSameDay(d, now);
}

/**
 * Checks whether a job was scheduled or created/requested yesterday.
 */
export function isJobYesterday(job: Job, now: Date = new Date()): boolean {
  const d = getJobDate(job, true);
  if (!d) return false;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return isSameDay(d, yesterday);
}

/**
 * Checks whether a job is scheduled for tomorrow.
 */
export function isJobTomorrow(job: Job, now: Date = new Date()): boolean {
  const d = getJobTargetDate(job);
  if (!d) return false;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return isSameDay(d, tomorrow);
}

/**
 * Checks whether a job falls within the current calendar week (Monday 00:00 to Sunday 23:59:59).
 */
export function isJobThisWeek(job: Job, now: Date = new Date()): boolean {
  const d = getJobDate(job, true);
  if (!d) return false;
  const day = now.getDay(); // 0 is Sunday, 1 is Monday...
  const diffToMonday = (day === 0 ? -6 : 1) - day;
  const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday, 0, 0, 0, 0);
  const endOfWeek = new Date(startOfWeek.getFullYear(), startOfWeek.getMonth(), startOfWeek.getDate() + 6, 23, 59, 59, 999);
  return d >= startOfWeek && d <= endOfWeek;
}

/**
 * Checks whether a job falls within the previous calendar week (Monday 00:00 to Sunday 23:59:59 of last week).
 */
export function isJobLastWeek(job: Job, now: Date = new Date()): boolean {
  const d = getJobDate(job, true);
  if (!d) return false;
  const day = now.getDay(); // 0 is Sunday, 1 is Monday...
  const diffToThisMonday = (day === 0 ? -6 : 1) - day;
  const startOfThisWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToThisMonday, 0, 0, 0, 0);
  const startOfLastWeek = new Date(startOfThisWeek.getFullYear(), startOfThisWeek.getMonth(), startOfThisWeek.getDate() - 7, 0, 0, 0, 0);
  const endOfLastWeek = new Date(startOfThisWeek.getFullYear(), startOfThisWeek.getMonth(), startOfThisWeek.getDate() - 1, 23, 59, 59, 999);
  return d >= startOfLastWeek && d <= endOfLastWeek;
}

/**
 * Checks whether a job falls within a custom date range (inclusive).
 */
export function isJobInDateRange(
  job: Job,
  startDateStr?: string,
  endDateStr?: string
): boolean {
  if (!startDateStr && !endDateStr) return true;
  const d = getJobDate(job, true);
  if (!d) return false;

  if (startDateStr) {
    const s = parseLocalDate(startDateStr);
    if (s) {
      s.setHours(0, 0, 0, 0);
      if (d < s) return false;
    }
  }
  if (endDateStr) {
    const e = parseLocalDate(endDateStr);
    if (e) {
      e.setHours(23, 59, 59, 999);
      if (d > e) return false;
    }
  }
  return true;
}

/**
 * Filters a job by DateFilterType.
 */
export function matchesDateFilter(
  job: Job,
  filter: DateFilterType,
  now: Date = new Date(),
  customStartDate?: string,
  customEndDate?: string
): boolean {
  if (filter === 'all') return true;
  if (filter === 'today') return isJobToday(job, now);
  if (filter === 'yesterday') return isJobYesterday(job, now);
  if (filter === 'tomorrow') return isJobTomorrow(job, now);
  if (filter === 'this_week') return isJobThisWeek(job, now);
  if (filter === 'last_week') return isJobLastWeek(job, now);
  if (filter === 'date_range') return isJobInDateRange(job, customStartDate, customEndDate);
  return true;
}

/**
 * Counts how many jobs match each date filter option.
 */
export function calculateDateFilterCounts(
  jobs: Job[],
  now: Date = new Date(),
  customStartDate?: string,
  customEndDate?: string
): {
  all: number;
  today: number;
  yesterday: number;
  tomorrow: number;
  this_week: number;
  last_week: number;
  date_range: number;
} {
  let today = 0;
  let yesterday = 0;
  let tomorrow = 0;
  let this_week = 0;
  let last_week = 0;
  let date_range = 0;

  for (const job of jobs) {
    if (isJobToday(job, now)) today++;
    if (isJobYesterday(job, now)) yesterday++;
    if (isJobTomorrow(job, now)) tomorrow++;
    if (isJobThisWeek(job, now)) this_week++;
    if (isJobLastWeek(job, now)) last_week++;
    if (customStartDate || customEndDate) {
      if (isJobInDateRange(job, customStartDate, customEndDate)) date_range++;
    }
  }

  return {
    all: jobs.length,
    today,
    yesterday,
    tomorrow,
    this_week,
    last_week,
    date_range
  };
}

/**
 * Returns a human-friendly label for a job's scheduled timing relative to today.
 * e.g. "Today at 2:30 PM", "Tomorrow at 9:00 AM", or "Thu, 15 Oct at 11:00 AM"
 */
export function getRelativeJobDateLabel(dateStr?: string, now: Date = new Date()): string | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return null;

  const timeStr = d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', hour12: true });

  if (isSameDay(d, now)) {
    return `Today at ${timeStr}`;
  }

  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (isSameDay(d, tomorrow)) {
    return `Tomorrow at ${timeStr}`;
  }

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (isSameDay(d, yesterday)) {
    return `Yesterday at ${timeStr}`;
  }

  return `${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })} at ${timeStr}`;
}

/**
 * Formats a scheduled appointment timestamp into a rich, human-readable date & time object:
 * e.g. "Wed, 22 Oct • 2:30 PM", "Today • 9:00 AM", "Tomorrow • 11:15 AM", "Yesterday • 4:00 PM"
 */
export function formatScheduledDateTime(dateStr?: string, now: Date = new Date()): {
  relativeDay: string; // e.g. "Today", "Tomorrow", "Yesterday", "Wed, 22 Oct"
  dayOfWeek: string;   // e.g. "Wed", "Thu"
  dayOfWeekLong: string; // e.g. "Wednesday"
  dateShort: string;   // e.g. "22 Oct"
  time: string;        // e.g. "2:30 PM"
  fullLabel: string;   // e.g. "Wed, 22 Oct at 2:30 PM"
  isToday: boolean;
  isTomorrow: boolean;
  isYesterday: boolean;
} | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return null;

  const time = d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', hour12: true });
  const dayOfWeek = d.toLocaleDateString('en-AU', { weekday: 'short' });
  const dayOfWeekLong = d.toLocaleDateString('en-AU', { weekday: 'long' });
  const dateShort = d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });

  const isToday = isSameDay(d, now);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const isTomorrow = isSameDay(d, tomorrow);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const isYesterday = isSameDay(d, yesterday);

  let relativeDay = `${dayOfWeek}, ${dateShort}`;
  if (isToday) relativeDay = 'Today';
  else if (isTomorrow) relativeDay = 'Tomorrow';
  else if (isYesterday) relativeDay = 'Yesterday';

  const fullLabel = `${relativeDay} at ${time}`;

  return {
    relativeDay,
    dayOfWeek,
    dayOfWeekLong,
    dateShort,
    time,
    fullLabel,
    isToday,
    isTomorrow,
    isYesterday
  };
}

/**
 * Formats a job's creation / quote-request date for display on unscheduled cards:
 * e.g. "Added Today", "Added Yesterday", "Added 15 Dec"
 */
export function formatAddedDateLabel(
  job: Pick<Job, 'createdAt' | 'quoteRequestedDate'>,
  now: Date = new Date()
): { label: string; isToday: boolean } | null {
  const raw = job.createdAt || job.quoteRequestedDate;
  if (!raw) return null;
  const d = new Date(raw);
  if (isNaN(d.getTime())) return null;

  if (isSameDay(d, now)) {
    return { label: 'Added Today', isToday: true };
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (isSameDay(d, yesterday)) {
    return { label: 'Added Yesterday', isToday: false };
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  const dateShort = d.toLocaleDateString(
    'en-AU',
    sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }
  );
  return { label: `Added ${dateShort}`, isToday: false };
}

/**
 * Sorts jobs strictly by newest created / requested date first (Latest Added).
 */
export function sortJobsByLatestAdded(jobs: Job[]): Job[] {
  return [...jobs].sort((a, b) => {
    const createdA = new Date(a.createdAt || a.quoteRequestedDate || a.appointmentTime || 0).getTime();
    const createdB = new Date(b.createdAt || b.quoteRequestedDate || b.appointmentTime || 0).getTime();
    return createdB - createdA;
  });
}

/**
 * Smart schedule sort:
 * 1. Today & Upcoming scheduled jobs (appointmentTime >= start of today): ascending (earliest upcoming visit first).
 * 2. Unscheduled leads & quotes (no appointmentTime): newest created/requested first so fresh leads are immediately visible.
 * 3. Past scheduled jobs (appointmentTime < start of today): most recent past day first (ascending time within the same day) so old October appointments never bury current work.
 */
export function sortJobsByScheduledAscending(jobs: Job[], now: Date = new Date()): Job[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();

  const getTier = (time: number | null): number => {
    if (time !== null && !isNaN(time)) {
      return time >= startOfToday ? 0 : 2;
    }
    return 1;
  };

  return [...jobs].sort((a, b) => {
    const rawTimeA = a.appointmentTime ? new Date(a.appointmentTime).getTime() : null;
    const rawTimeB = b.appointmentTime ? new Date(b.appointmentTime).getTime() : null;
    const timeA = rawTimeA !== null && !isNaN(rawTimeA) ? rawTimeA : null;
    const timeB = rawTimeB !== null && !isNaN(rawTimeB) ? rawTimeB : null;

    const tierA = getTier(timeA);
    const tierB = getTier(timeB);
    if (tierA !== tierB) return tierA - tierB;

    // Tier 0: Today & Upcoming scheduled appointments -> chronological ascending
    if (tierA === 0 && timeA !== null && timeB !== null) {
      return timeA - timeB;
    }

    // Tier 1: Unscheduled jobs -> newest created / requested first
    if (tierA === 1) {
      const createdA = new Date(a.createdAt || a.quoteRequestedDate || 0).getTime();
      const createdB = new Date(b.createdAt || b.quoteRequestedDate || 0).getTime();
      return createdB - createdA;
    }

    // Tier 2: Past scheduled appointments -> most recent past day first, ascending time within same day
    if (timeA !== null && timeB !== null) {
      const dA = new Date(timeA);
      const dB = new Date(timeB);
      const dayStartA = new Date(dA.getFullYear(), dA.getMonth(), dA.getDate()).getTime();
      const dayStartB = new Date(dB.getFullYear(), dB.getMonth(), dB.getDate()).getTime();
      if (dayStartA !== dayStartB) return dayStartB - dayStartA;
      return timeA - timeB;
    }

    return 0;
  });
}

export type JobSortMode = 'latest' | 'schedule';

/**
 * Extracts a calendar day grouping key (YYYY-MM-DD) for a job.
 * - In 'schedule' mode: groups by appointmentTime, or 'unscheduled' if none.
 * - In 'latest' mode: groups by createdAt / quoteRequestedDate ('added:YYYY-MM-DD').
 */
export function getJobDayGroupKey(job: Job, sortMode: JobSortMode = 'schedule'): string {
  if (sortMode === 'latest') {
    const raw = job.createdAt || job.quoteRequestedDate || job.appointmentTime;
    if (!raw) return 'added:unknown';
    const d = new Date(raw);
    if (isNaN(d.getTime())) return 'added:unknown';
    return `added:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  if (!job.appointmentTime) return 'unscheduled';
  const d = new Date(job.appointmentTime);
  if (isNaN(d.getTime())) return 'unscheduled';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Formats a day group key into a human-friendly header title.
 */
export function formatDayGroupHeader(groupKey: string, now: Date = new Date()): string {
  if (groupKey === 'unscheduled') return 'Unscheduled Quotes & Leads (Newest First)';
  if (groupKey === 'added:unknown') return 'Other Jobs';

  const isAddedMode = groupKey.startsWith('added:');
  const cleanKey = isAddedMode ? groupKey.slice('added:'.length) : groupKey;

  const parts = cleanKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return groupKey;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);

  if (isAddedMode) {
    if (isSameDay(d, now)) {
      return `Added Today (${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })})`;
    }
    if (isSameDay(d, yesterday)) {
      return `Added Yesterday (${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })})`;
    }
    return `Added ${d.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'short' })}`;
  }

  if (isSameDay(d, now)) {
    return `Today (${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })})`;
  }
  if (isSameDay(d, tomorrow)) {
    return `Tomorrow (${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })})`;
  }
  if (isSameDay(d, yesterday)) {
    return `Yesterday (${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })})`;
  }

  if (d < yesterday) {
    return `Past Visit • ${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}`;
  }

  return d.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'short' });
}
