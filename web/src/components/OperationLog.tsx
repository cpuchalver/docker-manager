import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import type { OpStatus } from '../lib/api';
import { useSocket } from '../lib/useSocket';

/** Streams a compose operation's output until it ends, then calls onEnd. */
export function OperationLog({
  serverId,
  stack,
  opId,
  onEnd,
}: {
  serverId: string;
  stack: string;
  opId: string;
  onEnd?: (status: OpStatus) => void;
}) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState<OpStatus>('running');
  const box = useRef<HTMLPreElement>(null);
  const endRef = useRef(onEnd);
  endRef.current = onEnd;

  useEffect(() => {
    setText('');
    setStatus('running');
  }, [opId]);

  const onMessage = useCallback((m: { data?: string; event?: string; status?: OpStatus }) => {
    if (m.data) setText((t) => t + m.data);
  }, []);
  // useSocket swallows {event:'end'}; detect the end through the socket closing instead.
  const sock = useSocket(`/servers/${serverId}/stacks/${stack}/operations/${opId}/stream`, onMessage);
  useEffect(() => {
    if (sock.state !== 'closed' || status !== 'running') return;
    fetch(`/api/servers/${serverId}/stacks/${stack}/operations/${opId}`)
      .then((r) => r.json())
      .then((r) => {
        const st = r.operation?.status as OpStatus;
        if (st && st !== 'running') {
          setStatus(st);
          setText(r.operation.output);
          endRef.current?.(st);
        }
      });
  }, [sock.state, status, serverId, stack, opId]);

  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm">
        {status === 'running' && (
          <>
            <Loader2 className="size-4 animate-spin text-sky-400" /> En cours…
          </>
        )}
        {status === 'success' && (
          <>
            <CheckCircle2 className="size-4 text-emerald-400" /> Terminé avec succès
          </>
        )}
        {status === 'failed' && (
          <>
            <XCircle className="size-4 text-rose-400" /> Échec
          </>
        )}
      </p>
      <pre
        ref={box}
        className="max-h-96 overflow-auto rounded-lg border border-line bg-[#070a10] p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap text-slate-300"
      >
        {text || ' '}
      </pre>
    </div>
  );
}
