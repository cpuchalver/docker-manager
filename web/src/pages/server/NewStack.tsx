import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useServer } from './ServerLayout';
import { EXAMPLE_COMPOSE, StackForm } from './StackEditor';

export function NewStack() {
  const s = useServer();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: async (v: { name: string; compose: string; env: string; deploy: boolean }) => {
      await api.post(`/servers/${s.id}/stacks`, { name: v.name, compose: v.compose, env: v.env });
      const op = v.deploy ? await api.post<{ operationId: string }>(`/servers/${s.id}/stacks/${v.name}/deploy`) : null;
      return { name: v.name, op: op?.operationId };
    },
    onSuccess: ({ name, op }) => {
      qc.invalidateQueries({ queryKey: ['stacks', s.id] });
      navigate(`/servers/${s.id}/stacks/${name}${op ? `?op=${op}` : ''}`);
    },
  });
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Link to={`/servers/${s.id}/stacks`} className="rounded p-1 text-muted hover:bg-white/5 hover:text-slate-200" aria-label="Retour">
          <ChevronLeft className="size-5" />
        </Link>
        <h2 className="text-lg font-semibold text-slate-50">Nouvelle stack</h2>
      </div>
      <StackForm
        serverId={s.id}
        initialCompose={EXAMPLE_COMPOSE}
        initialEnv=""
        submitting={create.isPending}
        error={create.error}
        onSubmit={(v) => create.mutate(v)}
      />
    </div>
  );
}
