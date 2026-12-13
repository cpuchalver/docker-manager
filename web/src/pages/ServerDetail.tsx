import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Cpu, HardDrive, Layers, MemoryStick, Pencil, Plug, Trash2 } from 'lucide-react';
import { api, type EngineInfo, type Server } from '../lib/api';
import { useAuth } from '../lib/auth';
import { bytes, relativeTime } from '../lib/format';
import { Badge, Button, Card, ErrorBox, Modal, PageHeader, Spinner, StatusDot } from '../components/ui';
import { ServerForm } from '../components/ServerForm';

function Stat({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="flex items-center gap-2 text-xs text-muted">
        {icon}
        {label}
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-50">{value}</p>
      {sub && <p className="mt-1 text-xs text-muted">{sub}</p>}
    </div>
  );
}

export function ServerDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const server = useQuery({
    queryKey: ['server', id],
    queryFn: () => api.get<{ server: Server }>(`/servers/${id}`).then((r) => r.server),
  });
  const info = useQuery({
    queryKey: ['server', id, 'info'],
    queryFn: () => api.get<{ info: EngineInfo }>(`/servers/${id}/info`).then((r) => r.info),
    refetchInterval: 15_000,
    retry: false,
  });
  const test = useMutation({
    mutationFn: () => api.post<{ status: string; latencyMs: number; error?: string }>(`/servers/${id}/test`),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['server', id] });
      qc.invalidateQueries({ queryKey: ['servers'] });
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/servers/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['servers'] });
      navigate('/servers');
    },
  });

  if (server.isLoading) return <Spinner />;
  if (server.error) return <ErrorBox error={server.error} />;
  const s = server.data!;
  const i = info.data;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <StatusDot status={s.status} /> {s.name}
          </span>
        }
        subtitle={
          <span className="font-mono">
            {s.kind === 'local' ? 'socket Docker local' : `tcp+tls://${s.host}:${s.port}`}
            {s.description && <span className="ml-3 font-sans">{s.description}</span>}
          </span>
        }
        actions={
          <>
            <Button onClick={() => test.mutate()} loading={test.isPending}>
              <Plug className="size-4" /> Tester
            </Button>
            {can('server:manage') && (
              <>
                <Button onClick={() => setEditing(true)}>
                  <Pencil className="size-4" /> Modifier
                </Button>
                <Button variant="ghost" onClick={() => setConfirmDelete(true)} aria-label="Supprimer">
                  <Trash2 className="size-4 text-rose-400" />
                </Button>
              </>
            )}
          </>
        }
      />

      {test.data && (
        <div className="mb-4">
          {test.data.status === 'online' ? (
            <Badge tone="green">Connexion OK en {test.data.latencyMs} ms</Badge>
          ) : (
            <ErrorBox error={`Injoignable : ${test.data.error}`} />
          )}
        </div>
      )}

      {info.error ? (
        <ErrorBox error={`Impossible de joindre le moteur Docker : ${(info.error as Error).message}`} />
      ) : !i ? (
        <Spinner />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              icon={<Activity className="size-4" />}
              label="Conteneurs"
              value={i.containers}
              sub={`${i.containersRunning} actifs · ${i.containersStopped} arrêtés · ${i.containersPaused} en pause`}
            />
            <Stat icon={<Layers className="size-4" />} label="Images" value={i.images} sub={`Stockage ${i.storageDriver}`} />
            <Stat icon={<Cpu className="size-4" />} label="Processeurs" value={i.cpus} sub={i.architecture} />
            <Stat icon={<MemoryStick className="size-4" />} label="Mémoire" value={bytes(i.memTotal)} />
          </div>
          <Card title="Moteur">
            <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
              {[
                ['Nom d’hôte', i.name],
                ['Version Docker', i.serverVersion],
                ['Système', i.operatingSystem],
                ['Noyau', i.kernelVersion],
                ['Swarm', i.swarm],
                ['Dernier contact', relativeTime(s.lastSeenAt)],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 border-b border-line/60 pb-2">
                  <dt className="text-muted">{k}</dt>
                  <dd className="truncate text-right text-slate-200">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <div className="flex items-center gap-2 text-xs text-muted">
            <HardDrive className="size-3.5" /> Conteneurs, logs, métriques, images, volumes et stacks arrivent dans les prochaines étapes.
          </div>
        </div>
      )}

      <Modal open={editing} onClose={() => setEditing(false)} title={`Modifier ${s.name}`} wide>
        <ServerForm server={s} onDone={() => setEditing(false)} />
      </Modal>
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Supprimer le serveur">
        <p className="text-sm text-slate-300">
          Retirer <strong>{s.name}</strong> de Docker Manager ? Les conteneurs du serveur ne sont pas touchés, seuls la connexion et ses
          certificats sont supprimés.
        </p>
        <ErrorBox error={remove.error} />
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={() => setConfirmDelete(false)}>Annuler</Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            Supprimer
          </Button>
        </div>
      </Modal>
    </>
  );
}
