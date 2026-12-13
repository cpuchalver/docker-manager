import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, type Role, type Server, type User } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS, relativeTime } from '../lib/format';
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Table, Td } from '../components/ui';

const ROLE_HELP: Record<Role, string> = {
  admin: 'Tous les droits, y compris serveurs, utilisateurs, suppressions et journal.',
  operator: 'Lecture, démarrage et arrêt des conteneurs, pull d’images, déploiement de stacks.',
  viewer: 'Lecture seule : état, logs, métriques.',
};
const ROLE_TONE = { admin: 'blue', operator: 'amber', viewer: 'slate' } as const;

function UserForm({ user, servers, onDone }: { user?: User; servers: Server[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState(user?.email ?? '');
  const [name, setName] = useState(user?.name ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'viewer');
  const [password, setPassword] = useState('');
  const [isActive, setIsActive] = useState(user?.isActive ?? true);
  const [serverIds, setServerIds] = useState<string[]>(user?.serverIds ?? []);

  const save = useMutation({
    mutationFn: () => {
      if (user) {
        const body: Record<string, unknown> = { name, role, isActive, serverIds };
        if (password) body.password = password;
        return api.patch(`/users/${user.id}`, body);
      }
      return api.post('/users', { email, name, role, password, serverIds });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      onDone();
    },
  });

  const toggle = (id: string) => setServerIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="E-mail">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={Boolean(user)} />
        </Field>
        <Field label="Nom">
          <Input value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
      </div>
      <Field label="Rôle" hint={ROLE_HELP[role]}>
        <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={user ? 'Nouveau mot de passe' : 'Mot de passe'} hint="12 caractères minimum">
        <Input
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required={!user}
          minLength={12}
          placeholder={user ? 'Laisser vide pour ne pas changer' : ''}
        />
      </Field>
      {role !== 'admin' && (
        <Field label="Serveurs accessibles" hint="Les administrateurs voient tous les serveurs.">
          <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-line bg-bg p-2">
            {servers.length === 0 && <p className="p-1 text-xs text-muted">Aucun serveur enregistré.</p>}
            {servers.map((s) => (
              <label key={s.id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-white/5">
                <input type="checkbox" className="accent-sky-500" checked={serverIds.includes(s.id)} onChange={() => toggle(s.id)} />
                {s.name}
              </label>
            ))}
          </div>
        </Field>
      )}
      {user && (
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" className="accent-sky-500" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
          Compte actif
        </label>
      )}
      <ErrorBox error={save.error} />
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={save.isPending}>
          {user ? 'Enregistrer' : 'Créer l’utilisateur'}
        </Button>
      </div>
    </form>
  );
}

export function Users() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [deleting, setDeleting] = useState<User | null>(null);
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<{ users: User[] }>('/users').then((r) => r.users) });
  const servers = useQuery({ queryKey: ['servers'], queryFn: () => api.get<{ servers: Server[] }>('/servers').then((r) => r.servers) });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/users/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      setDeleting(null);
    },
  });
  const serverName = (id: string) => servers.data?.find((s) => s.id === id)?.name ?? '?';

  return (
    <>
      <PageHeader
        title="Utilisateurs"
        subtitle="Comptes, rôles et serveurs attribués"
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Plus className="size-4" /> Nouvel utilisateur
          </Button>
        }
      />
      <Card>
        {users.isLoading ? (
          <Spinner />
        ) : (
          <Table head={['Utilisateur', 'Rôle', 'Serveurs', 'Dernière connexion', '']}>
            {users.data?.map((u) => (
              <tr key={u.id} className={u.isActive ? '' : 'opacity-50'}>
                <Td>
                  <p className="font-medium text-slate-100">{u.name}</p>
                  <p className="text-xs text-muted">{u.email}</p>
                </Td>
                <Td>
                  <Badge tone={ROLE_TONE[u.role]}>{ROLE_LABELS[u.role]}</Badge> {!u.isActive && <Badge tone="red">Désactivé</Badge>}
                </Td>
                <Td className="text-xs text-slate-400">
                  {u.role === 'admin' ? 'Tous' : u.serverIds.map(serverName).join(', ') || 'Aucun'}
                </Td>
                <Td className="text-xs text-muted">{relativeTime(u.lastLoginAt)}</Td>
                <Td className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(u)} aria-label="Modifier">
                    <Pencil className="size-3.5" />
                  </Button>
                  {u.id !== me?.id && (
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(u)} aria-label="Supprimer">
                      <Trash2 className="size-3.5 text-rose-400" />
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Nouvel utilisateur' : 'Modifier l’utilisateur'}
      >
        {editing !== null && (
          <UserForm user={editing === 'new' ? undefined : editing} servers={servers.data ?? []} onDone={() => setEditing(null)} />
        )}
      </Modal>
      <Modal open={deleting !== null} onClose={() => setDeleting(null)} title="Supprimer l’utilisateur">
        <p className="text-sm text-slate-300">
          Supprimer définitivement <strong>{deleting?.email}</strong> ? Pour suspendre l’accès sans perdre l’historique, désactivez plutôt
          le compte.
        </p>
        <ErrorBox error={remove.error} />
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={() => setDeleting(null)}>Annuler</Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}>
            Supprimer
          </Button>
        </div>
      </Modal>
    </>
  );
}
