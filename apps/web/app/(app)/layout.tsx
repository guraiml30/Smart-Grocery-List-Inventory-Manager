'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/components/Session';

const NAV = [
  { href: '/', label: 'Home', icon: '🏠' },
  { href: '/list', label: 'List', icon: '🛒' },
  { href: '/pantry', label: 'Pantry', icon: '🥫' },
  { href: '/scan', label: 'Scan', icon: '📷' },
  { href: '/recipes', label: 'Recipes', icon: '🍲' },
  { href: '/prices', label: 'Prices', icon: '🏷️' },
  { href: '/household', label: 'Household', icon: '👨‍👩‍👧' },
];

interface Note { id: string; kind: string; title: string; body: string; read: boolean; createdAt: string }

function Bell({ hid }: { hid: string | null }) {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<{ items: Note[]; unread: number }>({ items: [], unread: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const path = usePathname();
  const load = () => api('/notifications').then(setD).catch(() => undefined);
  useEffect(() => { if (hid) load(); }, [hid, path]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  const icon = (k: string) => ({ expiry: '⏰', expired: '🗑️', lowstock: '📉', predicted: '🔮' })[k] ?? '🔔';
  return (
    <div className="relative" ref={ref}>
      <button className="btn-ghost relative px-2.5" onClick={() => setOpen(!open)} aria-label="Notifications">
        🔔{d.unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">{d.unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
            <span className="text-sm font-semibold">Daily digest</span>
            {d.unread > 0 && <button className="text-xs text-brand-600 hover:underline" onClick={() => api('/notifications/read-all', { method: 'POST' }).then(load)}>Mark all read</button>}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {d.items.map((n) => (
              <li key={n.id} className={`flex gap-3 border-b border-slate-50 px-4 py-3 text-sm ${n.read ? '' : 'bg-brand-50/60'}`}>
                <span>{icon(n.kind)}</span>
                <div><div className="font-medium">{n.title}</div><div className="text-xs text-slate-500">{n.body}</div></div>
              </li>
            ))}
            {!d.items.length && <li className="px-4 py-8 text-center text-sm text-slate-400">Nothing yet. The digest runs daily at 7:00.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const { me, loading, householdId, switchHousehold } = useSession();
  const [online, setOnline] = useState(true);

  useEffect(() => { if (!loading && !me) router.replace('/login'); }, [loading, me, router]);
  useEffect(() => {
    const up = () => setOnline(navigator.onLine);
    up();
    window.addEventListener('online', up);
    window.addEventListener('offline', up);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', up); };
  }, []);

  if (loading || !me) return <div className="p-10 text-center text-sm text-slate-500">Loading…</div>;
  const active = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));
  const logout = async () => { await api('/auth/logout', { method: 'POST' }); location.href = '/login'; };

  return (
    <div className="min-h-screen pb-20 md:pb-0">
      <header className="sticky top-0 z-30 border-b border-orange-100 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5">
          <Link href="/" className="flex items-center gap-2 font-bold"><img src="/icon.svg" alt="" className="h-8 w-8" /><span className="hidden sm:inline">PantryPal</span></Link>
          {me.households.length > 1 ? (
            <select className="input w-auto py-1.5" value={householdId ?? ''} onChange={(e) => { switchHousehold(e.target.value); location.reload(); }}>
              {me.households.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          ) : <span className="truncate text-sm text-slate-500">{me.households[0]?.name}</span>}
          <nav className="ml-4 hidden flex-1 gap-1 text-sm md:flex">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className={`rounded-lg px-3 py-1.5 ${active(n.href) ? 'bg-brand-50 font-semibold text-brand-700' : 'text-slate-600 hover:bg-slate-100'}`}>{n.label}</Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            {!online && <span className="chip bg-slate-800 text-white">offline</span>}
            <Bell hid={householdId} />
            <button className="btn-ghost hidden text-xs sm:inline-flex" onClick={logout}>Sign out</button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-4">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-slate-200 bg-white md:hidden">
        {NAV.slice(0, 5).map((n) => (
          <Link key={n.href} href={n.href} className={`flex flex-col items-center py-2 text-[11px] ${active(n.href) ? 'text-brand-700' : 'text-slate-500'}`}>
            <span className="text-lg">{n.icon}</span>{n.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
