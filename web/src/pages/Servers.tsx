import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Server as ServerIcon } from 'lucide-react';
import { api, type Server } from '../lib/api';
import { useAuth } from '../lib/auth';
import { relativeTime } from '../lib/format';
import { Badge, Button, Empty, ErrorBox, Modal, PageHeader, Spinner, StatusDot } from '../components/ui';
import { ServerForm } from '../components/ServerForm';

const STATUS_LABEL = { online: 'En ligne', offline: 'Hors ligne', unknown: 'Inconnu' } as const;
const STATUS_TONE = { online: 'green', offline: 'red', unknown: 'slate' } as const;

export function Servers() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: ['servers'],
    queryFn: () => api.get<{ servers: Server[] }>('/servers').then((r) => r.servers),
    refetchInterval: 30_000,
  });

  return (
    <>
      <PageHeader
        title="Serveurs"
        subtitle="Moteurs Docker distants accessibles par l’API en TLS"
        actions={
          can('server:manage') && (
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus className="size-4" /> Ajouter un serveur
            </Button>
          )
        }
      />
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} />
      {q.data && q.data.length === 0 && (
        <Empty icon={<ServerIcon className="size-8" />} title="Aucun serveur">
          {can('server:manage')
            ? 'Ajoutez un premier moteur Docker avec ses certificats client TLS.'
            : 'Aucun serveur ne vous est encore attribué. Contactez un administrateur.'}
        </Empty>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {q.data?.map((s) => (
          <Link
            key={s.id}
            to={`/servers/${s.id}`}
            className="group rounded-xl border border-line bg-panel p-5 transition-colors hover:border-sky-500/40 hover:bg-panel-2"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <StatusDot status={s.status} />
                  <h3 className="truncate font-semibold text-slate-100">{s.name}</h3>
                </div>
                <p className="mt-1 truncate font-mono text-xs text-muted">{s.kind === 'local' ? 'socket local' : `${s.host}:${s.port}`}</p>
              </div>
              <Badge tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>
            </div>
            {s.description && <p className="mt-3 line-clamp-2 text-sm text-slate-400">{s.description}</p>}
            <div className="mt-4 flex items-center justify-between text-xs text-muted">
              <span>{s.engineVersion ? `Docker ${s.engineVersion}` : '–'}</span>
              <span>vu {relativeTime(s.lastSeenAt)}</span>
            </div>
            {s.status === 'offline' && s.lastError && <p className="mt-2 truncate text-xs text-rose-300/80">{s.lastError}</p>}
          </Link>
        ))}
      </div>

      <Modal open={adding} onClose={() => setAdding(false)} title="Ajouter un serveur Docker" wide>
        <ServerForm
          onDone={(s) => {
            setAdding(false);
            navigate(`/servers/${s.id}`);
          }}
        />
      </Modal>
    </>
  );
}
