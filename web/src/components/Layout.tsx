import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Boxes, LogOut, ScrollText, Server as ServerIcon, UserCog, Users } from 'lucide-react';
import { api, type Server } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS } from '../lib/format';
import { StatusDot } from './ui';

const navItem = ({ isActive }: { isActive: boolean }) =>
  clsx(
    'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors',
    isActive ? 'bg-sky-500/10 text-sky-300' : 'text-slate-300 hover:bg-white/5 hover:text-slate-100',
  );

export function Layout() {
  const { user, can, logout } = useAuth();
  const navigate = useNavigate();
  const servers = useQuery({
    queryKey: ['servers'],
    queryFn: () => api.get<{ servers: Server[] }>('/servers').then((r) => r.servers),
    refetchInterval: 30_000,
  });

  return (
    <div className="flex h-full">
      <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-panel">
        <div className="flex h-14 items-center gap-2.5 border-b border-line px-5">
          <div className="grid size-7 place-items-center rounded-lg bg-accent-strong">
            <Boxes className="size-4 text-white" />
          </div>
          <span className="font-semibold tracking-tight text-slate-50">Docker Manager</span>
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto p-3">
          <div className="space-y-1">
            <NavLink to="/servers" end className={navItem}>
              <ServerIcon className="size-4" /> Serveurs
            </NavLink>
            {servers.data?.map((s) => (
              <NavLink key={s.id} to={`/servers/${s.id}`} className={({ isActive }) => clsx(navItem({ isActive }), 'ml-3 py-1.5')}>
                <StatusDot status={s.status} />
                <span className="truncate">{s.name}</span>
              </NavLink>
            ))}
          </div>

          {(can('user:manage') || can('audit:read')) && (
            <div className="space-y-1">
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Administration</p>
              {can('user:manage') && (
                <NavLink to="/users" className={navItem}>
                  <Users className="size-4" /> Utilisateurs
                </NavLink>
              )}
              {can('audit:read') && (
                <NavLink to="/audit" className={navItem}>
                  <ScrollText className="size-4" /> Journal d'audit
                </NavLink>
              )}
            </div>
          )}
        </nav>

        <div className="border-t border-line p-3">
          <NavLink to="/account" className={navItem}>
            <UserCog className="size-4" />
            <div className="min-w-0">
              <p className="truncate text-sm">{user?.name || user?.email}</p>
              <p className="text-xs text-muted">{user && ROLE_LABELS[user.role]}</p>
            </div>
          </NavLink>
          <button
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
            className="mt-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-white/5 hover:text-slate-100"
          >
            <LogOut className="size-4" /> Se déconnecter
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-7xl px-8 py-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
