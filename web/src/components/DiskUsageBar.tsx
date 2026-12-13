import { useQuery } from '@tanstack/react-query';
import { api, type DiskUsage } from '../lib/api';
import { bytes } from '../lib/format';

/** `docker system df` summary as four stat tiles. */
export function DiskUsageTiles({ serverId }: { serverId: string }) {
  const q = useQuery({
    queryKey: ['disk-usage', serverId],
    queryFn: () => api.get<DiskUsage>(`/servers/${serverId}/disk-usage`),
    staleTime: 30_000,
  });
  const d = q.data;
  const tiles: [string, number | undefined, number | undefined][] = [
    ['Images', d?.images.total, d?.images.count],
    ['Conteneurs (couches RW)', d?.containers.total, d?.containers.count],
    ['Volumes', d?.volumes.total, d?.volumes.count],
    ['Cache de build', d?.buildCache.total, d?.buildCache.count],
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map(([label, size, count]) => (
        <div key={label} className="rounded-xl border border-line bg-panel p-4">
          <p className="text-xs text-muted">{label}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-slate-50">{q.isLoading ? '…' : bytes(size)}</p>
          <p className="text-xs text-muted">
            {count ?? '–'} élément{(count ?? 0) > 1 ? 's' : ''}
          </p>
        </div>
      ))}
    </div>
  );
}
