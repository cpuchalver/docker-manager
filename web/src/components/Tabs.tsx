import { NavLink } from 'react-router-dom';
import clsx from 'clsx';
import type { ReactNode } from 'react';

export function Tabs({ items }: { items: { to: string; label: ReactNode; end?: boolean }[] }) {
  return (
    <nav className="mb-6 flex gap-1 border-b border-line">
      {items.map((i) => (
        <NavLink
          key={i.to}
          to={i.to}
          end={i.end}
          className={({ isActive }) =>
            clsx(
              '-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm transition-colors',
              isActive ? 'border-accent text-slate-50' : 'border-transparent text-muted hover:text-slate-200',
            )
          }
        >
          {i.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function SegTabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, ReactNode][] }) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-bg p-0.5">
      {items.map(([k, label]) => (
        <button
          key={k}
          type="button"
          onClick={() => onChange(k)}
          className={clsx('rounded-md px-3 py-1 text-xs', value === k ? 'bg-panel-2 text-slate-100' : 'text-muted hover:text-slate-200')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
