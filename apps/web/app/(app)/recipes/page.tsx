'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, Unit } from '@/lib/api';
import { Empty, Modal, Toast, UnitSelect } from '@/components/ui';

interface R { id: string; title: string; servings: number; minutes: number | null; tags: string[]; ingredients: number; missing: number; missingNames: string[]; cookable: boolean }
interface IngRow { name: string; qty: string; unit: Unit }

export default function Recipes() {
  const [rows, setRows] = useState<R[]>([]);
  const [toast, setToast] = useState('');
  const [form, setForm] = useState<{ title: string; servings: string; minutes: string; tags: string; stepsMd: string; ings: IngRow[] } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => api<R[]>('/recipes').then(setRows), []);
  useEffect(() => { load(); }, [load]);

  async function addMissing(r: R) {
    const x = await api(`/recipes/${r.id}/add-missing`, { body: {} });
    setToast(x.added ? `Added ${x.added} missing ingredient${x.added > 1 ? 's' : ''} for ${r.title}` : `You have everything for ${r.title}`);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/recipes', {
        body: {
          title: form!.title, servings: Number(form!.servings), minutes: form!.minutes ? Number(form!.minutes) : undefined,
          tags: form!.tags.split(',').map((t) => t.trim()).filter(Boolean), stepsMd: form!.stepsMd,
          ingredients: form!.ings.filter((i) => i.name.trim() && Number(i.qty) > 0).map((i) => ({ name: i.name.trim(), qty: Number(i.qty), unit: i.unit })),
        },
      });
      setForm(null);
      load();
    } catch (err) { setError((err as Error).message); }
  }

  const blank = (): IngRow => ({ name: '', qty: '', unit: 'G' });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div><h1 className="text-2xl font-bold">🍲 Recipes</h1><p className="text-sm text-slate-500">Sorted by what you can cook right now with your pantry.</p></div>
        <button className="btn-primary" onClick={() => setForm({ title: '', servings: '2', minutes: '', tags: '', stepsMd: '', ings: [blank(), blank(), blank()] })}>+ New recipe</button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((r) => (
          <div key={r.id} className="card flex flex-col p-4">
            <div className="flex items-start justify-between gap-2">
              <Link href={`/recipes/${r.id}`} className="font-semibold hover:text-brand-700">{r.title}</Link>
              {r.cookable ? <span className="chip bg-leaf-50 text-leaf-700">✓ Can cook</span> : <span className="chip bg-amber-100 text-amber-800">{r.missing} missing</span>}
            </div>
            <div className="mt-1 text-xs text-slate-500">{r.servings} servings{r.minutes ? ` · ${r.minutes} min` : ''} · {r.ingredients} ingredients</div>
            {!r.cookable && <div className="mt-1 text-xs text-slate-500">Need: {r.missingNames.join(', ')}</div>}
            <div className="mt-2 flex flex-wrap gap-1">{r.tags.map((t) => <span key={t} className="chip bg-slate-100 text-slate-600">{t}</span>)}</div>
            <div className="mt-auto flex gap-2 pt-3">
              <Link href={`/recipes/${r.id}`} className="btn-outline flex-1 py-1.5 text-xs">Open</Link>
              {!r.cookable && <button className="btn-primary flex-1 py-1.5 text-xs" onClick={() => addMissing(r)}>🛒 Add missing</button>}
            </div>
          </div>
        ))}
      </div>
      {!rows.length && <Empty>No recipes yet. Add your family favourites and PantryPal will tell you what to buy.</Empty>}

      {form && (
        <Modal title="New recipe" onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-3">
            <input className="input" placeholder="Title, e.g. Rajma Chawal" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <div className="grid grid-cols-3 gap-2">
              <div><label className="label">Servings</label><input className="input" type="number" min="1" value={form.servings} onChange={(e) => setForm({ ...form, servings: e.target.value })} /></div>
              <div><label className="label">Minutes</label><input className="input" type="number" min="1" value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} /></div>
              <div><label className="label">Tags</label><input className="input" placeholder="dinner, quick" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} /></div>
            </div>
            <div>
              <label className="label">Ingredients</label>
              {form.ings.map((i, k) => (
                <div key={k} className="mb-1.5 flex gap-1.5">
                  <input className="input" placeholder="e.g. Rajma" value={i.name} onChange={(e) => setForm({ ...form, ings: form.ings.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)) })} />
                  <input className="input w-20" type="number" step="any" min="0" placeholder="qty" value={i.qty} onChange={(e) => setForm({ ...form, ings: form.ings.map((x, j) => (j === k ? { ...x, qty: e.target.value } : x)) })} />
                  <UnitSelect value={i.unit} onChange={(u) => setForm({ ...form, ings: form.ings.map((x, j) => (j === k ? { ...x, unit: u } : x)) })} />
                </div>
              ))}
              <button type="button" className="btn-ghost text-xs" onClick={() => setForm({ ...form, ings: [...form.ings, blank()] })}>+ ingredient</button>
            </div>
            <div><label className="label">Steps</label><textarea className="input h-28" required placeholder={'1. Soak rajma overnight…\n2. Pressure cook…'} value={form.stepsMd} onChange={(e) => setForm({ ...form, stepsMd: e.target.value })} /></div>
            {error && <p className="text-sm text-rose-600">{error}</p>}
            <button className="btn-primary w-full">Save recipe</button>
          </form>
        </Modal>
      )}
      {toast && <Toast msg={toast} onDone={() => setToast('')} />}
    </div>
  );
}
