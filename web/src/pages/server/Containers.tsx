import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Boxes, Search } from 'lucide-react';
import { api, type ContainerSummary, type ServerMetrics } from '../../lib/api';
import { bytes, percent } from '../../lib/format';
import { Card, Empty, ErrorBox, Input, Spinner, Table, Td } from '../../components/ui';
import { SegTabs } from '../../components/Tabs';
import { ContainerState } from '../../components/ContainerState';
import { ContainerActions } from '../../components/ContainerActions';
import { useServer } from './ServerLayout';

type Filter = 'all' | 'running' | 'stopped';

export function Containers() {
  const s = useServer();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const list = useQuery({
    queryKey: ['containers', s.id],
    queryFn: () => api.get<{ containers: ContainerSummary[] }>(`/servers/${s.id}/containers`).then((r) => r.containers),
    refetchInterval: 10_000,
  });
  const metrics = useQuery({
    queryKey: ['server', s.id, 'metrics'],
    queryFn: () => api.get<ServerMetrics>(`/servers/${s.id}/metrics`),
    refetchInterval: 15_000,
  });
  const live = useMemo(() => new Map(metrics.data?.containers.map((c) => [c.id, c])), [metrics.data]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list.data ?? [])
      .filter((c) => (filter === 'running' ? c.state === 'running' : filter === 'stopped' ? c.state !== 'running' : true))
      .filter((c) => !needle || [c.name, c.image, c.composeProject ?? ''].some((v) => v.toLowerCase().includes(needle)))
      .sort((a, b) => (a.composeProject ?? '~').localeCompare(b.composeProject ?? '~') || a.name.localeCompare(b.name));
  }, [list.data, q, filter]);

  const counts = useMemo(() => {
    const all = list.data ?? [];
    const running = all.filter((c) => c.state === 'running').length;
    return { all: all.length, running, stopped: all.length - running };
  }, [list.data]);

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-slate-500" />
          <Input placeholder="Nom, image ou projet…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        <SegTabs<Filter>
          value={filter}
          onChange={setFilter}
          items={[
            ['all', `Tous (${counts.all})`],
            ['running', `Actifs (${counts.running})`],
            ['stopped', `Arrêtés (${counts.stopped})`],
          ]}
        />
      </div>
      <ErrorBox error={list.error} />
      {list.isLoading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty icon={<Boxes className="size-8" />} title="Aucun conteneur" />
      ) : (
        <Table head={['Nom', 'État', 'Image', 'Projet', 'Ports', 'CPU', 'Mémoire', '']}>
          {rows.map((c) => {
            const m = live.get(c.id);
            return (
              <tr
                key={c.id}
                onClick={() => navigate(`/servers/${s.id}/containers/${c.id}`)}
                className="cursor-pointer hover:bg-white/[0.03]"
              >
                <Td>
                  <p className="font-medium text-slate-100">{c.name}</p>
                  <p className="text-xs text-muted">{c.status}</p>
                </Td>
                <Td>
                  <ContainerState state={c.state} />
                </Td>
                <Td className="max-w-56 truncate font-mono text-xs text-slate-300">
                  <span title={c.image}>{c.image}</span>
                </Td>
                <Td className="text-xs text-slate-400">{c.composeProject ?? '–'}</Td>
                <Td className="font-mono text-xs text-slate-400">
                  {c.ports
                    .filter((p) => p.public)
                    .map((p) => `${p.public}→${p.private}`)
                    .filter((v, i, a) => a.indexOf(v) === i)
                    .join(', ') || '–'}
                </Td>
                <Td className="tabular-nums text-xs">{m ? percent(m.cpuPercent) : '–'}</Td>
                <Td className="tabular-nums text-xs">{m ? bytes(m.memUsage) : '–'}</Td>
                <Td>
                  <ContainerActions serverId={s.id} containerId={c.id} name={c.name} state={c.state} />
                </Td>
              </tr>
            );
          })}
        </Table>
      )}
    </Card>
  );
}
