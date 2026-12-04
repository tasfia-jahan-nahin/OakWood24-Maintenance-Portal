import { supabase } from './supabase';

export const metrics = {
  proformas: 'Proformas completed', queries: 'Queries resolved', approvals: 'Approvals given',
  activated: 'Candidates activated', inactivated: 'Candidates inactivated', calls: 'Calls made',
  emails: 'Emails sent', chased: 'Candidates chased',
};
export type Metric = keyof typeof metrics;
export const metricKeys = Object.keys(metrics) as Metric[];
export type Counts = Record<Metric, number>;
export type OtherWork = { title: string; quantity: string; description: string };
export type Day = { counts: Partial<Counts>; other: OtherWork[] };
export type Event = { date: string; metric: 'activated' | 'inactivated' | 'chased'; candidate: string };
export type Period = { start: string; end: string };
export type Report = Period & { author: string; counts: Counts; other: (OtherWork & { date: string })[]; weeks?: (Period & { counts: Counts })[] };
export type SavedReport = { period_start: string; kind: 'week' | 'month'; content: Report };

export function addDays(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}

export function weekOf(date: string): Period {
  const start = addDays(date, -((new Date(date).getUTCDay() + 6) % 7));
  return { start, end: addDays(start, 6) };
}

export function monthOf(month: string): Period {
  const [year, number] = month.split('-').map(Number);
  return { start: `${month}-01`, end: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10) };
}

export function dhakaDate(time: string) {
  return new Date(Date.parse(time) + 21600000).toISOString().slice(0, 10);
}

export function summarize(period: Period, days: Record<string, Day>, events: Event[], author: string): Report {
  const counts = Object.fromEntries(metricKeys.map((key) => [key, 0])) as Counts;
  const other: Report['other'] = [];
  const chased = new Set<string>();
  for (const { date, metric, candidate } of events) {
    if (date < period.start || date > period.end || days[date]?.counts[metric] !== undefined) continue;
    if (metric === 'chased') chased.add(candidate);
    else counts[metric]++;
  }
  counts.chased = chased.size;
  for (const [date, day] of Object.entries(days).sort(([a], [b]) => a.localeCompare(b))) {
    if (date < period.start || date > period.end) continue;
    for (const key of metricKeys) counts[key] += day.counts[key] ?? 0;
    other.push(...day.other.map((work) => ({ ...work, date })));
  }
  return { ...period, author, counts, other };
}

async function readPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await page(from, from + 499);
    if (error) throw error;
    rows.push(...data ?? []);
    if (!data || data.length < 500) return rows;
  }
}

export async function loadActivity(userId: string, period: Period) {
  const start = `${period.start}T00:00:00+06:00`;
  const end = `${addDays(period.end, 1)}T00:00:00+06:00`;
  const [records, changes, chases] = await Promise.all([
    supabase.from('personal_activity_reports').select('kind,period_start,content').gte('period_start', period.start).lte('period_start', period.end),
    readPages((from, to) => supabase.from('change_history').select('candidate_id,new_value,created_at')
      .eq('user_id', userId).eq('action', 'field.status').in('new_value', ['active', 'inactive'])
      .gte('created_at', start).lt('created_at', end).order('id').range(from, to)),
    readPages((from, to) => supabase.from('chase_actions').select('candidate_id,created_at')
      .eq('user_id', userId).in('action', ['called', 'email_sent'])
      .gte('created_at', start).lt('created_at', end).order('id').range(from, to)),
  ]);
  if (records.error) throw records.error;
  const days: Record<string, Day> = {};
  const reports: SavedReport[] = [];
  for (const row of records.data ?? []) {
    if (row.kind === 'day') days[row.period_start] = row.content;
    else reports.push(row as SavedReport);
  }
  const events: Event[] = [
    ...changes.map((row): Event => ({ date: dhakaDate(row.created_at), metric: row.new_value === 'active' ? 'activated' : 'inactivated', candidate: row.candidate_id })),
    ...chases.map((row): Event => ({ date: dhakaDate(row.created_at), metric: 'chased', candidate: row.candidate_id })),
  ];
  return { days, reports, events };
}

export async function saveActivity(userId: string, kind: 'day' | 'week' | 'month', start: string, content: Day | Report) {
  const { error } = await supabase.from('personal_activity_reports').upsert({
    owner_id: userId, kind, period_start: start, content,
  });
  if (error) throw error;
}

export async function deleteWeeks(userId: string, starts: string[]) {
  const { error } = await supabase.from('personal_activity_reports').delete().eq('owner_id', userId).eq('kind', 'week').in('period_start', starts);
  if (error) throw error;
}
