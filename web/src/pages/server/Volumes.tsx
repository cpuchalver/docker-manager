import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Database, Eraser, Network, Plus, Search, Trash2 } from 'lucide-react';
import { api, type DiskUsage, type NetworkSummary, type VolumeSummary } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { bytes, dateTime } from '../../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, Spinner, Table, Td } from '../../components/ui';
import { ConfirmModal } from '../../components/ConfirmModal';
import { useServer } from './ServerLayout';

export function Volumes() {
  const s = useServer();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<VolumeSummary | null>(null);
  const [pruning, setPruning] = useState(false);
  const list = useQuery({
    queryKey: ['volumes', s.id],
    queryFn: () => api.get<{ volumes: VolumeSummary[] }>(`/servers/${s.id}/volumes`).then((r) => r.volumes),
  });
  const df = useQuery({
    queryKey: ['disk-usage', s.id],
    queryFn: () => api.get<DiskUsage>(`/servers/${s.id}/disk-usage`),
    staleTime: 30_000,
  });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['volumes', s.id] });
    qc.invalidateQueries({ queryKey: ['disk-usage', s.id] });
  };
  const remove = useMutation({
    mutationFn: (name: string) => api.del(`/servers/${s.id}/volumes/${encodeURIComponent(name)}`),
    onSuccess: () => {
      setRemoving(null);
      invalidate();
    },
  });
  const prune = useMutation({
    mutationFn: () => api.post<{ deleted: number; spaceReclaimed: number }>(`/servers/${s.id}/volumes/prune`, { all: true }),
    onSuccess: () => {
      setPruning(false);
      invalidate();
    },
  });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list.data ?? [])
      .filter((v) => !needle || v.name.toLowerCase().includes(needle) || (v.composeProject ?? '').toLowerCase().includes(needle))
      .sort((a, b) => Number(a.anonymous) - Number(b.anonymous) || a.name.localeCompare(b.name));
  }, [list.data, q]);
  const unused = list.data?.filter((v) => v.containers.length === 0) ?? [];
  const size = (name: string) => df.data?.volumes.sizes[name];

  return (
    <div className="space-y-6">
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative w-72">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-slate-500" />
            <Input placeholder="Nom ou projet…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
          <span className="text-xs text-muted">{df.data ? `${bytes(df.data.volumes.total)} au total` : ''}</span>
          <div className="ml-auto flex gap-2">
            {can('volume:delete') && (
              <Button onClick={() => setPruning(true)} disabled={unused.length === 0}>
                <Eraser className="size-4" /> Supprimer les inutilisés ({unused.length})
              </Button>
            )}
            {can('volume:create') && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus className="size-4" /> Nouveau volume
              </Button>
            )}
          </div>
        </div>
        {prune.data && (
          <p className="mb-3 flex items-center gap-2 text-sm text-emerald-300">
            <CheckCircle2 className="size-4" /> {prune.data.deleted} volume(s) supprimé(s), {bytes(prune.data.spaceReclaimed)} libérés.
          </p>
        )}
        <ErrorBox error={list.error} />
        {list.isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <Empty icon={<Database className="size-8" />} title="Aucun volume" />
        ) : (
          <Table head={['Nom', 'Pilote', 'Projet', 'Taille', 'Utilisé par', 'Créé', '']}>
            {rows.map((v) => (
              <tr key={v.name}>
                <Td className="max-w-72">
                  <p className="truncate font-mono text-xs text-slate-100" title={v.name}>
                    {v.anonymous ? v.name.slice(0, 16) + '…' : v.name}
                  </p>
                  {v.anonymous && <Badge tone="slate">anonyme</Badge>}
                </Td>
                <Td className="text-xs">{v.driver}</Td>
                <Td className="text-xs text-slate-400">{v.composeProject ?? '–'}</Td>
                <Td className="tabular-nums text-xs">{size(v.name) === undefined ? '…' : size(v.name)! < 0 ? '–' : bytes(size(v.name))}</Td>
                <Td className="text-xs">
                  {v.containers.length ? (
                    <span className="text-slate-300">{v.containers.join(', ')}</span>
                  ) : (
                    <Badge tone="amber">inutilisé</Badge>
                  )}
                </Td>
                <Td className="text-xs text-muted">{dateTime(v.created)}</Td>
                <Td className="text-right">
                  {can('volume:delete') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Supprimer"
                      onClick={() => {
                        remove.reset();
                        setRemoving(v);
                      }}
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

      <Networks serverId={s.id} />

      <CreateVolumeModal open={creating} serverId={s.id} onClose={() => setCreating(false)} onDone={invalidate} />
      <ConfirmModal
        open={removing !== null}
        title="Supprimer le volume"
        loading={remove.isPending}
        error={remove.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.name)}
      >
        <p>
          Supprimer <strong className="font-mono">{removing?.name}</strong> et <strong>toutes ses données</strong> ? Cette action est
          irréversible.
        </p>
        {removing?.containers.length ? (
          <p className="text-amber-200">
            Il est monté par {removing.containers.join(', ')} : Docker refusera tant que ces conteneurs existent.
          </p>
        ) : null}
      </ConfirmModal>
      <ConfirmModal
        open={pruning}
        title="Supprimer les volumes inutilisés"
        loading={prune.isPending}
        error={prune.error}
        onClose={() => setPruning(false)}
        onConfirm={() => prune.mutate()}
      >
        <p>Supprime définitivement les {unused.length} volumes qu’aucun conteneur n’utilise, nommés ou anonymes, avec leurs données :</p>
        <p className="max-h-32 overflow-y-auto font-mono text-xs text-slate-400">{unused.map((v) => v.name).join(', ')}</p>
      </ConfirmModal>
    </div>
  );
}

function CreateVolumeModal({
  open,
  serverId,
  onClose,
  onDone,
}: {
  open: boolean;
  serverId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState('');
  const [driver, setDriver] = useState('local');
  const create = useMutation({
    mutationFn: () => api.post(`/servers/${serverId}/volumes`, { name, driver }),
    onSuccess: () => {
      onDone();
      setName('');
      onClose();
    },
  });
  return (
    <Modal open={open} onClose={onClose} title="Nouveau volume">
      <form
        className="space-y-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Nom" hint="Lettres, chiffres, « _ », « . » et « - ».">
          <Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]*" />
        </Field>
        <Field label="Pilote">
          <Input value={driver} onChange={(e) => setDriver(e.target.value)} required />
        </Field>
        <ErrorBox error={create.error} />
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={create.isPending}>
            Créer
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Networks({ serverId }: { serverId: string }) {
  const q = useQuery({
    queryKey: ['networks', serverId],
    queryFn: () => api.get<{ networks: NetworkSummary[] }>(`/servers/${serverId}/networks`).then((r) => r.networks),
  });
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Network className="size-4" /> Réseaux
        </span>
      }
    >
      {q.isLoading ? (
        <Spinner />
      ) : (
        <Table head={['Nom', 'Pilote', 'Portée', 'Sous-réseaux', 'Projet']}>
          {q.data?.map((n) => (
            <tr key={n.id}>
              <Td className="font-mono text-xs text-slate-100">
                {n.name} {n.internal && <Badge tone="slate">interne</Badge>}
              </Td>
              <Td className="text-xs">{n.driver}</Td>
              <Td className="text-xs">{n.scope}</Td>
              <Td className="font-mono text-xs text-slate-400">{n.subnets.join(', ') || '–'}</Td>
              <Td className="text-xs text-slate-400">{n.composeProject ?? '–'}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
