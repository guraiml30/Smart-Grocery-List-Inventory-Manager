'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, CATEGORY_ICON, getHousehold, inr, Item, qty, Unit } from '@/lib/api';
import { cacheGet, cacheSet, flushOutbox, outboxAdd } from '@/lib/offline';
import { Empty, ItemPicker, Modal, Toast, UnitSelect } from '@/components/ui';

interface Entry {
  id: string; itemId: string | null; customText: string | null; qty: number | null; unit: Unit | null; checked: boolean; source: string | null; note: string | null;
  item: { id: string; name: string; category: string | null; preferredStore: string | null; defaultUnit: Unit; prices: { price: number; qty: number }[] } | null;
}
interface ListView { id: string; title: string; version: string; open: number; estimate: number; aisles: { aisle: string; entries: Entry[] }[] }

const SOURCE: Record<string, string> = { recipe: '🍲', lowstock: '📉', predicted: '🔮', expiry: '⏰', suggestion: '✨' };

export default function ListPage() {
  const [list, setList] = useState<ListView | null>(null);
  const [offline, setOffline] = useState(false);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Item | null>(null);
  const [q, setQ] = useState('');
  const [unit, setUnit] = useState<Unit>('PIECE');
  const [buy, setBuy] = useState<Entry | null>(null);
  const [price, setPrice] = useState('');
  const [toast, setToast] = useState('');
  const [hideDone, setHideDone] = useState(false);
  const version = useRef('');
  const key = `list:${getHousehold() ?? 'default'}`;

  const apply = useCallback((v: ListView) => {
    version.current = v.version;
    setList(v);
    cacheSet(key, v); // last list survives going offline
  }, [key]);

  const load = useCallback(async () => {
    try {
      apply(await api<ListView>('/list/current'));
      setOffline(false);
    } catch {
      const cached = await cacheGet<ListView>(key);
      if (cached) setList(cached);
      setOffline(true);
    }
  }, [apply, key]);

  // shared-list sync: poll a cheap version endpoint; replay offline changes when the network returns
  useEffect(() => {
    load();
    const poll = setInterval(async () => {
      if (document.hidden) return;
      try {
        const flushed = await flushOutbox();
        const r = await api<{ changed: boolean } & ListView>(`/list/current/version?v=${encodeURIComponent(version.current ?? '')}`);
        if (flushed) setToast(`Synced ${flushed} offline change${flushed > 1 ? 's' : ''}`);
        if (r.changed) apply(r);
        setOffline(false);
      } catch {
        setOffline(true);
      }
    }, 4000);
    const back = () => load();
    window.addEventListener('online', back);
    return () => { clearInterval(poll); window.removeEventListener('online', back); };
  }, [load, apply]);

  /** Optimistic local update + server call; queued in IndexedDB if offline. */
  async function mutate(path: string, method: string, body: unknown, local: (l: ListView) => ListView) {
    if (list) { const next = local(list); setList(next); cacheSet(key, next); }
    try {
      await api(path, { method, body });
      load();
    } catch (e) {
      // network failure (no response) or proxy/API down → queue for later; real 4xx errors are shown
      if (!(e instanceof ApiError) || e.status >= 500) {
        await outboxAdd({ path, method, body, household: getHousehold(), at: Date.now() });
        setOffline(true);
        setToast('Offline: saved, will sync when you’re back online');
      } else setToast((e as Error).message);
    }
  }

  const toggle = (e: Entry) =>
    mutate(`/list/entries/${e.id}`, 'PATCH', { checked: !e.checked }, (l) => ({
      ...l,
      open: l.open + (e.checked ? 1 : -1),
      aisles: l.aisles.map((a) => ({ ...a, entries: a.entries.map((x) => (x.id === e.id ? { ...x, checked: !x.checked } : x)) })),
    }));

  async function add(ev: React.FormEvent) {
    ev.preventDefault();
    if (!text.trim()) return;
    const body = picked && picked.name === text ? { itemId: picked.id, qty: q ? Number(q) : undefined, unit: q ? unit : undefined } : { name: text.trim(), qty: q ? Number(q) : undefined, unit: q ? unit : undefined };
    setText(''); setQ(''); setPicked(null);
    await mutate('/list/current/entries', 'POST', body, (l) => l);
  }

  async function purchase() {
    if (!buy) return;
    await api(`/list/entries/${buy.id}/purchase`, { body: { price: price ? Number(price) : undefined } });
    setToast(`${buy.item?.name ?? 'Item'} added to pantry`);
    setBuy(null); setPrice('');
    load();
  }

  async function checkout() {
    const r = await api('/list/current/checkout', { body: {} });
    setToast(`Shopping done: ${r.stocked} item${r.stocked === 1 ? '' : 's'} moved to the pantry`);
    load();
  }

  const done = list?.aisles.reduce((s, a) => s + a.entries.filter((e) => e.checked).length, 0) ?? 0;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-bold">🛒 {list?.title ?? 'Grocery list'}</h1>
          <p className="text-sm text-slate-500">{list ? `${list.open} to buy${list.estimate ? ` · ≈ ${inr(list.estimate)}` : ''} · shared with your household` : ' '}</p>
        </div>
        {offline && <span className="chip bg-slate-800 text-white">offline · showing saved list</span>}
      </div>

      <form onSubmit={add} className="card flex flex-wrap gap-2 p-3">
        <ItemPicker value={text} onText={(t) => { setText(t); if (picked && t !== picked.name) setPicked(null); }} onPick={(i) => { setPicked(i); setText(i.name); setUnit(i.defaultUnit); }} placeholder="Add milk, 2 kg onions…" />
        <input className="input w-20" type="number" min="0" step="any" placeholder="Qty" value={q} onChange={(e) => setQ(e.target.value)} />
        <UnitSelect value={unit} onChange={setUnit} />
        <button className="btn-primary">Add</button>
      </form>

      {list && list.aisles.length === 0 && <Empty>Your list is empty. Add items above, or pull in suggestions from Home.</Empty>}

      {list?.aisles.map((a) => {
        const entries = a.entries.filter((e) => !hideDone || !e.checked);
        if (!entries.length) return null;
        return (
          <section key={a.aisle}>
            <h2 className="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{CATEGORY_ICON[a.aisle] ?? '📦'} {a.aisle}</h2>
            <ul className="card divide-y divide-slate-100">
              {entries.map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-3 py-3">
                  <input type="checkbox" className="h-5 w-5 shrink-0 accent-leaf-600" checked={e.checked} onChange={() => toggle(e)} aria-label="Got it" />
                  <div className={`min-w-0 flex-1 ${e.checked ? 'text-slate-400 line-through' : ''}`}>
                    <div className="truncate font-medium">{e.item?.name ?? e.customText}</div>
                    <div className="text-xs text-slate-500">
                      {qty(e.qty, e.unit)} {e.source && SOURCE[e.source] ? <span title={e.source}>{SOURCE[e.source]}</span> : null} {e.note && <span>· {e.note}</span>}
                      {e.item?.prices[0] && <span> · last {inr(e.item.prices[0].price)}</span>}
                    </div>
                  </div>
                  {e.itemId && !e.checked && <button className="btn-ghost px-2 text-xs" onClick={() => { setBuy(e); setPrice(''); }} title="Bought: add to pantry">🥫 Bought</button>}
                  <button className="text-slate-300 hover:text-rose-500" aria-label="Remove" onClick={() => mutate(`/list/entries/${e.id}`, 'DELETE', undefined, (l) => ({ ...l, aisles: l.aisles.map((x) => ({ ...x, entries: x.entries.filter((y) => y.id !== e.id) })) }))}>✕</button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {done > 0 && (
        <div className="sticky bottom-20 flex flex-wrap items-center gap-2 rounded-2xl bg-slate-900 p-3 text-sm text-white shadow-xl md:bottom-4">
          <span className="flex-1">{done} ticked off</span>
          <button className="rounded-lg bg-white/10 px-3 py-1.5" onClick={() => setHideDone(!hideDone)}>{hideDone ? 'Show' : 'Hide'} ticked</button>
          <button className="rounded-lg bg-leaf-600 px-3 py-1.5 font-medium" onClick={checkout}>Finish shopping → pantry</button>
        </div>
      )}

      {buy && (
        <Modal title={`Bought ${buy.item?.name}`} onClose={() => setBuy(null)}>
          <p className="mb-3 text-sm text-slate-600">{qty(buy.qty ?? 1, buy.unit ?? buy.item?.defaultUnit)} goes into the pantry. Add the price to track it over time.</p>
          <div className="flex gap-2">
            <input className="input" type="number" min="0" step="0.01" placeholder="Price paid (₹, optional)" value={price} onChange={(e) => setPrice(e.target.value)} autoFocus />
            <button className="btn-green" onClick={purchase}>Add to pantry</button>
          </div>
        </Modal>
      )}
      {toast && <Toast msg={toast} onDone={() => setToast('')} />}
    </div>
  );
}
