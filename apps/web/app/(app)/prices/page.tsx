'use client';
import { useEffect, useState } from 'react';
import { api, inr, Unit, UNIT_LABEL } from '@/lib/api';
import { Empty, Modal } from '@/components/ui';

interface Row {
  itemId: string; name: string; unit: Unit; category: string | null; latest: number | null; avg: number | null; direction: 'up' | 'down' | 'flat'; changePct: number;
  records: number; lastStore: string | null; lastDate: string; cheapestStore: { store: string; unitPrice: number } | null;
}
interface History { item: { name: string; unit: Unit }; rows: { id: string; price: number; qty: number; unit: Unit | null; store: string | null; recordedAt: string }[] }

const ARROW = { up: { icon: '▲', cls: 'text-rose-600' }, down: { icon: '▼', cls: 'text-leaf-600' }, flat: { icon: '●', cls: 'text-slate-400' } };

/** Tiny inline sparkline of unit prices (oldest → newest). */
function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values), w = 80, h = 24;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${max === min ? h / 2 : h - ((v - min) / (max - min)) * h}`).join(' ');
  return <svg width={w} height={h} className="overflow-visible"><polyline points={pts} fill="none" stroke="#ea580c" strokeWidth="2" strokeLinejoin="round" /></svg>;
}

export default function Prices() {
  const [rows, setRows] = useState<Row[]>([]);
  const [hist, setHist] = useState<History | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => { api<Row[]>('/prices').then(setRows); }, []);
  const shown = rows.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()));
  const per = (u: Unit) => (u === 'G' || u === 'ML' ? `/${UNIT_LABEL[u]}` : `/${UNIT_LABEL[u]}`);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1"><h1 className="text-2xl font-bold">🏷️ Price tracker</h1><p className="text-sm text-slate-500">Unit prices from your receipts and purchases; arrows compare the latest price with earlier ones.</p></div>
        <input className="input w-48" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-2.5">Item</th><th className="px-4 py-2.5">Latest</th><th className="px-4 py-2.5">Trend</th><th className="hidden px-4 py-2.5 md:table-cell">Avg before</th><th className="hidden px-4 py-2.5 md:table-cell">Cheapest at</th><th className="hidden px-4 py-2.5 lg:table-cell">Last bought</th></tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.itemId} className="cursor-pointer border-t border-slate-100 hover:bg-orange-50/50" onClick={() => api<History>(`/prices/item/${r.itemId}/history`).then(setHist)}>
                <td className="px-4 py-2.5 font-medium">{r.name}<div className="text-xs font-normal text-slate-400">{r.records} price{r.records === 1 ? '' : 's'}</div></td>
                <td className="px-4 py-2.5 tabular-nums">{inr(r.latest)}<span className="text-xs text-slate-400">{per(r.unit)}</span></td>
                <td className={`px-4 py-2.5 ${ARROW[r.direction].cls}`}>{ARROW[r.direction].icon} {r.direction === 'flat' ? 'steady' : `${Math.abs(r.changePct)}%`}</td>
                <td className="hidden px-4 py-2.5 tabular-nums text-slate-500 md:table-cell">{inr(r.avg)}</td>
                <td className="hidden px-4 py-2.5 md:table-cell">{r.cheapestStore ? <>{r.cheapestStore.store} <span className="text-xs text-slate-400">{inr(r.cheapestStore.unitPrice)}{per(r.unit)}</span></> : '—'}</td>
                <td className="hidden px-4 py-2.5 text-slate-500 lg:table-cell">{r.lastStore ?? '—'} · {new Date(r.lastDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <div className="p-6"><Empty>No prices yet. Scan a receipt or add a price when you tick off the list.</Empty></div>}
      </div>

      {hist && (
        <Modal title={`${hist.item.name}: last ${hist.rows.length} prices`} onClose={() => setHist(null)}>
          <div className="mb-3 flex justify-center"><Spark values={[...hist.rows].reverse().map((p) => p.price / (p.qty || 1))} /></div>
          <ul className="divide-y divide-slate-100 text-sm">
            {hist.rows.map((p) => (
              <li key={p.id} className="flex justify-between py-2">
                <span>{new Date(p.recordedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · {p.store ?? '—'}</span>
                <span className="tabular-nums">{inr(p.price)} <span className="text-xs text-slate-400">for {p.qty} {p.unit ? UNIT_LABEL[p.unit] : ''}</span></span>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  );
}
