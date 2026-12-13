import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowDownToLine, ChevronLeft, Download, Eraser, FileText, Info, LineChart, Search } from 'lucide-react';
import { api, type ContainerDetail as Detail, type ContainerSample, type LiveStats, type LogLine } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { bytes, dateTime, percent, rateBytes, shortId } from '../../lib/format';
import { useSocket } from '../../lib/useSocket';
import { Badge, Button, Card, ErrorBox, Input, Select, Spinner } from '../../components/ui';
import { SegTabs } from '../../components/Tabs';
import { ContainerState } from '../../components/ContainerState';
import { ContainerActions } from '../../components/ContainerActions';
import { SERIES_COLORS, TimeSeriesChart } from '../../components/TimeSeriesChart';
import { useServer } from './ServerLayout';

type Tab = 'logs' | 'metrics' | 'inspect';

export function ContainerDetail() {
  const s = useServer();
  const { cid } = useParams<{ cid: string }>();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('logs');
  const q = useQuery({
    queryKey: ['container', s.id, cid],
    queryFn: () => api.get<{ container: Detail }>(`/servers/${s.id}/containers/${cid}`).then((r) => r.container),
    refetchInterval: 10_000,
  });

  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const c = q.data!;
  const state = c.state.Status as Parameters<typeof ContainerState>[0]['state'];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to={`/servers/${s.id}/containers`}
            className="rounded p-1 text-muted hover:bg-white/5 hover:text-slate-200"
            aria-label="Retour"
          >
            <ChevronLeft className="size-5" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-slate-50">{c.name}</h2>
              <ContainerState state={state} />
              {c.healthcheck && (
                <Badge tone={c.healthcheck.Status === 'healthy' ? 'green' : c.healthcheck.Status === 'unhealthy' ? 'red' : 'amber'}>
                  {c.healthcheck.Status}
                </Badge>
              )}
            </div>
            <p className="font-mono text-xs text-muted">
              {shortId(c.id)} · {c.image}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <SegTabs<Tab>
            value={tab}
            onChange={setTab}
            items={[
              [
                'logs',
                <span key="l" className="flex items-center gap-1.5">
                  <FileText className="size-3.5" /> Logs
                </span>,
              ],
              [
                'metrics',
                <span key="m" className="flex items-center gap-1.5">
                  <LineChart className="size-3.5" /> Métriques
                </span>,
              ],
              [
                'inspect',
                <span key="i" className="flex items-center gap-1.5">
                  <Info className="size-3.5" /> Détails
                </span>,
              ],
            ]}
          />
          <ContainerActions
            serverId={s.id}
            containerId={c.id}
            name={c.name}
            state={state}
            size="md"
            onRemoved={() => navigate(`/servers/${s.id}/containers`)}
          />
        </div>
      </div>

      {tab === 'logs' && <Logs serverId={s.id} cid={c.id} name={c.name} running={c.state.Running} />}
      {tab === 'metrics' && <Metrics serverId={s.id} cid={c.id} running={c.state.Running} memLimit={c.memoryLimit} />}
      {tab === 'inspect' && <Inspect c={c} />}
    </div>
  );
}

/* ----------------------------------------------------------------- Logs */

const MAX_LINES = 5000;

