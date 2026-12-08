'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, CATEGORY_ICON, expiryLabel, qty, Unit } from '@/lib/api';
import { Empty, ItemPicker, Modal, Toast, UnitSelect } from '@/components/ui';

interface Lot { id: string; remaining: number; unit: Unit; expiryAt: string | null; boughtAt: string; daysLeft: number | null }
interface Row {
  id: string; name: string; category: string | null; aisle: string | null; barcode: string | null; unit: Unit; minQty: number; stock: number;
  dailyUse: number; daysOfStock: number | null; daysLeft: number | null; onList: boolean; status: 'ok' | 'low' | 'out' | 'expiring' | 'expired'; lots: Lot[];
}

const STATUS: Record<Row['status'], { label: string; cls: string }> = {
  ok: { label: 'OK', cls: 'bg-leaf-50 text-leaf-700' },
  low: { label: 'Low', cls: 'bg-amber-100 text-amber-800' },
  out: { label: 'Out', cls: 'bg-slate-200 text-slate-700' },
  expiring: { label: 'Expiring', cls: 'bg-orange-100 text-orange-800' },
  expired: { label: 'Expired', cls: 'bg-rose-100 text-rose-700' },
};
const TABS = ['all', 'expiring', 'expired', 'low', 'out'] as const;

export default function Pantry() {
  const [rows, setRows] = useState<Row[]>([]);
  const [tab, setTab] = useState<(typeof TABS)[number]>('all');
  const [q, setQ] = useState('');
  const [toast, setToast] = useState('');
  const [use, setUse] = useState<{ row: Row; qty: string; unit: Unit } | null>(null);
  const [add, setAdd] = useState<{ itemId?: string; name: string; qty: string; unit: Unit; expiryDays: string; price: string } | null>(null);
  const [edit, setEdit] = useState<Row | null>(null);
  const [cats, setCats] = useState<string[]>([]);

  const load = useCallback(() => api<Row[]>('/inventory/overview').then(setRows), []);
  useEffect(() => { load(); api('/inventory/categories').then(setCats); }, [load]);

  const shown = rows.filter((r) => (tab === 'all' ? r.stock > 0 || r.status !== 'out' : r.status === tab) && r.name.toLowerCase().includes(q.toLowerCase()));
  const groups = shown.reduce((m, r) => m.set(r.category ?? 'Other', [...(m.get(r.category ?? 'Other') ?? []), r]), new Map<string, Row[]>());

  async function doUse() {
    if (!use) return;
    const r = await api('/inventory/consume', { body: { itemId: use.row.id, qty: Number(use.qty), unit: use.unit } });
    setToast(r.shortfall > 0 ? `Used what was left (${qty(r.consumed, use.unit)} short)` : `Used ${qty(Number(use.qty), use.unit)} of ${use.row.name}`);
    setUse(null);
    load();
  }

  async function doAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!add) return;
    await api('/inventory/lots', { body: { itemId: add.itemId, name: add.itemId ? undefined : add.name, qty: Number(add.qty), unit: add.unit, expiryDays: add.expiryDays ? Number(add.expiryDays) : undefined, price: add.price ? Number(add.price) : undefined } });
    setToast(`Added ${add.name} to the pantry`);
    setAdd(null);
    load();
  }

  async function saveItem(e: React.FormEvent) {
    e.preventDefault();
    if (!edit) return;
    await api(`/inventory/items/${edit.id}`, { method: 'PATCH', body: { minQty: Number(edit.minQty), category: edit.category, preferredAisle: edit.category, defaultUnit: edit.unit, barcode: edit.barcode || undefined } });
    setEdit(null);
    load();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="flex-1 text-2xl font-bold">🥫 Pantry</h1>
        <input className="input w-48" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn-primary" onClick={() => setAdd({ name: '', qty: '1', unit: 'PIECE', expiryDays: '', price: '' })}>+ Add stock</button>
      </div>

      <div className="flex gap-1 overflow-x-auto text-sm">
        {TABS.map((t) => {
          const n = t === 'all' ? rows.filter((r) => r.stock > 0).length : rows.filter((r) => r.status === t).length;
          return (
            <button key={t} onClick={() => setTab(t)} className={`whitespace-nowrap rounded-full px-3 py-1.5 capitalize ${tab === t ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>
              {t} <span className="opacity-70">{n}</span>
            </button>
          );
        })}
      </div>

      {[...groups.entries()].map(([cat, items]) => (
        <section key={cat}>
          <h2 className="mb-2 text-sm font-semibold text-slate-600">{CATEGORY_ICON[cat] ?? '📦'} {cat}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((r) => (
              <div key={r.id} className="card flex flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <button className="text-left font-semibold hover:text-brand-700" onClick={() => setEdit(r)} title="Edit item">{r.name}</button>
                    <div className="text-sm text-slate-600">{qty(r.stock, r.unit)} {r.minQty > 0 && <span className="text-xs text-slate-400">(min {qty(r.minQty, r.unit)})</span>}</div>
                  </div>
                  <span className={`chip ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                </div>
                {r.daysOfStock !== null && <div className="mt-1 text-xs text-violet-700">🔮 ~{r.daysOfStock} days left at {qty(r.dailyUse, r.unit)}/day</div>}
                <ul className="mt-2 flex flex-wrap gap-1">
                  {r.lots.map((l) => {
                    const e = expiryLabel(l.daysLeft);
                    return (
                      <li key={l.id} className={`chip ${e.cls}`} title={`Bought ${new Date(l.boughtAt).toLocaleDateString('en-IN')}`}>
                        {qty(l.remaining, l.unit)} · {e.text}
                        <button className="ml-0.5 opacity-60 hover:opacity-100" title="Throw away (counts as waste)"
                          onClick={() => confirm(`Throw away ${qty(l.remaining, l.unit)} of ${r.name}? This counts as waste.`) && api('/inventory/discard', { body: { lotId: l.id } }).then(() => { setToast('Logged as waste'); load(); })}>🗑</button>
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-auto flex gap-1 pt-3">
                  <button className="btn-outline flex-1 py-1.5 text-xs" disabled={!r.stock} onClick={() => setUse({ row: r, qty: r.unit === 'G' || r.unit === 'ML' ? '100' : '1', unit: r.unit })}>− Use</button>
                  <button className="btn-outline flex-1 py-1.5 text-xs" onClick={() => setAdd({ itemId: r.id, name: r.name, qty: '1', unit: r.unit, expiryDays: '', price: '' })}>+ Stock</button>
                  <button className="btn-outline flex-1 py-1.5 text-xs" disabled={r.onList} onClick={() => api('/list/current/entries', { body: { itemId: r.id, source: 'manual' } }).then(() => { setToast(`${r.name} added to the list`); load(); })}>{r.onList ? '✓ Listed' : '🛒 List'}</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
      {!shown.length && <Empty>{tab === 'all' ? 'Your pantry is empty. Add stock, scan a receipt or tick items off your list.' : `Nothing ${tab} right now. 👍`}</Empty>}

      {use && (
        <Modal title={`Use ${use.row.name}`} onClose={() => setUse(null)}>
          <p className="mb-3 text-sm text-slate-600">Taken from the lot that expires first. You have {qty(use.row.stock, use.row.unit)}.</p>
          <div className="flex gap-2">
            <input className="input" type="number" min="0" step="any" value={use.qty} onChange={(e) => setUse({ ...use, qty: e.target.value })} autoFocus />
            <UnitSelect value={use.unit} onChange={(u) => setUse({ ...use, unit: u })} />
            <button className="btn-primary" onClick={doUse}>Use</button>
          </div>
        </Modal>
      )}

      {add && (
        <Modal title={add.itemId ? `Add ${add.name}` : 'Add to pantry'} onClose={() => setAdd(null)}>
          <form onSubmit={doAdd} className="space-y-3">
            {!add.itemId && <ItemPicker value={add.name} autoFocus onText={(t) => setAdd({ ...add, name: t })} onPick={(i) => setAdd({ ...add, itemId: i.id, name: i.name, unit: i.defaultUnit })} placeholder="Item name" />}
            <div className="flex gap-2">
              <input className="input" type="number" min="0" step="any" required placeholder="Qty" value={add.qty} onChange={(e) => setAdd({ ...add, qty: e.target.value })} />
              <UnitSelect value={add.unit} onChange={(u) => setAdd({ ...add, unit: u })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="label">Expires in (days)</label><input className="input" type="number" min="0" placeholder="e.g. 5" value={add.expiryDays} onChange={(e) => setAdd({ ...add, expiryDays: e.target.value })} /></div>
              <div><label className="label">Price paid ₹</label><input className="input" type="number" min="0" step="0.01" placeholder="optional" value={add.price} onChange={(e) => setAdd({ ...add, price: e.target.value })} /></div>
            </div>
            <button className="btn-green w-full" disabled={!add.name.trim()}>Add to pantry</button>
          </form>
        </Modal>
      )}

      {edit && (
        <Modal title={`Edit ${edit.name}`} onClose={() => setEdit(null)}>
          <form onSubmit={saveItem} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div><label className="label">Restock when below</label><input className="input" type="number" min="0" step="any" value={edit.minQty} onChange={(e) => setEdit({ ...edit, minQty: Number(e.target.value) })} /></div>
              <div><label className="label">Unit</label><UnitSelect className="input" value={edit.unit} onChange={(u) => setEdit({ ...edit, unit: u })} /></div>
            </div>
            <div><label className="label">Category / aisle</label>
              <select className="input" value={edit.category ?? 'Other'} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>{cats.map((c) => <option key={c}>{c}</option>)}</select>
            </div>
            <div><label className="label">Barcode</label><input className="input" value={edit.barcode ?? ''} onChange={(e) => setEdit({ ...edit, barcode: e.target.value })} /></div>
            <div className="flex justify-between">
              <button type="button" className="btn-danger" onClick={() => confirm(`Delete ${edit.name} and all its stock?`) && api(`/inventory/items/${edit.id}`, { method: 'DELETE' }).then(() => { setEdit(null); load(); })}>Delete item</button>
              <button className="btn-primary">Save</button>
            </div>
          </form>
        </Modal>
      )}
      {toast && <Toast msg={toast} onDone={() => setToast('')} />}
    </div>
  );
}
