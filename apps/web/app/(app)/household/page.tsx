'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/components/Session';
import { Toast } from '@/components/ui';

interface H {
  id: string; name: string; inviteCode: string; expiryDays: number; myRole: 'OWNER' | 'MEMBER';
  members: { id: string; role: 'OWNER' | 'MEMBER'; joinedAt: string; user: { id: string; name: string | null; email: string } }[];
}

export default function Household() {
  const { me, refresh, switchHousehold } = useSession();
  const [h, setH] = useState<H | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newName, setNewName] = useState('');
  const [toast, setToast] = useState('');

  const load = useCallback(() => api<H>('/households/current').then(setH), []);
  useEffect(() => { load(); }, [load]);

  if (!h) return <p className="text-sm text-slate-500">Loading…</p>;
  const owner = h.myRole === 'OWNER';

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    const r = await api('/households/current/invite', { body: { email } });
    setToast(r.message);
    setEmail('');
    load();
  }

  async function join(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ id: string; name: string }>('/households/join', { body: { code } });
      await refresh();
      switchHousehold(r.id);
      location.href = '/';
    } catch (err) { setToast((err as Error).message); }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-bold">👨‍👩‍👧 {h.name}</h1>

      <section className="card p-5">
        <h2 className="mb-3 font-semibold">Members</h2>
        <ul className="divide-y divide-slate-100">
          {h.members.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700">{(m.user.name ?? m.user.email)[0].toUpperCase()}</span>
              <div className="flex-1"><div className="font-medium">{m.user.name ?? m.user.email}{m.user.id === me?.id && ' (you)'}</div><div className="text-xs text-slate-500">{m.user.email}</div></div>
              <span className="chip bg-slate-100 text-slate-600">{m.role.toLowerCase()}</span>
              {(owner || m.user.id === me?.id) && m.role !== 'OWNER' && (
                <button className="text-xs text-slate-400 hover:text-rose-600" onClick={() => confirm(m.user.id === me?.id ? 'Leave this household?' : `Remove ${m.user.name ?? m.user.email}?`) && api(`/households/current/members/${m.user.id}`, { method: 'DELETE' }).then(() => { if (m.user.id === me?.id) location.href = '/'; else load(); })}>
                  {m.user.id === me?.id ? 'Leave' : 'Remove'}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Invite family</h2>
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-brand-50 p-4">
          <div className="flex-1">
            <div className="text-xs uppercase tracking-wide text-slate-500">Invite code</div>
            <div className="font-mono text-2xl font-bold tracking-widest text-brand-700">{h.inviteCode}</div>
            <div className="text-xs text-slate-500">They enter it when creating an account, or under “Join another household”.</div>
          </div>
          <button className="btn-outline" onClick={() => { navigator.clipboard?.writeText(h.inviteCode); setToast('Code copied'); }}>Copy</button>
          {owner && <button className="btn-ghost text-xs" onClick={() => api('/households/current/code', { method: 'POST' }).then(load)}>New code</button>}
        </div>
        <form onSubmit={invite} className="flex gap-2">
          <input className="input" type="email" required placeholder="family@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn-primary">Add member</button>
        </form>
        <p className="text-xs text-slate-500">If they already have a PantryPal account they're added right away; otherwise share the code.</p>
      </section>

      {owner && (
        <section className="card space-y-3 p-5">
          <h2 className="font-semibold">Settings</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label">Household name</label><input className="input" defaultValue={h.name} onBlur={(e) => e.target.value !== h.name && api('/households/current', { method: 'PATCH', body: { name: e.target.value } }).then(() => { refresh(); load(); })} /></div>
            <div>
              <label className="label">Warn me about expiry</label>
              <select className="input" value={h.expiryDays} onChange={(e) => api('/households/current', { method: 'PATCH', body: { expiryDays: Number(e.target.value) } }).then(load)}>
                {[1, 2, 3, 5, 7].map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''} before</option>)}
              </select>
            </div>
          </div>
          <button className="btn-outline" onClick={() => api('/jobs/digest', { method: 'POST' }).then((r) => setToast(`Digest run: ${r.created} new notification${r.created === 1 ? '' : 's'}`))}>Run today’s digest now</button>
        </section>
      )}

      <section className="card grid gap-4 p-5 sm:grid-cols-2">
        <form onSubmit={join} className="space-y-2">
          <h2 className="font-semibold">Join another household</h2>
          <div className="flex gap-2"><input className="input uppercase" placeholder="Invite code" required value={code} onChange={(e) => setCode(e.target.value)} /><button className="btn-outline">Join</button></div>
        </form>
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); api<{ id: string }>('/households', { body: { name: newName } }).then(async (r) => { await refresh(); switchHousehold(r.id); location.href = '/'; }); }}>
          <h2 className="font-semibold">Start a new household</h2>
          <div className="flex gap-2"><input className="input" placeholder="e.g. Hostel Room 214" required value={newName} onChange={(e) => setNewName(e.target.value)} /><button className="btn-outline">Create</button></div>
        </form>
      </section>
      {me && me.households.length > 1 && <p className="text-center text-xs text-slate-500">Switch households from the menu at the top.</p>}
      {toast && <Toast msg={toast} onDone={() => setToast('')} />}
    </div>
  );
}
