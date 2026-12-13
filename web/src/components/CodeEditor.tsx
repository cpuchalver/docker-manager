import { useRef } from 'react';
import clsx from 'clsx';

/** Monospace textarea with line numbers; Tab inserts two spaces (YAML-friendly). */
export function CodeEditor({
  value,
  onChange,
  rows = 24,
  readOnly,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange?: (v: string) => void;
  rows?: number;
  readOnly?: boolean;
  placeholder?: string;
  ariaLabel: string;
}) {
  const gutter = useRef<HTMLDivElement>(null);
  const lines = Math.max(rows, value.split('\n').length);
  return (
    <div className="flex overflow-hidden rounded-lg border border-line bg-[#070a10] focus-within:border-accent">
      <div
        ref={gutter}
        aria-hidden
        className="overflow-hidden border-r border-line/60 px-2 py-2 text-right font-mono text-[12px] leading-5 text-slate-600 select-none"
        style={{ height: rows * 20 + 16 }}
      >
        {Array.from({ length: lines }, (_, i) => (
          <div key={i}>{i + 1}</div>
        ))}
      </div>
      <textarea
        aria-label={ariaLabel}
        value={value}
        readOnly={readOnly}
        placeholder={placeholder}
        spellCheck={false}
        wrap="off"
        onChange={(e) => onChange?.(e.target.value)}
        onScroll={(e) => {
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Tab' || readOnly) return;
          e.preventDefault();
          const el = e.currentTarget;
          const { selectionStart: a, selectionEnd: b } = el;
          const next = value.slice(0, a) + '  ' + value.slice(b);
          onChange?.(next);
          requestAnimationFrame(() => el.setSelectionRange(a + 2, a + 2));
        }}
        className={clsx(
          'flex-1 resize-none bg-transparent px-3 py-2 font-mono text-[12px] leading-5 text-slate-200 outline-none placeholder:text-slate-600',
        )}
        style={{ height: rows * 20 + 16 }}
      />
    </div>
  );
}
