import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Activity, Cpu, Layers, MemoryStick } from 'lucide-react';
import { api, type EngineInfo, type ServerMetrics, type ServerSample } from '../../lib/api';
import { bytes, percent, rateBytes } from '../../lib/format';
import { Card, ErrorBox, Spinner, Table, Td } from '../../components/ui';
import { SERIES_COLORS, TimeSeriesChart } from '../../components/TimeSeriesChart';
import { useServer } from './ServerLayout';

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

const cpuSeries = [{ key: 'cpu', label: 'CPU', color: SERIES_COLORS[0] }];
const memSeries = [{ key: 'mem', label: 'Mémoire', color: SERIES_COLORS[0] }];
const sampleValue = (d: ServerSample, k: string) => (k === 'cpu' ? d.cpu : d.mem);

export function Overview() {
  const s = useServer();
  const info = useQuery({
    queryKey: ['server', s.id, 'info'],
    queryFn: () => api.get<{ info: EngineInfo }>(`/servers/${s.id}/info`).then((r) => r.info),
    refetchInterval: 30_000,
    retry: false,
  });
  const metrics = useQuery({
    queryKey: ['server', s.id, 'metrics'],
    queryFn: () => api.get<ServerMetrics>(`/servers/${s.id}/metrics`),
    refetchInterval: 15_000,
  });

  if (info.error) return <ErrorBox error={`Impossible de joindre le moteur Docker : ${(info.error as Error).message}`} />;
  if (!info.data) return <Spinner />;
  const i = info.data;
  const m = metrics.data;
  const last = m?.samples[m.samples.length - 1];
  const top = [...(m?.containers ?? [])].sort((a, b) => b.cpuPercent - a.cpuPercent).slice(0, 8);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          icon={<Activity className="size-4" />}
          label="Conteneurs"
          value={`${i.containersRunning} / ${i.containers}`}
          sub={`actifs · ${i.containersStopped} arrêtés · ${i.containersPaused} en pause`}
        />
        <Stat
          icon={<Cpu className="size-4" />}
          label="CPU conteneurs"
          value={last ? percent(last.cpu) : '–'}
          sub={`de ${i.cpus} cœurs (${i.architecture})`}
        />
        <Stat
          icon={<MemoryStick className="size-4" />}
          label="Mémoire conteneurs"
          value={last ? bytes(last.mem) : '–'}
          sub={`sur ${bytes(i.memTotal)}${last ? ` · ${percent((last.mem / i.memTotal) * 100)}` : ''}`}
        />
        <Stat icon={<Layers className="size-4" />} label="Images" value={i.images} sub={`Stockage ${i.storageDriver}`} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="CPU des conteneurs, % de l’hôte (1 h)">
          <TimeSeriesChart
            data={m?.samples ?? []}
            series={cpuSeries}
            value={sampleValue}
            format={(v) => percent(v, 0)}
            minMax={5}
            windowMs={3_600_000}
            ariaLabel="CPU des conteneurs sur la dernière heure"
          />
        </Card>
        <Card title="Mémoire des conteneurs (1 h)">
          <TimeSeriesChart
            data={m?.samples ?? []}
            series={memSeries}
            value={sampleValue}
            format={(v) => bytes(v, 0)}
            minMax={64 * 1024 * 1024}
            windowMs={3_600_000}
            ariaLabel="Mémoire des conteneurs sur la dernière heure"
          />
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Conteneurs les plus actifs" className="lg:col-span-2">
          {top.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">{m ? 'Aucun conteneur actif.' : 'Collecte en cours…'}</p>
          ) : (
            <Table head={['Conteneur', 'CPU', 'Mémoire', 'Réseau ↓ / ↑']}>
              {top.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <Link to={`/servers/${s.id}/containers/${c.id}`} className="font-medium text-slate-100 hover:text-sky-300">
                      {c.name}
                    </Link>
                  </Td>
                  <Td className="tabular-nums">{percent(c.cpuPercent)}</Td>
                  <Td className="tabular-nums">{bytes(c.memUsage)}</Td>
                  <Td className="tabular-nums text-xs text-slate-400">
                    {rateBytes(c.netRxRate)} / {rateBytes(c.netTxRate)}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card title="Moteur">
          <dl className="space-y-2.5 text-sm">
            {[
              ['Nom d’hôte', i.name],
              ['Version', i.serverVersion],
              ['Système', i.operatingSystem],
              ['Noyau', i.kernelVersion],
              ['Swarm', i.swarm],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b border-line/60 pb-2">
                <dt className="text-muted">{k}</dt>
                <dd className="truncate text-right text-slate-200" title={v}>
                  {v}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </div>
  );
}
