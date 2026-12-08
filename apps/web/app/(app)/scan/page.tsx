'use client';
import { useEffect, useRef, useState } from 'react';
import { api, inr, Unit, UNITS, UNIT_LABEL } from '@/lib/api';
import { Toast, UnitSelect } from '@/components/ui';

interface Lookup { source: 'household' | 'catalogue' | 'unknown'; barcode: string; name: string | null; unit?: Unit; category?: string; brand?: string; size?: string; item?: { id: string; name: string; defaultUnit: Unit } | null }
interface Line { name: string; qty: number; unit: Unit; price: number | null; category: string; expiryDays: number | null; raw: string; itemId: string | null; matchedName: string | null; include?: boolean }
interface Receipt { engine: string; store: string | null; lines: string[]; items: Line[]; total: number | null }

const SAMPLE_CODES = [['8901262150064', 'Amul Taaza Milk'], ['8901719110016', 'Parle-G'], ['8901725133719', 'Aashirvaad Atta']];

/** Uses the browser's BarcodeDetector (Chrome/Edge on Android & desktop) when available. */
function CameraScanner({ onCode }: { onCode: (c: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'idle' | 'on' | 'unsupported' | 'denied'>('idle');

  useEffect(() => () => { (video.current?.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop()); }, []);

  async function start() {
    const Detector = (window as unknown as { BarcodeDetector?: new (o: object) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) return setState('unsupported');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.current!.srcObject = stream;
      await video.current!.play();
      setState('on');
      const det = new Detector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
      const tick = async () => {
        if (!video.current?.srcObject) return;
        const codes = await det.detect(video.current).catch(() => []);
        if (codes[0]) {
          stream.getTracks().forEach((t) => t.stop());
          video.current.srcObject = null;
          setState('idle');
          onCode(codes[0].rawValue);
        } else requestAnimationFrame(tick);
      };
      tick();
    } catch {
      setState('denied');
    }
  }

  return (
    <div>
      <video ref={video} className={`aspect-video w-full rounded-xl bg-black object-cover ${state === 'on' ? '' : 'hidden'}`} muted playsInline />
      {state !== 'on' && <button className="btn-primary w-full py-3" onClick={start}>📷 Scan with camera</button>}
      {state === 'unsupported' && <p className="mt-2 text-xs text-slate-500">This browser has no built-in barcode scanner (try Chrome on Android). Type the number below instead.</p>}
      {state === 'denied' && <p className="mt-2 text-xs text-rose-600">Camera permission denied. Type the barcode below instead.</p>}
    </div>
  );
}

function BarcodePanel({ toast }: { toast: (m: string) => void }) {
  const [code, setCode] = useState('');
  const [hit, setHit] = useState<Lookup | null>(null);
  const [form, setForm] = useState({ name: '', qty: '1', unit: 'PIECE' as Unit, expiryDays: '' });
  const [error, setError] = useState('');

  async function lookup(c: string) {
    setError(''); setHit(null); setCode(c);
    try {
      const r = await api<Lookup>(`/import/barcode/${encodeURIComponent(c)}`);
      setHit(r);
      setForm({ name: r.item?.name ?? r.name ?? '', qty: '1', unit: r.item?.defaultUnit ?? r.unit ?? 'PIECE', expiryDays: '' });
    } catch (e) { setError((e as Error).message); }
  }

  async function toPantry() {
    await api('/inventory/lots', { body: { itemId: hit?.item?.id, name: hit?.item ? undefined : form.name, qty: Number(form.qty), unit: form.unit, expiryDays: form.expiryDays ? Number(form.expiryDays) : undefined, category: hit?.category, barcode: hit?.barcode } });
    toast(`${form.name} added to the pantry`);
    setHit(null); setCode('');
  }

  async function toList() {
    await api('/list/current/entries', { body: hit?.item ? { itemId: hit.item.id } : { name: form.name, qty: Number(form.qty), unit: form.unit } });
    toast(`${form.name} added to the list`);
    setHit(null); setCode('');
  }

  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Barcode</h2>
      <CameraScanner onCode={lookup} />
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (code) lookup(code); }}>
        <input className="input" inputMode="numeric" placeholder="or type EAN / UPC digits" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        <button className="btn-outline">Look up</button>
      </form>
      <div className="flex flex-wrap gap-1 text-xs">
        <span className="text-slate-400">Try:</span>
        {SAMPLE_CODES.map(([c, n]) => <button key={c} className="chip bg-slate-100 text-slate-600 hover:bg-slate-200" onClick={() => lookup(c)}>{n}</button>)}
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {hit && (
        <div className="rounded-xl bg-brand-50 p-4">
          <div className="text-xs text-slate-500">{hit.barcode} · {hit.source === 'household' ? 'already in your pantry' : hit.source === 'catalogue' ? `${hit.brand ?? ''} ${hit.size ?? ''}`.trim() || 'found in catalogue' : 'not in the catalogue: name it once, we remember'}</div>
          <input className="input mt-2 font-medium" placeholder="Product name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} disabled={!!hit.item} />
          <div className="mt-2 flex gap-2">
            <input className="input w-24" type="number" min="0" step="any" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
            <UnitSelect value={form.unit} onChange={(u) => setForm({ ...form, unit: u })} />
            <input className="input" type="number" min="0" placeholder="expires in (days)" value={form.expiryDays} onChange={(e) => setForm({ ...form, expiryDays: e.target.value })} />
          </div>
          <div className="mt-3 flex gap-2">
            <button className="btn-green flex-1" disabled={!form.name} onClick={toPantry}>🥫 Add to pantry</button>
            <button className="btn-outline flex-1" disabled={!form.name} onClick={toList}>🛒 Add to list</button>
          </div>
        </div>
      )}
    </section>
  );
}

