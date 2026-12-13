import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  Download,
  FileCode,
  History,
  Play,
  RotateCcw,
  RotateCw,
  Rocket,
  Server as ServerIcon,
  Square,
  Trash2,
} from 'lucide-react';
import { api, type StackDetail as Detail, type StackOperation } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dateTime, relativeTime } from '../../lib/format';
import { Badge, Button, Card, ErrorBox, Modal, Spinner, Table, Td } from '../../components/ui';
import { SegTabs } from '../../components/Tabs';
import { ContainerState } from '../../components/ContainerState';
import { ContainerActions } from '../../components/ContainerActions';
import { OperationLog } from '../../components/OperationLog';
import { ConfirmModal } from '../../components/ConfirmModal';
import { CodeEditor } from '../../components/CodeEditor';
import { useServer } from './ServerLayout';
import { StackForm } from './StackEditor';
import { ACTION_LABELS, OP_STATUS } from './Stacks';

type Tab = 'services' | 'definition' | 'history';

export function StackDetail() {
  const s = useServer();
  const { name } = useParams<{ name: string }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('services');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteVolumes, setDeleteVolumes] = useState(false);
  const [viewOp, setViewOp] = useState<StackOperation | null>(null);
  const activeOp = params.get('op');
  const setActiveOp = (id: string | null) => setParams(id ? { op: id } : {}, { replace: true });

  const q = useQuery({
    queryKey: ['stack', s.id, name],
    queryFn: () => api.get<{ stack: Detail }>(`/servers/${s.id}/stacks/${name}`).then((r) => r.stack),
    refetchInterval: activeOp ? 3_000 : 10_000,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['stack', s.id, name] });
    qc.invalidateQueries({ queryKey: ['stacks', s.id] });
  };
  const run = useMutation({
    mutationFn: (action: string) => api.post<{ operationId: string }>(`/servers/${s.id}/stacks/${name}/${action}`),
    onSuccess: (r) => {
      setActiveOp(r.operationId);
      refresh();
    },
  });
  const save = useMutation({
    mutationFn: async (v: { compose: string; env: string; deploy: boolean }) => {
      await api.put(`/servers/${s.id}/stacks/${name}`, { compose: v.compose, env: v.env });
      return v.deploy ? (await api.post<{ operationId: string }>(`/servers/${s.id}/stacks/${name}/deploy`)).operationId : null;
    },
    onSuccess: (op) => {
      if (op) {
        setActiveOp(op);
        setTab('services');
      }
      refresh();
    },
  });
  const rollback = useMutation({
    mutationFn: (opId: string) => api.post<{ operationId: string }>(`/servers/${s.id}/stacks/${name}/operations/${opId}/redeploy`),
    onSuccess: (r) => {
      setViewOp(null);
      setActiveOp(r.operationId);
      setTab('services');
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del<{ operationId: string }>(`/servers/${s.id}/stacks/${name}?volumes=${deleteVolumes}`),
    onSuccess: (r) => {
      setConfirmDelete(false);
      setActiveOp(r!.operationId);
    },
  });

  if (q.isLoading) return <Spinner />;
  if (q.error) {
    // A finished deletion makes the stack disappear: go back to the list.
    if (activeOp) navigate(`/servers/${s.id}/stacks`);
    return <ErrorBox error={q.error} />;
  }
  const st = q.data!;
  const operate = can('stack:deploy') && st.managed;
  const busy = st.busy || run.isPending;
  const running = st.containers.filter((c) => c.state === 'running').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to={`/servers/${s.id}/stacks`} className="rounded p-1 text-muted hover:bg-white/5 hover:text-slate-200" aria-label="Retour">
            <ChevronLeft className="size-5" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-slate-50">{st.name}</h2>
              {st.managed && st.lastStatus ? (
                <Badge tone={OP_STATUS[st.lastStatus][0]}>{OP_STATUS[st.lastStatus][1]}</Badge>
              ) : (
                <Badge tone="slate">Externe</Badge>
              )}
              <Badge tone={running === st.containers.length && running > 0 ? 'green' : running === 0 ? 'slate' : 'amber'}>
                {running} / {st.containers.length} actifs
              </Badge>
            </div>
            <p className="text-xs text-muted">
              {st.managed ? `Modifiée ${relativeTime(st.updatedAt)}` : 'Déployée hors Docker Manager : lecture seule.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {operate && (
            <>
              <Button
                variant="primary"
                loading={run.variables === 'deploy' && run.isPending}
                disabled={busy}
                onClick={() => run.mutate('deploy')}
              >
                <Rocket className="size-4" /> Déployer
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => run.mutate('pull')} title="Télécharger les dernières images">
                <Download className="size-4" /> Pull
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => run.mutate('restart')}>
                <RotateCw className="size-4 text-sky-400" /> Redémarrer
              </Button>
              {running > 0 ? (
                <Button variant="ghost" disabled={busy} onClick={() => run.mutate('stop')}>
                  <Square className="size-4 text-amber-400" /> Arrêter
                </Button>
              ) : (
                <Button variant="ghost" disabled={busy || st.containers.length === 0} onClick={() => run.mutate('start')}>
                  <Play className="size-4 text-emerald-400" /> Démarrer
                </Button>
              )}
            </>
          )}
          {can('stack:delete') && st.managed && (
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmDelete(true)} aria-label="Supprimer la stack">
              <Trash2 className="size-4 text-rose-400" />
            </Button>
          )}
        </div>
      </div>
      <ErrorBox error={run.error ?? remove.error ?? rollback.error} />

      {activeOp && (
        <Card
          title={st.busy ? "Opération en cours" : "Dernière opération"}
          actions={
            <Button size="sm" variant="ghost" onClick={() => setActiveOp(null)}>
              Masquer
            </Button>
          }
        >
          <OperationLog serverId={s.id} stack={st.name} opId={activeOp} onEnd={refresh} />
        </Card>
      )}

      <SegTabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          [
            'services',
            <span key="s" className="flex items-center gap-1.5">
              <ServerIcon className="size-3.5" /> Services
            </span>,
          ],
          ...(st.managed
            ? ([
                [
                  'definition',
                  <span key="d" className="flex items-center gap-1.5">
                    <FileCode className="size-3.5" /> Définition
                  </span>,
                ],
                [
                  'history',
                  <span key="h" className="flex items-center gap-1.5">
                    <History className="size-3.5" /> Historique
                  </span>,
                ],
              ] as [Tab, React.ReactNode][])
            : []),
        ]}
      />

      {tab === 'services' && (
        <Card>
          {st.containers.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">Aucun conteneur : la stack n’est pas déployée.</p>
          ) : (
            <Table head={['Service', 'Conteneur', 'État', 'Image', 'Ports', '']}>
              {st.containers.map((c) => (
                <tr key={c.id}>
                  <Td className="font-medium text-slate-100">{c.composeService ?? '–'}</Td>
                  <Td>
                    <Link to={`/servers/${s.id}/containers/${c.id}`} className="text-sky-300 hover:underline">
                      {c.name}
                    </Link>
                    <p className="text-xs text-muted">{c.status}</p>
                  </Td>
                  <Td>
                    <ContainerState state={c.state} />
                  </Td>
                  <Td className="font-mono text-xs text-slate-300">{c.image}</Td>
                  <Td className="font-mono text-xs text-slate-400">
                    {[...new Set(c.ports.filter((p) => p.public).map((p) => `${p.public}→${p.private}`))].join(', ') || '–'}
                  </Td>
                  <Td>
                    <ContainerActions serverId={s.id} containerId={c.id} name={c.name} state={c.state} />
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'definition' &&
        st.compose !== null &&
        (can('stack:deploy') ? (
          <StackForm
            key={st.updatedAt}
            serverId={s.id}
            name={st.name}
            initialCompose={st.compose}
            initialEnv={st.env ?? ''}
            submitting={save.isPending}
            error={save.error}
            onSubmit={(v) => save.mutate(v)}
          />
        ) : (
          <Card title="docker-compose.yml">
            <CodeEditor value={st.compose} readOnly rows={24} ariaLabel="Fichier compose" />
          </Card>
        ))}

      {tab === 'history' && (
        <Card>
          <Table head={['Date', 'Opération', 'Résultat', 'Par', 'Durée', '']}>
            {st.operations.map((o) => (
              <tr key={o.id} className="cursor-pointer hover:bg-white/[0.03]" onClick={() => setViewOp(o)}>
                <Td className="text-xs text-slate-300">{dateTime(o.startedAt)}</Td>
                <Td>{ACTION_LABELS[o.action] ?? o.action}</Td>
                <Td>
                  <Badge tone={OP_STATUS[o.status][0]}>{OP_STATUS[o.status][1]}</Badge>
                </Td>
                <Td className="text-xs text-slate-400">{o.userEmail ?? '–'}</Td>
                <Td className="text-xs tabular-nums text-muted">
                  {o.finishedAt ? `${Math.max(0, Math.round((Date.parse(o.finishedAt) - Date.parse(o.startedAt)) / 1000))} s` : '…'}
                </Td>
                <Td className="text-right text-xs text-sky-300">Voir</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      <OperationModal
        serverId={s.id}
        stack={st.name}
        op={viewOp}
        canRollback={operate && !busy}
        rolling={rollback.isPending}
        onRollback={(id) => rollback.mutate(id)}
        onClose={() => setViewOp(null)}
      />
      <ConfirmModal
        open={confirmDelete}
        title="Supprimer la stack"
        loading={remove.isPending}
        error={remove.error}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => remove.mutate()}
      >
        <p>
          Exécute <code>docker compose down</code> sur <strong>{st.name}</strong> (conteneurs et réseaux supprimés), puis retire la
          définition et son historique de Docker Manager.
        </p>
        <label className="flex items-center gap-2 text-rose-200">
          <input type="checkbox" className="accent-rose-500" checked={deleteVolumes} onChange={(e) => setDeleteVolumes(e.target.checked)} />
          Supprimer aussi les volumes de la stack et leurs données
        </label>
      </ConfirmModal>
    </div>
  );
}

function OperationModal({
  serverId,
  stack,
  op,
  canRollback,
  rolling,
  onRollback,
  onClose,
}: {
  serverId: string;
  stack: string;
  op: StackOperation | null;
  canRollback: boolean;
  rolling: boolean;
  onRollback: (id: string) => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<'output' | 'compose'>('output');
  const q = useQuery({
    queryKey: ['stack-op', serverId, stack, op?.id],
    queryFn: () =>
      api.get<{ operation: StackOperation }>(`/servers/${serverId}/stacks/${stack}/operations/${op!.id}`).then((r) => r.operation),
    enabled: op !== null,
  });
  const d = q.data;
  return (
    <Modal
      open={op !== null}
      onClose={onClose}
      title={op ? `${ACTION_LABELS[op.action] ?? op.action} du ${dateTime(op.startedAt)}` : ''}
      wide
    >
      {!d ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <SegTabs
              value={view}
              onChange={setView}
              items={[
                ['output', 'Sortie'],
                ['compose', 'Fichier déployé'],
              ]}
            />
            {canRollback && d.action === 'deploy' && d.status === 'success' && (
              <Button size="sm" loading={rolling} onClick={() => onRollback(d.id)}>
                <RotateCcw className="size-3.5" /> Redéployer cette version
              </Button>
            )}
          </div>
          {view === 'output' ? (
            <pre className="max-h-[60vh] overflow-auto rounded-lg bg-[#070a10] p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap text-slate-300">
              {d.output || '(vide)'}
            </pre>
          ) : (
            <CodeEditor value={d.compose ?? ''} readOnly rows={20} ariaLabel="Fichier déployé" />
          )}
        </div>
      )}
    </Modal>
  );
}
