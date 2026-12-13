import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import { api } from '../../lib/api';
import { Button, Card, ErrorBox, Field, Input } from '../../components/ui';
import { CodeEditor } from '../../components/CodeEditor';

export const EXAMPLE_COMPOSE = `services:
  web:
    image: nginx:1.27-alpine
    ports:
      - "8080:80"
    restart: unless-stopped
`;

interface Props {
  serverId: string;
  /** Existing stack name; when absent the form asks for one. */
  name?: string;
  initialCompose: string;
  initialEnv: string;
  submitting?: boolean;
  error?: unknown;
  onSubmit: (v: { name: string; compose: string; env: string; deploy: boolean }) => void;
}

/** Compose + .env editor with server-side validation (docker compose config). */
export function StackForm({ serverId, name: fixedName, initialCompose, initialEnv, submitting, error, onSubmit }: Props) {
  const [name, setName] = useState(fixedName ?? '');
  const [compose, setCompose] = useState(initialCompose);
  const [env, setEnv] = useState(initialEnv);
  const validate = useMutation({
    mutationFn: () =>
      api.post<{ ok: boolean; output: string }>(`/servers/${serverId}/stacks/${encodeURIComponent(name || 'draft')}/validate`, {
        compose,
        env,
      }),
  });
  const dirty = compose !== initialCompose || env !== initialEnv || (!fixedName && name !== '');

  return (
    <div className="space-y-4">
      {!fixedName && (
        <Card>
          <Field
            label="Nom de la stack"
            hint="Nom du projet Compose : minuscules, chiffres, « - » et « _ ». Il préfixe les conteneurs, réseaux et volumes."
          >
            <Input
              value={name}
              onChange={(e) => setName(e.target.value.toLowerCase())}
              placeholder="boutique"
              pattern="[a-z0-9][a-z0-9_\-]*"
              required
              autoFocus
              className="w-80"
            />
          </Field>
        </Card>
      )}
      <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
        <Card title="docker-compose.yml">
          <CodeEditor value={compose} onChange={setCompose} rows={26} ariaLabel="Fichier compose" />
        </Card>
        <div className="space-y-4">
          <Card title="Variables (.env)">
            <CodeEditor
              value={env}
              onChange={setEnv}
              rows={8}
              ariaLabel="Variables d’environnement"
              placeholder={'POSTGRES_PASSWORD=...\nTAG=1.4.2'}
            />
            <p className="mt-2 text-xs text-muted">
              Chiffrées en base, utilisables dans le fichier avec {'${NOM}'}. Visibles uniquement par les opérateurs et administrateurs.
            </p>
          </Card>
          <Card title="Bon à savoir">
            <ul className="list-disc space-y-1.5 pl-4 text-xs text-slate-400">
              <li>
                Les chemins de bind mount (« ./data:/data ») sont résolus sur le serveur Docker, pas ici : utilisez des chemins absolus ou
                des volumes nommés.
              </li>
              <li>« build: » et « env_file: » ne sont pas pris en charge : publiez vos images dans un registre.</li>
              <li>Le déploiement exécute « docker compose up -d --remove-orphans ».</li>
            </ul>
          </Card>
        </div>
      </div>

      {validate.data && (
        <Card>
          <p className={`mb-2 flex items-center gap-2 text-sm ${validate.data.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
            {validate.data.ok ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}
            {validate.data.ok ? 'Fichier valide. Configuration résolue :' : 'Fichier invalide :'}
          </p>
          <pre className="max-h-72 overflow-auto rounded-lg bg-[#070a10] p-3 font-mono text-[12px] leading-5 text-slate-300">
            {validate.data.output}
          </pre>
        </Card>
      )}
      <ErrorBox error={validate.error ?? error} />

      <div className="flex justify-end gap-2">
        <Button onClick={() => validate.mutate()} loading={validate.isPending}>
          <ShieldCheck className="size-4" /> Valider
        </Button>
        <Button onClick={() => onSubmit({ name, compose, env, deploy: false })} loading={submitting} disabled={!dirty || !name}>
          Enregistrer
        </Button>
        <Button variant="primary" onClick={() => onSubmit({ name, compose, env, deploy: true })} loading={submitting} disabled={!name}>
          Enregistrer et déployer
        </Button>
      </div>
    </div>
  );
}
