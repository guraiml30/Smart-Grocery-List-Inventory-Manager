'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api, qty, Unit } from '@/lib/api';
import { Toast } from '@/components/ui';

interface Ing { id: string; name: string; itemId: string | null; unit: Unit; need: number; have: number; missing: number; optional: boolean }
interface Detail { id: string; title: string; servings: number; servingsShown: number; minutes: number | null; tags: string[]; stepsMd: string; ingredients: Ing[] }

export default function RecipeDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [servings, setServings] = useState<number | null>(null);
  const [r, setR] = useState<Detail | null>(null);
  const [toast, setToast] = useState('');

  const load = useCallback(() => api<Detail>(`/recipes/${id}${servings ? `?servings=${servings}` : ''}`).then((d) => { setR(d); setServings(d.servingsShown); }), [id, servings]);
  useEffect(() => { load(); }, [load]);

  if (!r) return <p className="text-sm text-slate-500">Loading…</p>;
  const missing = r.ingredients.filter((i) => i.missing > 0);

  async function addMissing() {
    const x = await api(`/recipes/${id}/add-missing`, { body: { servings } });
    setToast(`Added ${x.added} item${x.added === 1 ? '' : 's'} to the list`);
  }
  async function cook() {
    if (!confirm(`Deduct the ingredients for ${servings} servings from the pantry?`)) return;
    const x = await api(`/recipes/${id}/cook`, { body: { servings } });
    setToast(x.short.length ? `Cooked! (was short on ${x.short.join(', ')})` : 'Cooked! Pantry updated 🍽️');
    load();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href="/recipes" className="text-sm text-brand-700 hover:underline">← Recipes</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{r.title}</h1>
          <div className="mt-1 flex flex-wrap gap-1 text-xs">{r.minutes && <span className="chip bg-slate-100 text-slate-600">⏱ {r.minutes} min</span>}{r.tags.map((t) => <span key={t} className="chip bg-slate-100 text-slate-600">{t}</span>)}</div>
        </div>
        <div className="flex items-center gap-2 rounded-xl bg-white px-2 py-1 ring-1 ring-slate-200">
          <button className="btn-ghost px-2" onClick={() => setServings(Math.max(1, (servings ?? 1) - 1))}>−</button>
          <span className="w-24 text-center text-sm font-medium">{servings} servings</span>
          <button className="btn-ghost px-2" onClick={() => setServings((servings ?? 1) + 1)}>+</button>
        </div>
      </div>

      <section className="card p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">Ingredients</h2>
          <span className={`chip ${missing.length ? 'bg-amber-100 text-amber-800' : 'bg-leaf-50 text-leaf-700'}`}>{missing.length ? `${missing.length} missing` : 'You have everything ✓'}</span>
        </div>
        <ul className="divide-y divide-slate-100">
          {r.ingredients.map((i) => (
            <li key={i.id} className="flex items-center gap-3 py-2 text-sm">
              <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${i.missing > 0 ? 'bg-amber-100 text-amber-700' : 'bg-leaf-500 text-white'}`}>{i.missing > 0 ? '!' : '✓'}</span>
              <span className="flex-1">{i.name}</span>
              <span className="tabular-nums">{qty(i.need, i.unit)}</span>
              <span className={`w-36 text-right text-xs ${i.missing > 0 ? 'text-amber-700' : 'text-slate-400'}`}>{i.missing > 0 ? `need ${qty(i.missing, i.unit)} more` : `have ${qty(i.have, i.unit)}`}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          {missing.length > 0 && <button className="btn-primary" onClick={addMissing}>🛒 Add {missing.length} missing to list</button>}
          <button className="btn-green" onClick={cook}>🍳 I cooked this</button>
          <button className="btn-danger ml-auto" onClick={() => confirm('Delete this recipe?') && api(`/recipes/${id}`, { method: 'DELETE' }).then(() => router.push('/recipes'))}>Delete</button>
        </div>
      </section>

      <section className="card p-4">
        <h2 className="mb-2 font-semibold">Method</h2>
        <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{r.stepsMd}</div>
      </section>
      {toast && <Toast msg={toast} onDone={() => setToast('')} />}
    </div>
  );
}
