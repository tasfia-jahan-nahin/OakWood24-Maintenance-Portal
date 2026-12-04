import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/Card';
import { PageHeader, Spinner } from '@/components/ui/EmptyState';
import { Input, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import {
  addDays, deleteWeeks, loadActivity, metricKeys, metrics, monthOf, saveActivity, summarize, weekOf,
  type Day, type Metric, type OtherWork, type Period, type Report,
} from '@/lib/activityReports';
import { portalToday } from '@/lib/monthlyExpirations';

const automatic = new Set<Metric>(['activated', 'inactivated', 'chased']);
const blankWork: OtherWork = { title: '', quantity: '', description: '' };
const blankDay: Day = { counts: {}, other: [] };
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const formatDate = (value: string) => dateFormat.format(new Date(value));
const periodLabel = ({ start, end }: Period) => `${formatDate(start)} – ${formatDate(end)}`;

function ReportContent({ report, title }: { report: Report; title: string }) {
  return <>
    <h1 className="text-2xl font-bold">{title}</h1>
    <p>Oakwood24 Maintenance Portal</p>
    <p>Prepared by {report.author} · {periodLabel(report)}</p>
    <p className="my-4">During this period, I completed {report.counts.proformas} proformas,
      resolved {report.counts.queries} queries, gave {report.counts.approvals} approvals, made {report.counts.calls} calls,
      and sent {report.counts.emails ?? 0} emails.
      {' '}I activated {report.counts.activated} candidates, inactivated {report.counts.inactivated},
      and chased {report.counts.chased}.</p>
    <table className="w-full border-collapse text-sm">
      <thead><tr className="border-b"><th className="p-2 text-left">Activity</th><th className="p-2 text-right">Total</th></tr></thead>
      <tbody>{metricKeys.map((key) => <tr key={key} className="border-b">
        <td className="p-2">{metrics[key]}</td><td className="p-2 text-right">{report.counts[key] ?? 0}</td>
      </tr>)}</tbody>
    </table>
    {!!report.weeks?.length && <>
      <h2 className="mt-5 text-lg font-semibold">Weekly breakdown</h2>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead><tr className="border-b"><th className="p-1 text-left">Week</th>
            {metricKeys.map((key) => <th key={key} className="p-1 text-right">{metrics[key]}</th>)}</tr></thead>
          <tbody>{report.weeks.map((week) => <tr key={week.start} className="border-b">
            <td className="p-1">{periodLabel(week)}</td>
            {metricKeys.map((key) => <td key={key} className="p-1 text-right">{week.counts[key] ?? 0}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </>}
    {!!report.other.length && <>
      <h2 className="mt-5 text-lg font-semibold">Other work completed</h2>
      <ul className="mt-2 space-y-2">{report.other.map((work, index) => <li key={index}>
        <strong>{formatDate(work.date)} · {work.title}{work.quantity && ` (${work.quantity})`}</strong>
        {work.description && <p className="whitespace-pre-wrap">{work.description}</p>}
      </li>)}</ul>
    </>}
  </>;
}

export function ReportsPage() {
  const { user, profile } = useAuth();
  const today = portalToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [date, setDate] = useState(today);
  const [data, setData] = useState<Awaited<ReturnType<typeof loadActivity>> | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Day | null>(null);
  const [preview, setPreview] = useState<{ report: Report; title: string } | null>(null);
  const [deleting, setDeleting] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const period = monthOf(month);
  const week = weekOf(date);
  const author = profile?.display_name || user?.user_metadata?.display_name || user?.email || 'Staff member';
  const userId = user?.id;
  const rangeStart = weekOf(period.start).start;
  const rangeEnd = weekOf(period.end).end;

  useEffect(() => {
    if (!userId) return;
    let active = true;
    setData(null);
    setError('');
    loadActivity(userId, { start: rangeStart, end: rangeEnd }).then((loaded) => {
      if (active) setData(loaded);
    }).catch((err) => {
      console.error(err);
      if (active) setError('Could not load activity reports. Try reloading.');
    });
    return () => { active = false; };
  }, [userId, rangeStart, rangeEnd, reload]);

  async function run(action: () => Promise<void>, success: string) {
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try { await action(); setNotice(success); }
    catch (err) { console.error(err); setError('Could not save this change. Please try again.'); }
    finally { setSaving(false); }
  }

  const savedWeeks = data?.reports.filter((row) => row.kind === 'week' && row.content.end >= period.start && row.period_start <= period.end)
    .sort((a, b) => a.period_start.localeCompare(b.period_start)) ?? [];
  const savedMonth = data?.reports.find((row) => row.kind === 'month' && row.period_start === period.start)?.content;
  const autoToday = summarize({ start: date, end: date }, {}, data?.events ?? [], author).counts;

  function saveDaily(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || !userId || !data) return;
    const payload = { ...editing, other: editing.other.filter((work) => work.title.trim()).map((work) => ({
      title: work.title.trim(), quantity: work.quantity, description: work.description.trim(),
    })) };
    void run(async () => {
      await saveActivity(userId, 'day', date, payload);
      setData({ ...data, days: { ...data.days, [date]: payload } });
      setEditing(null);
    }, 'Daily activity saved.');
  }

  function saveReport(kind: 'week' | 'month') {
    if (!userId || !data) return;
    const scope = kind === 'week' ? week : period;
    const report = summarize(scope, data.days, data.events, author);
    if (kind === 'month') {
      report.weeks = [];
      for (let start = period.start; start <= period.end;) {
        const end = weekOf(start).end < period.end ? weekOf(start).end : period.end;
        const slice = summarize({ start, end }, data.days, data.events, author);
        report.weeks.push({ start, end, counts: slice.counts });
        start = addDays(end, 1);
      }
    }
    void run(async () => {
      await saveActivity(userId, kind, scope.start, report);
      setData({ ...data, reports: [...data.reports.filter((row) => row.kind !== kind || row.period_start !== scope.start),
        { kind, period_start: scope.start, content: report }] });
      setPreview({ report, title: kind === 'week' ? 'Weekly Activity Report' : 'Monthly Activity Report' });
    }, kind === 'week' ? 'Weekly report saved.' : 'Monthly report generated and saved.');
  }

  return <div className="space-y-5">
    <PageHeader title="Activity Reports" subtitle="Log your work and prepare weekly and monthly reports."
      action={<Button disabled={!data || saving} onClick={() => { setError(''); setEditing(data?.days[date] ?? blankDay); }}>Log daily activity</Button>} />
    {error && <div role="alert" className="text-sm text-danger-600">{error}{!data &&
      <Button variant="outline" onClick={() => setReload((value) => value + 1)}>Reload reports</Button>}</div>}
    {notice && <p role="status" className="text-sm text-pink-800">{notice}</p>}
    <Card><CardBody className="flex flex-wrap items-end gap-3">
      <Input label="Reporting month" type="month" value={month} max={today.slice(0, 7)} disabled={saving}
        onChange={(event) => {
          const value = event.target.value;
          if (!/^\d{4}-\d{2}$/.test(value)) return;
          setMonth(value); setDate(value === today.slice(0, 7) ? today : `${value}-01`); setPreview(null);
        }} />
      <Input label="Activity date" type="date" value={date} min={period.start} max={period.end < today ? period.end : today}
        disabled={saving} onChange={(event) => {
          const value = event.target.value;
          if (value >= period.start && value <= period.end && value <= today) setDate(value);
        }} />
      <Button variant="outline" disabled={!data || saving} onClick={() => saveReport('week')}>Save week</Button>
      <Button disabled={!data || saving} onClick={() => saveReport('month')}>Generate monthly report</Button>
      <p className="basis-full text-sm text-pink-700">Selected week {periodLabel(week)} · Dhaka time</p>
    </CardBody></Card>
    {!data && !error && <Spinner />}
    {data && <>
      <Card>
        <CardHeader><CardTitle>Daily activity for {formatDate(date)}</CardTitle></CardHeader>
        <CardBody className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {metricKeys.map((key) => <div key={key} className="rounded-xl bg-pink-50 p-3">
            <p className="text-sm text-pink-800">{metrics[key]}</p>
            <p className="text-xl font-semibold text-pink-900">{data.days[date]?.counts[key] ?? autoToday[key]}</p>
          </div>)}
          <p className="col-span-full text-sm text-pink-700">{data.days[date]?.other.length ?? 0} other work entries</p>
        </CardBody>
      </Card>
      <Card>
        <CardHeader><CardTitle>Saved weekly reports · {monthFormat.format(new Date(period.start))}</CardTitle></CardHeader>
        <CardBody className="space-y-3">
          {savedWeeks.length ? <div className="overflow-x-auto"><table className="w-full text-sm text-pink-900">
            <thead><tr className="border-b border-pink-100"><th className="p-2 text-left">Week</th>
              {metricKeys.map((key) => <th className="p-2 text-right" key={key}>{metrics[key]}</th>)}
              <th className="p-2 text-right">Options</th></tr></thead>
            <tbody>{savedWeeks.map((row) => <tr className="border-b border-pink-100" key={row.period_start}>
              <td className="p-2">{periodLabel(row.content)}</td>
              {metricKeys.map((key) => <td className="p-2 text-right" key={key}>{row.content.counts[key] ?? 0}</td>)}
              <td className="whitespace-nowrap p-2 text-right">
                <Button size="sm" variant="outline" onClick={() => setPreview({ report: row.content, title: 'Weekly Activity Report' })}>View</Button>
                <Button size="sm" variant="ghost" onClick={() => { setError(''); setDeleting([row.period_start]); }}>Delete</Button>
              </td>
            </tr>)}</tbody>
          </table></div> : <p className="text-sm text-pink-700">No saved weekly reports for this month.</p>}
          {!!savedWeeks.length && <Button variant="outline" onClick={() => { setError(''); setDeleting(savedWeeks.map((row) => row.period_start)); }}>Delete all saved weeks</Button>}
        </CardBody>
      </Card>
      {savedMonth && <Card><CardHeader><CardTitle>Saved monthly report</CardTitle></CardHeader>
        <CardBody><Button variant="outline" onClick={() => setPreview({ report: savedMonth, title: 'Monthly Activity Report' })}>View monthly report</Button></CardBody>
      </Card>}
    </>}
    {preview && <Card>
      <CardHeader><Button variant="outline" onClick={() => window.print()}>Print / Save PDF</Button></CardHeader>
      <CardBody><ReportContent {...preview} /></CardBody>
    </Card>}
    {preview && createPortal(<div id="report-paper" className="hidden">
      <style>{'@media print { body > :not(#report-paper) { display: none !important; } #report-paper { display: block !important; color: black; font-size: 11pt; } @page { margin: 15mm; } tr { break-inside: avoid; } }'}</style>
      <ReportContent {...preview} />
    </div>, document.body)}
    <Modal open={!!editing} onClose={() => setEditing(null)} dismissible={!saving} title={`Log activity · ${formatDate(date)}`} size="lg">
      {editing && <form className="space-y-4" onSubmit={saveDaily}>
        <div className="grid grid-cols-2 gap-3">
          {metricKeys.map((key) => <Input key={key} label={metrics[key]} type="number" min={0} max={99999}
            placeholder={String(autoToday[key])} value={editing.counts[key] ?? ''} onChange={(event) => {
              const counts = { ...editing.counts };
              if (event.target.value === '') delete counts[key]; else counts[key] = event.target.valueAsNumber;
              setEditing({ ...editing, counts });
            }} />)}
        </div>
        <p className="text-sm text-pink-700">Leave {metricKeys.filter((key) => automatic.has(key)).map((key) => metrics[key].toLowerCase()).join(', ')} blank to use portal counts. Enter your calls and emails manually.</p>
        <p className="text-sm text-pink-700">Automatic chased totals count each candidate once per period. A corrected day contributes the number you enter instead of that day’s portal records.</p>
        {editing.other.map((work, index) => <div key={index} className="space-y-2 rounded-xl border border-pink-100 p-3">
          <Input label="Other work" required maxLength={160} value={work.title}
            onChange={(event) => setEditing({ ...editing, other: editing.other.map((item, i) => i === index ? { ...item, title: event.target.value } : item) })} />
          <Input label="Quantity (optional)" type="number" min={0} max={99999} value={work.quantity}
            onChange={(event) => setEditing({ ...editing, other: editing.other.map((item, i) => i === index ? { ...item, quantity: event.target.value } : item) })} />
          <Textarea label="Description (optional)" maxLength={600} rows={2} value={work.description}
            onChange={(event) => setEditing({ ...editing, other: editing.other.map((item, i) => i === index ? { ...item, description: event.target.value } : item) })} />
          <Button type="button" variant="ghost" onClick={() => setEditing({ ...editing, other: editing.other.filter((_, i) => i !== index) })}>Remove entry</Button>
        </div>)}
        {error && <p role="alert" className="text-sm text-danger-600">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={saving || editing.other.length >= 20} onClick={() => setEditing({ ...editing, other: [...editing.other, blankWork] })}>Add other work</Button>
          <Button type="submit" loading={saving}>Save daily activity</Button>
        </div>
      </form>}
    </Modal>
    <Modal open={!!deleting} title="Delete saved weekly reports?" onClose={() => setDeleting(null)} dismissible={!saving}>
      <p className="mb-4">Delete {deleting?.length} saved weekly report(s)? Daily activity and saved monthly reports are kept.</p>
      {error && <p role="alert" className="mb-3 text-sm text-danger-600">{error}</p>}
      <Button variant="danger" loading={saving} onClick={() => {
        if (!deleting || !userId || !data) return;
        void run(async () => {
          await deleteWeeks(userId, deleting);
          setData({ ...data, reports: data.reports.filter((row) => row.kind !== 'week' || !deleting.includes(row.period_start)) });
          setPreview(null);
          setDeleting(null);
        }, 'Saved weekly reports deleted.');
      }}>Delete saved reports</Button>
    </Modal>
  </div>;
}
