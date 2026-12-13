import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, Eraser, Layers, Search, Trash2 } from 'lucide-react';
import { api, type ImageDetail, type ImageSummary } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { bytes, dateFromUnix, dateTime, shortId } from '../../lib/format';
import { useSocket } from '../../lib/useSocket';
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, Spinner, Table, Td } from '../../components/ui';
import { ConfirmModal } from '../../components/ConfirmModal';
import { DiskUsageTiles } from '../../components/DiskUsageBar';
import { useServer } from './ServerLayout';

export function Images() {
  const s = useServer();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [pulling, setPulling] = useState(false);
  const [detail, setDetail] = useState<ImageSummary | null>(null);
  const [removing, setRemoving] = useState<ImageSummary | null>(null);
  const [pruning, setPruning] = useState<null | 'dangling' | 'unused'>(null);
  const list = useQuery({
    queryKey: ['images', s.id],
    queryFn: () => api.get<{ images: ImageSummary[] }>(`/servers/${s.id}/images`).then((r) => r.images),
  });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['images', s.id] });
    qc.invalidateQueries({ queryKey: ['disk-usage', s.id] });
  };
  const remove = useMutation({
    mutationFn: ({ id, force }: { id: string; force: boolean }) =>
      api.del(`/servers/${s.id}/images/${encodeURIComponent(id)}?force=${force}`),
    onSuccess: () => {
      setRemoving(null);
      invalidate();
    },
  });
  const prune = useMutation({
    mutationFn: (all: boolean) => api.post<{ deleted: number; spaceReclaimed: number }>(`/servers/${s.id}/images/prune`, { all }),
    onSuccess: () => {
      setPruning(null);
      invalidate();
    },
  });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list.data ?? [])
      .filter((i) => !needle || i.tags.some((t) => t.toLowerCase().includes(needle)) || i.id.includes(needle))
      .sort((a, b) => b.created - a.created);
  }, [list.data, q]);
  const danglingCount = list.data?.filter((i) => i.dangling).length ?? 0;
  const unusedCount = list.data?.filter((i) => i.containers.length === 0).length ?? 0;

  return (
    <div className="space-y-6">
      <DiskUsageTiles serverId={s.id} />
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-72">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-slate-500" />
            <Input placeholder="Rechercher un tag ou un ID…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
          <div className="ml-auto flex gap-2">
            {can('image:delete') && (
              <>
                <Button onClick={() => setPruning('dangling')} disabled={danglingCount === 0}>
                  <Eraser className="size-4" /> Nettoyer les orphelines ({danglingCount})
                </Button>
                <Button onClick={() => setPruning('unused')} disabled={unusedCount === 0}>
                  <Eraser className="size-4" /> Supprimer les inutilisées ({unusedCount})
                </Button>
              </>
            )}
            {can('image:pull') && (
              <Button variant="primary" onClick={() => setPulling(true)}>
                <Download className="size-4" /> Pull
              </Button>
            )}
          </div>
        </div>
        {prune.data && (
          <p className="mb-3 flex items-center gap-2 text-sm text-emerald-300">
            <CheckCircle2 className="size-4" /> {prune.data.deleted} image(s) supprimée(s), {bytes(prune.data.spaceReclaimed)} libérés.
          </p>
        )}
        <ErrorBox error={list.error} />
        {list.isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <Empty icon={<Layers className="size-8" />} title="Aucune image" />
        ) : (
          <Table head={['Image', 'ID', 'Taille', 'Créée', 'Utilisée par', '']}>
            {rows.map((i) => (
              <tr key={i.id} className="cursor-pointer hover:bg-white/[0.03]" onClick={() => setDetail(i)}>
                <Td>
                  {i.dangling ? (
                    <Badge tone="amber">orpheline</Badge>
                  ) : (
                    <div className="space-y-0.5">
                      {i.tags.map((t) => (
                        <p key={t} className="font-mono text-xs text-slate-100">
                          {t}
                        </p>
                      ))}
                    </div>
                  )}
                </Td>
                <Td className="font-mono text-xs text-muted">{shortId(i.id)}</Td>
                <Td className="tabular-nums">{bytes(i.size)}</Td>
                <Td className="text-xs text-slate-400">{dateFromUnix(i.created)}</Td>
                <Td className="max-w-56 truncate text-xs text-slate-400">
                  {i.containers.length ? (
                    <span title={i.containers.join(', ')}>{i.containers.join(', ')}</span>
                  ) : (
                    <span className="text-muted">aucun conteneur</span>
                  )}
                </Td>
                <Td className="text-right">
                  {can('image:delete') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        remove.reset();
                        setRemoving(i);
                      }}
                      title="Supprimer"
                    >
                      <Trash2 className="size-3.5 text-rose-400" />
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <PullModal open={pulling} serverId={s.id} onClose={() => setPulling(false)} onDone={invalidate} />
      <ImageDetailModal serverId={s.id} image={detail} onClose={() => setDetail(null)} />
      <ConfirmModal
        open={removing !== null}
        title="Supprimer l’image"
        confirmLabel={removing?.containers.length ? 'Forcer la suppression' : 'Supprimer'}
        loading={remove.isPending}
        error={remove.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate({ id: removing.id, force: removing.containers.length > 0 || removing.tags.length > 1 })}
      >
        <p>
          Supprimer <strong className="font-mono">{removing?.tags[0] ?? shortId(removing?.id ?? '')}</strong>
          {removing && removing.tags.length > 1 && ` et ses ${removing.tags.length} tags`} ({bytes(removing?.size)}) ?
        </p>
        {removing?.containers.length ? (
          <p className="text-amber-200">
            Utilisée par {removing.containers.join(', ')}. Les conteneurs restent, mais ne pourront plus être recréés sans un nouveau pull.
          </p>
        ) : null}
      </ConfirmModal>
      <ConfirmModal
        open={pruning !== null}
        title={pruning === 'dangling' ? 'Nettoyer les images orphelines' : 'Supprimer les images inutilisées'}
        loading={prune.isPending}
        error={prune.error}
        onClose={() => setPruning(null)}
        onConfirm={() => prune.mutate(pruning === 'unused')}
      >
        {pruning === 'dangling' ? (
          <p>
            Supprime les {danglingCount} images sans tag (équivalent de <code>docker image prune</code>).
          </p>
        ) : (
          <p>
            Supprime les {unusedCount} images qu’aucun conteneur n’utilise, y compris celles qui ont un tag (équivalent de{' '}
            <code>docker image prune -a</code>). Il faudra les re-télécharger pour les réutiliser.
          </p>
        )}
      </ConfirmModal>
    </div>
  );
}

/* ------------------------------------------------------------------ pull */

interface Progress {
  event: 'progress' | 'done' | 'error';
  id?: string | null;
  status?: string;
  current?: number;
  total?: number;
  message?: string;
}

function PullModal({ open, serverId, onClose, onDone }: { open: boolean; serverId: string; onClose: () => void; onDone: () => void }) {
  const [image, setImage] = useState('');
  const [path, setPath] = useState<string | null>(null);
  const [layers, setLayers] = useState<Map<string, Progress>>(new Map());
  const [log, setLog] = useState<string[]>([]);
  const [result, setResult] = useState<Progress | null>(null);

  const onMessage = useCallback(
    (m: Progress) => {
      if (m.event === 'done') {
        setResult(m);
        onDone();
      } else if (m.id && /^[0-9a-f]{12}$/.test(m.id)) {
        setLayers((prev) => new Map(prev).set(m.id!, m));
      } else if (m.status) {
        setLog((l) => [...l, m.status!]);
      }
    },
    [onDone],
  );
  const sock = useSocket(path, onMessage);
  const running = path !== null && !result && sock.state !== 'error' && sock.state !== 'closed';

  const start = (e: FormEvent) => {
    e.preventDefault();
    setLayers(new Map());
    setLog([]);
    setResult(null);
    setPath(`/servers/${serverId}/images/pull/stream?image=${encodeURIComponent(image.trim())}&n=${Date.now()}`);
  };
  const close = () => {
    setPath(null);
    setResult(null);
    setLayers(new Map());
    setLog([]);
    onClose();
  };

  return (
    <Modal open={open} onClose={close} title="Télécharger une image" wide>
      <form onSubmit={start} className="flex items-end gap-3">
        <div className="flex-1">
          <Field label="Image" hint="Exemples : nginx:1.27, postgres:17-alpine, ghcr.io/org/app:2.1. Sans tag, « latest » est utilisé.">
            <Input value={image} onChange={(e) => setImage(e.target.value)} required autoFocus placeholder="nginx:1.27-alpine" />
          </Field>
        </div>
        <Button type="submit" variant="primary" loading={running} className="mb-6">
          <Download className="size-4" /> Pull
        </Button>
      </form>
      {sock.error && <ErrorBox error={sock.error} />}
      {result && (
        <p className="mb-3 flex items-center gap-2 text-sm text-emerald-300">
          <CheckCircle2 className="size-4" /> {result.status ?? 'Image téléchargée'} : <code>{(result as { image?: string }).image}</code>
        </p>
      )}
      {(layers.size > 0 || log.length > 0) && (
        <div className="max-h-80 space-y-2 overflow-y-auto rounded-lg border border-line bg-bg p-3">
          {[...layers.values()].map((l) => {
            const pct = l.total ? Math.min(100, ((l.current ?? 0) / l.total) * 100) : /complete|exists/i.test(l.status ?? '') ? 100 : 0;
            return (
              <div key={l.id} className="text-xs">
                <div className="flex justify-between font-mono text-slate-400">
                  <span>{l.id}</span>
                  <span>
                    {l.status}
                    {l.total ? ` · ${bytes(l.current ?? 0)} / ${bytes(l.total)}` : ''}
                  </span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded bg-line">
                  <div className="h-full rounded bg-accent transition-all" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
          {log.slice(-4).map((line, i) => (
            <p key={i} className="font-mono text-xs text-muted">
              {line}
            </p>
          ))}
        </div>
      )}
    </Modal>
  );
}

/* ---------------------------------------------------------------- detail */

function ImageDetailModal({ serverId, image, onClose }: { serverId: string; image: ImageSummary | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['image', serverId, image?.id],
    queryFn: () => api.get<{ image: ImageDetail }>(`/servers/${serverId}/images/${encodeURIComponent(image!.id)}`).then((r) => r.image),
    enabled: image !== null,
  });
  const d = q.data;
  return (
    <Modal open={image !== null} onClose={onClose} title={image?.tags[0] ?? shortId(image?.id ?? '')} wide>
      {q.isLoading || !d ? (
        <Spinner />
      ) : (
        <div className="space-y-5 text-sm">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
            {[
              ['ID', <span className="font-mono text-xs">{shortId(d.id)}</span>],
              ['Taille', bytes(d.size)],
              ['Créée', dateTime(d.created)],
              ['Plateforme', `${d.os}/${d.architecture}`],
              [
                'Commande',
                <span className="font-mono text-xs">{[...(d.config.entrypoint ?? []), ...(d.config.cmd ?? [])].join(' ') || '–'}</span>,
              ],
              ['Ports exposés', d.config.exposedPorts.join(', ') || '–'],
              ['Utilisateur', d.config.user || 'root'],
              ['Répertoire', d.config.workingDir || '/'],
            ].map(([k, v], idx) => (
              <div key={idx} className="flex justify-between gap-3 border-b border-line/60 pb-1.5">
                <dt className="text-muted">{k}</dt>
                <dd className="truncate text-right text-slate-200">{v}</dd>
              </div>
            ))}
          </dl>
          <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">Couches ({d.layers.length})</h3>
            <div className="max-h-72 overflow-y-auto rounded-lg border border-line">
              {d.layers.map((l, i) => (
                <div key={i} className="flex gap-3 border-b border-line/60 px-3 py-1.5 last:border-0">
                  <span className="w-20 shrink-0 text-right font-mono text-xs tabular-nums text-slate-400">{bytes(l.size)}</span>
                  <span className="truncate font-mono text-xs text-slate-300" title={l.createdBy}>
                    {l.createdBy.replace(/^\/bin\/sh -c (#\(nop\) )?/, '')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