function ReceiptPanel({ toast }: { toast: (m: string) => void }) {
  const [r, setR] = useState<Receipt | null>(null);
  const [store, setStore] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const use = (x: Receipt) => { setR({ ...x, items: x.items.map((i) => ({ ...i, include: true })) }); setStore(x.store ?? ''); };

  async function upload(f: File | null) {
    if (!f) return;
    setBusy(true); setError('');
    const form = new FormData();
    form.append('file', f);
    try { use(await api<Receipt>('/import/receipt', { form })); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const set = (i: number, patch: Partial<Line>) => setR((x) => x && { ...x, items: x.items.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  async function commit() {
    const items = r!.items.filter((i) => i.include).map(({ name, itemId, qty, unit, price, category, expiryDays }) => ({ name, itemId: itemId ?? undefined, qty, unit, price: price ?? undefined, category: category === 'Other' ? undefined : category, expiryDays: expiryDays ?? undefined }));
    const res = await api('/import/receipt/commit', { body: { store: store || undefined, items } });
    toast(`Stocked ${res.stocked} items from ${store || 'the receipt'} (prices saved)`);
    setR(null); setText('');
  }

  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Receipt <span className="chip ml-1 bg-amber-100 text-amber-800">OCR stub</span></h2>
      <p className="text-sm text-slate-500">Photograph a bill: items, quantities and prices are extracted, matched to your pantry, and stocked with typical expiry dates.</p>
      <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 p-6 text-sm text-slate-500 hover:border-brand-400">
        <span className="text-3xl">🧾</span>{busy ? 'Reading receipt…' : 'Tap to upload / photograph a receipt'}
        <input type="file" accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e) => upload(e.target.files?.[0] ?? null)} />
      </label>
      <details className="text-sm">
        <summary className="cursor-pointer text-slate-500">…or paste receipt text</summary>
        <textarea className="input mt-2 h-28 font-mono text-xs" placeholder={'Amul Milk 1L 64.00\nTomato 1kg 32.00\nTOTAL 96.00'} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn-outline mt-1" disabled={!text.trim()} onClick={() => api<Receipt>('/import/receipt/text', { body: { text } }).then(use).catch((e) => setError(e.message))}>Parse</button>
      </details>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {r && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="label m-0">Store</label><input className="input w-48" value={store} onChange={(e) => setStore(e.target.value)} />
            {r.total !== null && <span className="text-slate-500">Receipt total {inr(r.total)}</span>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-slate-500"><tr><th></th><th className="py-1">Item</th><th>Qty</th><th>Unit</th><th>₹</th><th>Expires (d)</th></tr></thead>
              <tbody>
                {r.items.map((l, i) => (
                  <tr key={i} className={`border-t border-slate-100 ${l.include ? '' : 'opacity-40'}`}>
                    <td><input type="checkbox" checked={!!l.include} onChange={(e) => set(i, { include: e.target.checked })} /></td>
                    <td className="py-1.5 pr-2">
                      <input className="input py-1" value={l.name} onChange={(e) => set(i, { name: e.target.value, itemId: null, matchedName: null })} />
                      <div className="text-[11px] text-slate-400">{l.matchedName ? `✓ matches “${l.matchedName}”` : 'new item'} · {l.category}</div>
                    </td>
                    <td><input className="input w-20 py-1" type="number" step="any" value={l.qty} onChange={(e) => set(i, { qty: Number(e.target.value) })} /></td>
                    <td><select className="input w-20 py-1" value={l.unit} onChange={(e) => set(i, { unit: e.target.value as Unit })}>{UNITS.map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}</select></td>
                    <td><input className="input w-20 py-1" type="number" step="0.01" value={l.price ?? ''} onChange={(e) => set(i, { price: e.target.value ? Number(e.target.value) : null })} /></td>
                    <td><input className="input w-16 py-1" type="number" value={l.expiryDays ?? ''} onChange={(e) => set(i, { expiryDays: e.target.value ? Number(e.target.value) : null })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="btn-green w-full" onClick={commit}>Stock {r.items.filter((i) => i.include).length} items in the pantry</button>
          <details className="text-xs text-slate-500"><summary className="cursor-pointer">Raw OCR text</summary><pre className="mt-1 rounded-lg bg-slate-900 p-3 text-slate-100">{r.lines.join('\n')}</pre></details>
        </div>
      )}
    </section>
  );
}

export default function ScanPage() {
  const [toast, setToast] = useState('');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">📷 Scan</h1>
      <div className="grid gap-4 lg:grid-cols-2">
        <BarcodePanel toast={setToast} />
        <ReceiptPanel toast={setToast} />
      </div>
      {toast && <Toast msg={toast} onDone={() => setToast('')} />}
    </div>
  );
}
