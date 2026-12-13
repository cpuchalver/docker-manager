import { useState } from 'react';
import { Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Database, Gauge, Layers, Layers3, Pencil, Plug, Trash2 } from 'lucide-react';
import { api, type Server } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, ErrorBox, Modal, PageHeader, Spinner, StatusDot } from '../../components/ui';
import { ServerForm } from '../../components/ServerForm';
import { Tabs } from '../../components/Tabs';

export function useServer() {
  return useOutletContext<Server>();
}

export function ServerLayout() {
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
            {s.engineVersion && <span className="ml-3 font-sans">Docker {s.engineVersion}</span>}
            {s.description && <span className="ml-3 font-sans">· {s.description}</span>}
          </span>
        }
        actions={
          <>
            {test.data &&
              (test.data.status === 'online' ? (
                <Badge tone="green">OK en {test.data.latencyMs} ms</Badge>
              ) : (
                <Badge tone="red">Injoignable</Badge>
              ))}
            <Button onClick={() => test.mutate()} loading={test.isPending}>
              <Plug className="size-4" /> Tester
            </Button>
            {can('server:manage') && (
              <>
                <Button onClick={() => setEditing(true)}>
                  <Pencil className="size-4" /> Modifier
                </Button>
                <Button variant="ghost" onClick={() => setConfirmDelete(true)} aria-label="Supprimer le serveur">
                  <Trash2 className="size-4 text-rose-400" />
                </Button>
              </>
            )}
          </>
        }
      />
      {test.data?.status === 'offline' && (
        <div className="mb-4">
          <ErrorBox error={test.data.error} />
        </div>
      )}

      <Tabs
        items={[
          {
            to: `/servers/${id}`,
            end: true,
            label: (
              <>
                <Gauge className="size-4" /> Vue d’ensemble
              </>
            ),
          },
          {
            to: `/servers/${id}/containers`,
            label: (
              <>
                <Boxes className="size-4" /> Conteneurs
              </>
            ),
          },
          {
            to: `/servers/${id}/stacks`,
            label: (
              <>
                <Layers3 className="size-4" /> Stacks
              </>
            ),
          },
          {
            to: `/servers/${id}/images`,
            label: (
              <>
                <Layers className="size-4" /> Images
              </>
            ),
          },
          {
            to: `/servers/${id}/volumes`,
            label: (
              <>
                <Database className="size-4" /> Volumes et réseaux
              </>
            ),
          },
        ]}
      />
      <Outlet context={s} />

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
