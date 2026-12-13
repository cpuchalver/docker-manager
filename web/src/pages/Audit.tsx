import { useInfiniteQuery } from '@tanstack/react-query';
import { api, type AuditEntry } from '../lib/api';
import { dateTime } from '../lib/format';
import { Button, Card, ErrorBox, PageHeader, Spinner, Table, Td } from '../components/ui';

const PAGE = 100;

export function Audit() {
  const q = useInfiniteQuery({
    queryKey: ['audit'],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      api.get<{ entries: AuditEntry[] }>(`/audit?limit=${PAGE}${pageParam ? `&before=${pageParam}` : ''}`).then((r) => r.entries),
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1].id : undefined),
  });
  const entries = q.data?.pages.flat() ?? [];

  return (
    <>
      <PageHeader
        title="Journal d’audit"
        subtitle="Toutes les actions sensibles : connexions, changements de droits, opérations sur les serveurs"
      />
      <ErrorBox error={q.error} />
      <Card>
        {q.isLoading ? (
          <Spinner />
        ) : (
          <Table head={['Date', 'Utilisateur', 'Action', 'Serveur', 'Cible', 'IP']}>
            {entries.map((e) => (
              <tr key={e.id}>
                <Td className="whitespace-nowrap text-xs text-muted">{dateTime(e.at)}</Td>
                <Td className="text-xs">{e.userEmail ?? '–'}</Td>
                <Td>
                  <code className={`text-xs ${e.action.endsWith('failed') ? 'text-rose-300' : 'text-sky-300'}`}>{e.action}</code>
                </Td>
                <Td className="text-xs">{e.serverName ?? '–'}</Td>
                <Td className="max-w-xs truncate text-xs text-slate-400">
                  <span title={JSON.stringify(e.details)}>{e.target ?? '–'}</span>
                </Td>
                <Td className="font-mono text-xs text-muted">{e.ip}</Td>
              </tr>
            ))}
          </Table>
        )}
        {q.hasNextPage && (
          <div className="mt-4 flex justify-center">
            <Button onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
              Plus ancien
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
