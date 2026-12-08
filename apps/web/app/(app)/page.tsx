'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, expiryLabel, inr, qty, Unit } from '@/lib/api';
import { Empty, Stat, Toast } from '@/components/ui';
import { useSession } from '@/components/Session';

interface Suggestion { key: string; itemId: string; name: string; reason: 'lowstock' | 'predicted' | 'expiry' | 'expired'; message: string; qty?: number; unit?: Unit }
interface Dash {
  items: number; inStock: number; expiring: number; expired: number; low: number; listOpen: number; listEstimate: number;
  spendThisMonth: number; wasteThisMonth: number; wasteEvents: number; suggestions: Suggestion[];
  expiringSoon: { itemId: string; name: string; id: string; remaining: number; unit: Unit; daysLeft: number }[];
}

const REASON: Record<Suggestion['reason'], { icon: string; cls: string }> = {
  lowstock: { icon: '📉', cls: 'bg-amber-50 text-amber-800' },
  predicted: { icon: '🔮', cls: 'bg-violet-50 text-violet-800' },
  expiry: { icon: '⏰', cls: 'bg-orange-50 text-orange-800' },
  expired: { icon: '🗑️', cls: 'bg-rose-50 text-rose-800' },
};

export default function Home() {
  const { me } = useSession();
  const [d, setD] = useState<Dash | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState('');

  const load = useCallback(() => api<Dash>('/dashboard').then((x) => {
    setD(x);
    setPick(new Set(x.suggestions.filter((s) => s.qty).map((s) => s.key)));
  }), []);
  useEffect(() => { load(); }, [load]);

  async function apply() {
    const r = await api('/suggestions/apply', { body: { keys: [...pick] } });
    setToast(`Added ${r.added} item${r.added === 1 ? '' : 's'} to the list`);
    load();
  }

  async function useNow(lotId: string, remaining: number, name: string) {
    await api('/inventory/consume', { body: { lotId, qty: remaining } });
    setToast(`Marked ${name} as used`);
    load();
  }

  if (!d) return <p className="text-sm text-slate-500">Loading…</p>;
  const restockable = d.suggestions.filter((s) => s.qty);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Namaste, {me?.name?.split(' ')[0] ?? 'there'} 👋</h1>
        <p className="text-sm text-slate-500">Here's your kitchen at a glance.</p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Stat label="In stock" value={`${d.inStock}/${d.items}`} sub="items" />
        <Stat label="Expiring soon" value={d.expiring} tone={d.expiring ? 'warn' : undefined} sub={d.expired ? `${d.expired} already expired` : 'within your window'} />
        <Stat label="Low / out" value={d.low} tone={d.low ? 'bad' : 'good'} />
        <Stat label="On the list" value={d.listOpen} sub={d.listEstimate ? `≈ ${inr(d.listEstimate)}` : undefined} />
        <Stat label="Spent this month" value={inr(d.spendThisMonth)} />
        <Stat label="Wasted this month" value={inr(d.wasteThisMonth)} tone={d.wasteThisMonth ? 'bad' : 'good'} sub={`${d.wasteEvents} item${d.wasteEvents === 1 ? '' : 's'} thrown away`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <section className="card p-4 lg:col-span-3">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">✨ Smart suggestions</h2>
            {restockable.length > 0 && <button className="btn-primary" disabled={!pick.size} onClick={apply}>Add {pick.size} to list</button>}
          </div>
          <ul className="space-y-2">
            {d.suggestions.map((s) => (
              <li key={s.key} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${REASON[s.reason].cls}`}>
                {s.qty ? (
                  <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={pick.has(s.key)}
                    onChange={() => setPick((p) => { const n = new Set(p); n.has(s.key) ? n.delete(s.key) : n.add(s.key); return n; })} />
                ) : <span className="w-4 text-center">{REASON[s.reason].icon}</span>}
                <div className="flex-1">
                  <div className="text-sm font-semibold">{s.name}</div>
                  <div className="text-xs opacity-80">{s.message}</div>
                </div>
                {s.qty && <span className="text-xs font-medium">+{qty(s.qty, s.unit)}</span>}
              </li>
            ))}
            {!d.suggestions.length && <Empty>Everything is stocked and fresh. Nice! 🎉</Empty>}
          </ul>
        </section>

        <section className="card p-4 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">⏰ Use these first</h2><Link href="/pantry" className="text-xs text-brand-600 hover:underline">Pantry</Link></div>
          <ul className="divide-y divide-slate-100">
            {d.expiringSoon.map((l) => {
              const e = expiryLabel(l.daysLeft);
              return (
                <li key={l.id} className="flex items-center gap-3 py-2.5">
                  <div className="flex-1">
                    <div className="text-sm font-medium">{l.name}</div>
                    <div className="text-xs text-slate-500">{qty(l.remaining, l.unit)}</div>
                  </div>
                  <span className={`chip ${e.cls}`}>{e.text}</span>
                  <button className="btn-ghost px-2 text-xs" onClick={() => useNow(l.id, l.remaining, l.name)} title="Mark as used up">✓ Used</button>
                </li>
              );
            })}
            {!d.expiringSoon.length && <Empty>Nothing expires this week.</Empty>}
          </ul>
        </section>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[['/scan', '📷', 'Scan a barcode or receipt'], ['/recipes', '🍲', 'What can I cook?'], ['/prices', '🏷️', 'Price tracker'], ['/household', '👨‍👩‍👧', 'Invite family']].map(([href, icon, label]) => (
          <Link key={href} href={href} className="card flex items-center gap-3 p-4 text-sm font-medium hover:shadow-md"><span className="text-2xl">{icon}</span>{label}</Link>
        ))}
      </div>
      {toast && <Toast msg={toast} onDone={() => setToast('')} />}
    </div>
  );
}
