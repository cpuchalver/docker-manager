import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Layers3, Plus } from 'lucide-react';
import { api, type StackSummary } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { relativeTime } from '../../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Spinner, Table, Td } from '../../components/ui';
import { useServer } from './ServerLayout';

export const OP_STATUS = {
  never: ['slate', 'Jamais déployée'],
  running: ['blue', 'En cours'],
  success: ['green', 'OK'],
  failed: ['red', 'Échec'],
} as const;

export const ACTION_LABELS: Record<string, string> = {
  deploy: 'Déploiement',
  pull: 'Pull',
  start: 'Démarrage',
  stop: 'Arrêt',
  restart: 'Redémarrage',
  down: 'Suppression',
};

export function Stacks() {
  const s = useServer();
  const { can } = useAuth();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['stacks', s.id],
    queryFn: () => api.get<{ stacks: StackSummary[] }>(`/servers/${s.id}/stacks`).then((r) => r.stacks),
    refetchInterval: 10_000,
  });

  return (
    <Card
      title="Stacks Compose"
      actions={
        can('stack:deploy') && (
          <Link to="new">
            <Button variant="primary">
              <Plus className="size-4" /> Nouvelle stack
            </Button>
          </Link>
        )
      }
    >
      <ErrorBox error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : q.data?.length === 0 ? (
        <Empty icon={<Layers3 className="size-8" />} title="Aucune stack">
          Créez une stack à partir d’un fichier docker-compose : Docker Manager la déploie sur ce serveur et garde l’historique de chaque
          version.
        </Empty>
      ) : (
        <Table head={['Stack', 'Services', 'Conteneurs', 'Dernière opération', '']}>
          {q.data?.map((st) => (
            <tr key={st.name} className="cursor-pointer hover:bg-white/[0.03]" onClick={() => navigate(st.name)}>
              <Td>
                <p className="font-medium text-slate-100">{st.name}</p>
                {!st.managed && <p className="text-xs text-muted">déployée hors Docker Manager</p>}
              </Td>
              <Td className="max-w-64 truncate text-xs text-slate-400">{st.services.join(', ') || '–'}</Td>
              <Td>
                <Badge tone={st.total === 0 ? 'slate' : st.running === st.total ? 'green' : st.running === 0 ? 'red' : 'amber'}>
                  {st.running} / {st.total} actifs
                </Badge>
              </Td>
              <Td className="text-xs">
                {st.managed && st.lastStatus ? (
                  <span className="flex items-center gap-2">
                    <Badge tone={OP_STATUS[st.lastStatus][0]}>{OP_STATUS[st.lastStatus][1]}</Badge>
                    <span className="text-muted">
                      {st.lastAction ? (ACTION_LABELS[st.lastAction] ?? st.lastAction) : ''}{' '}
                      {st.lastOperationAt ? relativeTime(st.lastOperationAt) : ''}
                    </span>
                  </span>
                ) : (
                  <Badge tone="slate">Externe</Badge>
                )}
              </Td>
              <Td />
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
