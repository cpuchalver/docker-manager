import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS } from '../lib/format';
import { Badge, Button, Card, ErrorBox, Field, Input, PageHeader } from '../components/ui';

export function Account() {
  const { user } = useAuth();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  const change = useMutation({
    mutationFn: () => {
      if (newPassword !== confirm) throw new Error('Les deux mots de passe ne correspondent pas');
      return api.post('/auth/password', { currentPassword, newPassword });
    },
    onSuccess: () => {
      setCurrent('');
      setNew('');
      setConfirm('');
    },
  });

  return (
    <>
      <PageHeader title="Mon compte" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Profil">
          <dl className="space-y-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted">Nom</dt>
              <dd>{user?.name}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">E-mail</dt>
              <dd>{user?.email}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Rôle</dt>
              <dd>{user && <Badge tone="blue">{ROLE_LABELS[user.role]}</Badge>}</dd>
            </div>
          </dl>
        </Card>
        <Card title="Changer de mot de passe">
          <form
            className="space-y-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              change.mutate();
            }}
          >
            <Field label="Mot de passe actuel">
              <Input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrent(e.target.value)}
                required
              />
            </Field>
            <Field label="Nouveau mot de passe" hint="12 caractères minimum. Vos autres sessions seront déconnectées.">
              <Input
                type="password"
                autoComplete="new-password"
                minLength={12}
                value={newPassword}
                onChange={(e) => setNew(e.target.value)}
                required
              />
            </Field>
            <Field label="Confirmation">
              <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            </Field>
            <ErrorBox error={change.error} />
            {change.isSuccess && <p className="text-sm text-emerald-300">Mot de passe modifié.</p>}
            <Button type="submit" variant="primary" loading={change.isPending}>
              Mettre à jour
            </Button>
          </form>
        </Card>
      </div>
    </>
  );
}