function Logs({ serverId, cid, name, running }: { serverId: string; cid: string; name: string; running: boolean }) {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [tail, setTail] = useState('500');
  const [filter, setFilter] = useState('');
  const [streams, setStreams] = useState<'all' | 'stdout' | 'stderr'>('all');
  const [showTs, setShowTs] = useState(true);
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  // Reset buffer whenever the stream is re-opened.
  const path = `/servers/${serverId}/containers/${cid}/logs/stream?tail=${tail}`;
  useEffect(() => setLines([]), [path]);
  const onMessage = useCallback((m: { lines: LogLine[] }) => {
    setLines((prev) => {
      const next = prev.concat(m.lines);
      return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
    });
  }, []);
  const sock = useSocket(path, onMessage);

  const visible = useMemo(() => {
    const needle = filter.toLowerCase();
    return lines.filter((l) => (streams === 'all' || l.stream === streams) && (!needle || l.text.toLowerCase().includes(needle)));
  }, [lines, filter, streams]);

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [visible, follow]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (atBottom !== follow) setFollow(atBottom);
  };

  const download = () => {
    const text = lines.map((l) => `${l.ts ?? ''} ${l.stream === 'stderr' ? '[err] ' : ''}${l.text}`).join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${name}-${new Date().toISOString()}.log` });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-slate-500" />
          <Input placeholder="Filtrer les lignes…" value={filter} onChange={(e) => setFilter(e.target.value)} className="pl-9" />
        </div>
        <SegTabs
          value={streams}
          onChange={setStreams}
          items={[
            ['all', 'Tout'],
            ['stdout', 'stdout'],
            ['stderr', 'stderr'],
          ]}
        />
        <Select value={tail} onChange={(e) => setTail(e.target.value)} className="w-40" aria-label="Historique">
          {['100', '500', '2000', '5000'].map((t) => (
            <option key={t} value={t}>
              {t} dernières lignes
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-xs text-slate-400">
          <input type="checkbox" className="accent-sky-500" checked={showTs} onChange={(e) => setShowTs(e.target.checked)} /> Horodatage
        </label>
        <div className="ml-auto flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-xs text-muted">
            <span
              className={clsx(
                'size-2 rounded-full',
                sock.state === 'open' ? 'bg-emerald-400' : sock.state === 'connecting' ? 'bg-amber-400' : 'bg-slate-500',
              )}
            />
            {sock.state === 'open' ? (running ? 'En direct' : 'Connecté') : sock.state === 'connecting' ? 'Connexion…' : 'Terminé'}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setLines([])} title="Vider l’affichage">
            <Eraser className="size-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={download} title="Télécharger">
            <Download className="size-3.5" />
          </Button>
        </div>
      </div>
      {sock.error && <ErrorBox error={sock.error} />}
      <div className="relative">
        <div
          ref={box}
          onScroll={onScroll}
          className="h-[60vh] overflow-auto rounded-lg border border-line bg-[#070a10] p-3 font-mono text-[12px] leading-5"
        >
          {visible.length === 0 && <p className="text-slate-600">{sock.state === 'connecting' ? 'Connexion…' : 'Aucune ligne.'}</p>}
          {visible.map((l, i) => (
            <div key={i} className={clsx('whitespace-pre-wrap break-all', l.stream === 'stderr' ? 'text-rose-300' : 'text-slate-300')}>
              {showTs && l.ts && <span className="mr-3 text-slate-600 select-none">{l.ts.slice(0, 23).replace('T', ' ')}</span>}
              {l.text}
            </div>
          ))}
        </div>
        {!follow && (
          <Button
            size="sm"
            variant="primary"
            className="absolute right-4 bottom-4 shadow-lg"
            onClick={() => {
              setFollow(true);
              if (box.current) box.current.scrollTop = box.current.scrollHeight;
            }}
          >
            <ArrowDownToLine className="size-3.5" /> Suivre
          </Button>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        {visible.length} ligne{visible.length > 1 ? 's' : ''} affichée{visible.length > 1 ? 's' : ''} · tampon limité à {MAX_LINES}
      </p>
    </Card>
  );
}

/* -------------------------------------------------------------- Metrics */

type LivePoint = LiveStats & { blkReadRate: number; blkWriteRate: number };
const LIVE_WINDOW = 2 * 60_000;

function Metrics({ serverId, cid, running, memLimit }: { serverId: string; cid: string; running: boolean; memLimit: number }) {
  const [range, setRange] = useState<'live' | 'hour'>('live');
  const [live, setLive] = useState<LivePoint[]>([]);
  const onMessage = useCallback((p: LivePoint) => {
    setLive((prev) => {
      const cutoff = Date.now() - LIVE_WINDOW;
      const next = prev.concat({ ...p, t: Date.now() });
      while (next.length && next[0].t < cutoff) next.shift();
      return next;
    });
  }, []);
  useSocket(`/servers/${serverId}/containers/${cid}/stats/stream`, onMessage, running && range === 'live');
  const history = useQuery({
    queryKey: ['container', serverId, cid, 'metrics'],
    queryFn: () => api.get<{ samples: ContainerSample[] }>(`/servers/${serverId}/containers/${cid}/metrics`),
    refetchInterval: 15_000,
    enabled: range === 'hour',
  });

  if (!running)
    return (
      <Card>
        <p className="py-8 text-center text-sm text-muted">Le conteneur est arrêté : aucune métrique en direct.</p>
      </Card>
    );

  const cur = live[live.length - 1];
  type P = { t: number; cpu: number; mem: number; netRx: number; netTx: number };
  const data: P[] =
    range === 'live'
      ? live.map((p) => ({ t: p.t, cpu: p.cpuPercent, mem: p.memUsage, netRx: p.netRxRate, netTx: p.netTxRate }))
      : (history.data?.samples ?? []);
  const windowMs = range === 'live' ? LIVE_WINDOW : 3_600_000;
  const v = (d: P, k: string) => d[k as keyof P];
  const limit = cur?.memLimit || memLimit;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SegTabs
          value={range}
          onChange={setRange}
          items={[
            ['live', 'Direct (2 min)'],
            ['hour', 'Dernière heure'],
          ]}
        />
      </div>
      {cur && (
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ['CPU', percent(cur.cpuPercent), `${cur.onlineCpus} cœurs visibles`],
            ['Mémoire', bytes(cur.memUsage), limit ? `limite ${bytes(limit)}` : undefined],
            ['Réseau ↓', rateBytes(cur.netRxRate), undefined],
            ['Réseau ↑', rateBytes(cur.netTxRate), undefined],
            ['Disque lu / écrit', `${bytes(cur.blkReadRate)}/s`, `${bytes(cur.blkWriteRate)}/s écrits`],
            ['Processus', String(cur.pids), undefined],
          ].map(([k, val, sub]) => (
            <div key={k} className="rounded-xl border border-line bg-panel p-4">
              <p className="text-xs text-muted">{k}</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-slate-50">{val}</p>
              {sub && <p className="text-xs text-muted">{sub}</p>}
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="CPU (% d’un cœur)">
          <TimeSeriesChart
            data={data}
            series={[{ key: 'cpu', label: 'CPU', color: SERIES_COLORS[0] }]}
            value={v}
            format={(x) => percent(x, 0)}
            minMax={5}
            windowMs={windowMs}
            ariaLabel="CPU du conteneur"
          />
        </Card>
        <Card title="Mémoire">
          <TimeSeriesChart
            data={data}
            series={[{ key: 'mem', label: 'Mémoire', color: SERIES_COLORS[0] }]}
            value={v}
            format={(x) => bytes(x, 0)}
            minMax={16 * 1024 * 1024}
            windowMs={windowMs}
            ariaLabel="Mémoire du conteneur"
          />
        </Card>
        <Card title="Réseau" className="lg:col-span-2">
          <TimeSeriesChart
            data={data}
            series={[
              { key: 'netRx', label: 'Reçu', color: SERIES_COLORS[0] },
              { key: 'netTx', label: 'Émis', color: SERIES_COLORS[1] },
            ]}
            value={v}
            format={(x) => rateBytes(x)}
            minMax={1024}
            windowMs={windowMs}
            area={false}
            ariaLabel="Débit réseau du conteneur"
          />
        </Card>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- Inspect */

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[180px_1fr] gap-4 border-b border-line/60 py-2 text-sm">
      <dt className="text-muted">{k}</dt>
      <dd className="min-w-0 break-words text-slate-200">{children}</dd>
    </div>
  );
}

function Inspect({ c }: { c: Detail }) {
  const { user } = useAuth();
  const cmd = [...(Array.isArray(c.entrypoint) ? c.entrypoint : c.entrypoint ? [c.entrypoint] : []), ...(c.cmd ?? [])].join(' ');
  const ports = Object.entries(c.ports ?? {}).flatMap(([k, v]) => (v ?? []).map((b) => `${b.HostIp || '0.0.0.0'}:${b.HostPort} → ${k}`));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Configuration">
        <dl>
          <Row k="Image">
            <span className="font-mono text-xs">{c.image}</span>
          </Row>
          <Row k="Commande">
            <span className="font-mono text-xs">{cmd || '–'}</span>
          </Row>
          <Row k="Répertoire">{c.workingDir || '/'}</Row>
          <Row k="Créé">{dateTime(c.created)}</Row>
          <Row k="Démarré">{c.state.Running ? dateTime(c.state.StartedAt) : '–'}</Row>
          {!c.state.Running && (
            <Row k="Code de sortie">
              {c.state.ExitCode}
              {c.state.OOMKilled && ' (OOM)'}
            </Row>
          )}
          <Row k="Redémarrages">{c.restartCount}</Row>
          <Row k="Politique">{c.restartPolicy?.Name || 'no'}</Row>
          <Row k="Limite mémoire">{c.memoryLimit ? bytes(c.memoryLimit) : 'aucune'}</Row>
          <Row k="Limite CPU">{c.nanoCpus ? `${c.nanoCpus / 1e9} cœur(s)` : 'aucune'}</Row>
        </dl>
      </Card>
      <Card title="Réseau et stockage">
        <dl>
          <Row k="Ports">
            {ports.length
              ? ports.map((p) => (
                  <div key={p} className="font-mono text-xs">
                    {p}
                  </div>
                ))
              : '–'}
          </Row>
          {Object.entries(c.networks).map(([n, v]) => (
            <Row key={n} k={`Réseau ${n}`}>
              <span className="font-mono text-xs">{v.ip || '–'}</span>
            </Row>
          ))}
          <Row k="Montages">
            {c.mounts.length
              ? c.mounts.map((m) => (
                  <div key={m.Destination} className="font-mono text-xs">
                    {m.Name ?? m.Source} → {m.Destination} {m.RW ? '' : '(ro)'}
                  </div>
                ))
              : '–'}
          </Row>
        </dl>
      </Card>
      <Card title="Variables d’environnement">
        {c.env ? (
          <pre className="max-h-80 overflow-auto font-mono text-xs leading-5 text-slate-300">{c.env.join('\n')}</pre>
        ) : (
          <p className="text-sm text-muted">
            {user?.role === 'admin' ? 'Aucune.' : 'Réservé aux administrateurs (peuvent contenir des secrets).'}
          </p>
        )}
      </Card>
      <Card title="Labels">
        <pre className="max-h-80 overflow-auto font-mono text-xs leading-5 text-slate-300">
          {Object.entries(c.labels ?? {})
            .map(([k, v]) => `${k}=${v}`)
            .join('\n') || '–'}
        </pre>
      </Card>
    </div>
  );
}
