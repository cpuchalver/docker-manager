import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { api, type Server } from '../lib/api';
import { Button, ErrorBox, Field, Input, Textarea } from './ui';

interface Props {
  server?: Server;
  onDone: (server: Server) => void;
}

/** Create or edit a Docker engine endpoint. TLS fields are write-only. */
export function ServerForm({ server, onDone }: Props) {
  const qc = useQueryClient();
  const [name, setName] = useState(server?.name ?? '');
  const [description, setDescription] = useState(server?.description ?? '');
  const [host, setHost] = useState(server?.host ?? '');
  const [port, setPort] = useState(String(server?.port ?? 2376));
  const [ca, setCa] = useState('');
  const [cert, setCert] = useState('');
  const [key, setKey] = useState('');
  const [verify, setVerify] = useState(true);
  const [kind, setKind] = useState<'tls' | 'local'>(server?.kind ?? 'tls');
  const editing = Boolean(server);
  const caps = useQuery({
    queryKey: ['servers', 'capabilities'],
    queryFn: () => api.get<{ localSocket: boolean }>('/servers/capabilities'),
    enabled: !editing,
  });
  const tlsProvided = Boolean(ca || cert || key);

  const mutation = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = { name, description, verify };
      if (!editing) payload.kind = kind;
      if (kind === 'tls') {
        payload.host = host;
        payload.port = Number(port);
        if (!editing || tlsProvided) payload.tls = { ca, cert, key };
      }
      const r = editing
        ? await api.patch<{ server: Server }>(`/servers/${server!.id}`, payload)
        : await api.post<{ server: Server }>('/servers', payload);
      return r.server;
    },
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: ['servers'] });
      qc.invalidateQueries({ queryKey: ['server', s.id] });
      onDone(s);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate();
  };

  const pemFile = (setter: (v: string) => void) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setter(await f.text());
  };

  const pem = (label: string, file: string, value: string, setter: (v: string) => void, placeholder: string) => (
    <Field
      label={label}
      hint={
        <span className="flex items-center gap-2">
          Collez le contenu PEM ou
          <label className="cursor-pointer text-sky-400 hover:underline">
            choisissez {file}
            <input type="file" accept=".pem,.crt,.key" className="hidden" onChange={pemFile(setter)} />
          </label>
        </span>
      }
    >
      <Textarea
        rows={3}
        value={value}
        onChange={(e) => setter(e.target.value)}
        placeholder={placeholder}
        required={!editing}
        spellCheck={false}
      />
    </Field>
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      {!editing && caps.data?.localSocket && (
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-bg p-1">
          {(
            [
              ['tls', 'Distant (API TLS)'],
              ['local', 'Local (socket monté)'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={clsx('rounded-md py-1.5 text-sm', kind === k ? 'bg-panel-2 text-slate-100' : 'text-muted hover:text-slate-200')}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Field label="Nom">
          <Input value={name} onChange={(e) => setName(e.target.value)} required placeholder="prod-01" />
        </Field>
        <Field label="Description">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Facultatif" />
        </Field>
      </div>
      {kind === 'tls' && (
        <>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Hôte">
              <Input value={host} onChange={(e) => setHost(e.target.value)} required placeholder="docker.example.com" />
            </Field>
            <Field label="Port TLS">
              <Input type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} required />
            </Field>
          </div>

          <div className="space-y-3 rounded-lg border border-line bg-bg/40 p-4">
            <p className="text-xs text-muted">
              {editing
                ? 'Les certificats enregistrés ne sont jamais réaffichés. Remplissez les trois champs uniquement pour les remplacer.'
                : "Certificats client mTLS de l'API Docker (dockerd --tlsverify). Ils sont chiffrés en base."}
            </p>
            {pem('Certificat de l’autorité (CA)', 'ca.pem', ca, setCa, '-----BEGIN CERTIFICATE-----')}
            {pem('Certificat client', 'cert.pem', cert, setCert, '-----BEGIN CERTIFICATE-----')}
            {pem('Clé privée client', 'key.pem', key, setKey, '-----BEGIN PRIVATE KEY-----')}
          </div>
        </>
      )}
      {kind === 'local' && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Le moteur Docker de l’hôte qui exécute Docker Manager, via le socket monté dans le conteneur. Quiconque a les droits d’opérateur
          sur ce serveur contrôle de fait l’hôte : attribuez-le avec prudence.
        </p>
      )}

      <label className="flex items-center gap-2 text-sm text-slate-300">
        <input type="checkbox" checked={verify} onChange={(e) => setVerify(e.target.checked)} className="accent-sky-500" />
        Vérifier la connexion avant d’enregistrer
      </label>

      <ErrorBox error={mutation.error} />
      <div className="flex justify-end gap-2">
        <Button type="submit" variant="primary" loading={mutation.isPending}>
          {editing ? 'Enregistrer' : 'Ajouter le serveur'}
        </Button>
      </div>
    </form>
  );
}
