import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/Card';
import { PageHeader, Spinner } from '@/components/ui/EmptyState';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';

const statuses = { todo: 'To do', working: 'Working', done: 'Done', cancelled: 'Cancelled' };
type QueueStatus = keyof typeof statuses;
type QueueItem = {
  id: string;
  kind: 'task' | 'note';
  title: string;
  remark: string;
  status: QueueStatus;
  closed_at: string | null;
  added_by: string | null;
  creator_id: string | null;
};
type Draft = Pick<QueueItem, 'kind' | 'title' | 'remark' | 'status'> & { id?: string };
const fields = 'id,kind,title,remark,status,closed_at,added_by,creator_id';

function creatorColors(creator: string | null) {
  if (!creator) return { stripe: '#94a3b8', background: '#f1f5f9', text: '#334155' };

  let hash = 2166136261;
  for (const character of creator.trim().normalize('NFKC').toLowerCase()) {
    hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  }
  const hue = (hash >>> 0) % 360;
  return {
    stripe: `hsl(${hue} 58% 43%)`,
    background: `hsl(${hue} 65% 93%)`,
    text: `hsl(${hue} 55% 25%)`,
  };
}

export function DailyQueuePage() {
  const { user, isAdmin } = useAuth();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<QueueItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [dialogError, setDialogError] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('daily_queue').select(fields).order('created_at', { ascending: true });
    if (error) {
      setError('Could not load the Daily Queue. Try refreshing.');
    } else {
      setItems(data);
      setError('');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    void supabase.rpc('purge_closed_daily_queue').then(({ error }) => {
      if (error) console.error('Daily Queue cleanup failed:', error);
    });
    const timer = window.setInterval(() => void load(), 60_000);
    const refresh = () => void load();
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [load]);

  const openDraft = (kind: Draft['kind'], existing?: QueueItem) => {
    setDialogError('');
    setDraft(existing ?? { kind, title: '', remark: '', status: 'todo' });
  };

  async function updateItem(id: string, changes: Partial<Draft>) {
    const { data, error } = await supabase.from('daily_queue').update(changes).eq('id', id).select(fields).single();
    if (error) throw error;
    setItems((current) => current.map((item) => item.id === id ? data : item));
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving || !draft.title.trim()) return;
    setSaving(true);
    setDialogError('');
    const changes = { kind: draft.kind, title: draft.title.trim(), remark: draft.remark.trim(), status: draft.status };
    try {
      if (draft.id) {
        await updateItem(draft.id, changes);
      } else {
        const { data, error } = await supabase.from('daily_queue').insert(changes).select(fields).single();
        if (error) throw error;
        setItems((current) => [...current, data]);
      }
      setDraft(null);
    } catch {
      setDialogError('Could not save this entry. Refresh the queue and try again.');
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(item: QueueItem, status: QueueStatus) {
    if (saving || item.status === status) return;
    setSaving(true);
    setError('');
    try {
      await updateItem(item.id, { status });
    } catch {
      setError('Could not change the task status. Refresh the queue and try again.');
    } finally {
      setSaving(false);
    }
  }

  async function removeEntry() {
    if (!deleting || saving) return;
    setSaving(true);
    setDialogError('');
    try {
      const { data, error } = await supabase.from('daily_queue').delete().eq('id', deleting.id).select('id').maybeSingle();
      if (error || !data) throw error ?? new Error('This entry is unavailable.');
      setItems((current) => current.filter((item) => item.id !== deleting.id));
      setDeleting(null);
    } catch {
      setDialogError(`Could not delete this ${deleting.kind}. Refresh the queue and try again.`);
    } finally {
      setSaving(false);
    }
  }

  const tasks = items.filter(({ kind }) => kind === 'task');
  const notes = items.filter(({ kind }) => kind === 'note');
  const open = tasks.filter(({ status }) => status === 'working' || status === 'todo')
    .sort((a, b) => Number(b.status === 'working') - Number(a.status === 'working'));

  const renderItem = (item: QueueItem) => {
    const colors = creatorColors(item.added_by);
    return (
      <li key={item.id} className="space-y-2 rounded-xl border border-pink-100 border-l-4 p-3"
        style={{ borderLeftColor: colors.stripe }}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 break-words font-semibold text-pink-900">{item.title}</h3>
          <span className="min-w-0 max-w-full break-words rounded-full px-2 py-1 text-xs font-medium"
            style={{ backgroundColor: colors.background, color: colors.text }}>
            {item.added_by ? `Added by ${item.added_by}` : 'Creator not recorded'}
          </span>
        </div>
        {item.remark && <p className="whitespace-pre-wrap break-words text-sm text-pink-800">{item.remark}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {item.kind === 'task' && <Select aria-label={`Status for ${item.title}`} value={item.status} disabled={saving}
            onChange={(event) => void changeStatus(item, event.target.value as QueueStatus)}>
            {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>}
          <Button size="sm" variant="outline" disabled={saving} onClick={() => openDraft(item.kind, item)}>Edit</Button>
          {item.kind === 'note' &&
            <Button size="sm" variant="outline" disabled={saving} onClick={() => {
              setDialogError('');
              setDraft({ kind: 'task', title: item.title, remark: item.remark, status: 'todo' });
            }}>Copy to queue</Button>}
          {(item.kind === 'note' || isAdmin || (user && item.creator_id === user.id)) &&
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => {
              setDialogError('');
              setDeleting(item);
            }}>Delete {item.kind}</Button>}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Daily Queue" subtitle="Shared with portal staff. Done and cancelled tasks clear 24 hours after closing." />
      {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger-600">
        {error}<Button variant="outline" size="sm" onClick={() => void load()}>Refresh queue</Button>
      </div>}
      {loading ? <Spinner /> : <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Tasks</CardTitle></CardHeader>
          <CardBody className="space-y-4">
            <Button onClick={() => openDraft('task')}>Add task</Button>
            {open.length ? <ul className="space-y-2">{open.map(renderItem)}</ul>
              : <p className="text-sm text-pink-700">No open tasks.</p>}
            {(['done', 'cancelled'] as const).map((status) => {
              const completed = tasks.filter((item) => item.status === status);
              return <details key={status} className="rounded-xl border border-pink-100 bg-pink-50/50 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-pink-800">{statuses[status]} ({completed.length})</summary>
                {completed.length > 0 && <ul className="mt-2 space-y-2">{completed.map(renderItem)}</ul>}
              </details>;
            })}
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>Notes for Tomorrow</CardTitle></CardHeader>
          <CardBody className="space-y-4">
            <p className="text-sm text-pink-700">Notes stay here until someone deletes them.</p>
            <Button onClick={() => openDraft('note')}>Add note</Button>
            {notes.length ? <ul className="space-y-2">{notes.map(renderItem)}</ul>
              : <p className="text-sm text-pink-700">No notes yet.</p>}
          </CardBody>
        </Card>
      </div>}
      <Modal open={!!draft} onClose={() => setDraft(null)} dismissible={!saving}
        title={`${draft?.id ? 'Edit' : 'Add'} ${draft?.kind ?? 'task'}`}>
        {draft && <form className="space-y-4" onSubmit={saveDraft}>
          <Input label={draft.kind === 'task' ? 'Task' : 'Note'} required value={draft.title} maxLength={200}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
          <Textarea label="Remark" value={draft.remark} maxLength={4000} rows={4}
            onChange={(event) => setDraft({ ...draft, remark: event.target.value })} />
          {dialogError && <p role="alert" className="text-sm text-danger-600">{dialogError}</p>}
          <Button type="submit" loading={saving}>Save {draft.kind}</Button>
        </form>}
      </Modal>
      <Modal open={!!deleting} title={`Delete ${deleting?.kind ?? 'entry'}?`} dismissible={!saving} onClose={() => setDeleting(null)}>
        <p className="mb-4 break-words text-pink-800">{deleting?.title}</p>
        {dialogError && <p role="alert" className="mb-4 text-sm text-danger-600">{dialogError}</p>}
        <div className="flex gap-2">
          <Button variant="outline" disabled={saving} onClick={() => setDeleting(null)}>Cancel</Button>
          <Button variant="danger" loading={saving} onClick={() => void removeEntry()}>Delete {deleting?.kind}</Button>
        </div>
      </Modal>
    </div>
  );
}
