import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pause, Play, RotateCw, Square, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, ErrorBox, Modal } from './ui';

interface Props {
  serverId: string;
  containerId: string;
  name: string;
  state: string;
  size?: 'sm' | 'md';
  onRemoved?: () => void;
}

export function ContainerActions({ serverId, containerId, name, state, size = 'sm', onRemoved }: Props) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const action = useMutation({
    mutationFn: (a: string) => api.post(`/servers/${serverId}/containers/${containerId}/${a}`),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['containers', serverId] });
      qc.invalidateQueries({ queryKey: ['container', serverId, containerId] });
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/servers/${serverId}/containers/${containerId}?force=true`),
    onSuccess: () => {
      setConfirm(false);
      qc.invalidateQueries({ queryKey: ['containers', serverId] });
      onRemoved?.();
    },
  });

  const busy = action.isPending ? action.variables : null;
  const running = state === 'running';
  const paused = state === 'paused';
  const iconOnly = size === 'sm';

  return (
    <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
      {can('container:operate') && (
        <>
          {!running && !paused && (
            <Button size={size} variant="ghost" loading={busy === 'start'} onClick={() => action.mutate('start')} title="Démarrer">
              <Play className="size-3.5 text-emerald-400" />
              {!iconOnly && 'Démarrer'}
            </Button>
          )}
          {paused && (
            <Button size={size} variant="ghost" loading={busy === 'unpause'} onClick={() => action.mutate('unpause')} title="Reprendre">
              <Play className="size-3.5 text-emerald-400" />
              {!iconOnly && 'Reprendre'}
            </Button>
          )}
          {running && (
            <>
              <Button size={size} variant="ghost" loading={busy === 'stop'} onClick={() => action.mutate('stop')} title="Arrêter">
                <Square className="size-3.5 text-amber-400" />
                {!iconOnly && 'Arrêter'}
              </Button>
              {!iconOnly && (
                <Button size={size} variant="ghost" loading={busy === 'pause'} onClick={() => action.mutate('pause')} title="Pause">
                  <Pause className="size-3.5" /> Pause
                </Button>
              )}
            </>
          )}
          {(running || paused) && (
            <Button size={size} variant="ghost" loading={busy === 'restart'} onClick={() => action.mutate('restart')} title="Redémarrer">
              <RotateCw className="size-3.5 text-sky-400" />
              {!iconOnly && 'Redémarrer'}
            </Button>
          )}
        </>
      )}
      {can('container:delete') && (
        <Button size={size} variant="ghost" onClick={() => setConfirm(true)} title="Supprimer">
          <Trash2 className="size-3.5 text-rose-400" />
        </Button>
      )}
      {action.error && (
        <span className="max-w-48 truncate text-xs text-rose-300" title={(action.error as Error).message}>
          {(action.error as Error).message}
        </span>
      )}
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Supprimer le conteneur">
        <p className="text-sm text-slate-300">
          Supprimer définitivement <strong>{name}</strong>
          {running ? ' (il sera arrêté de force)' : ''} ? Ses volumes nommés sont conservés.
        </p>
        <ErrorBox error={remove.error} />
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={() => setConfirm(false)}>Annuler</Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            Supprimer
          </Button>
        </div>
      </Modal>
    </div>
  );
}
