import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Boxes } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, ErrorBox, Field, Input } from '../components/ui';

export function Login() {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const setup = useQuery({
    queryKey: ['setup'],
    queryFn: () => api.get<{ needsSetup: boolean }>('/setup/status'),
    staleTime: Infinity,
  });
  const firstRun = setup.data?.needsSetup === true;
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  const from = (location.state as { from?: string } | null)?.from ?? '/servers';
  if (user) return <Navigate to={from} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      if (firstRun) {
        if (password !== confirm) throw new Error('Les deux mots de passe ne correspondent pas');
        await api.post('/setup', { email, name, password });
      } else {
        await api.post('/auth/login', { email, password });
      }
      await refresh();
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-[radial-gradient(ellipse_at_top,rgba(14,165,233,0.12),transparent_60%)] p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3">
          <div className="grid size-12 place-items-center rounded-xl bg-accent-strong shadow-lg shadow-sky-500/20">
            <Boxes className="size-6 text-white" />
          </div>
          <h1 className="text-xl font-semibold text-slate-50">Docker Manager</h1>
          <p className="text-center text-sm text-muted">
            {firstRun ? 'Première ouverture : créez le compte administrateur' : 'Connectez-vous pour administrer vos serveurs'}
          </p>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-xl border border-line bg-panel p-6">
          {firstRun && (
            <Field label="Nom">
              <Input required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          )}
          <Field label="Adresse e-mail">
            <Input type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Mot de passe" hint={firstRun ? '12 caractères minimum' : undefined}>
            <Input
              type="password"
              autoComplete={firstRun ? 'new-password' : 'current-password'}
              minLength={firstRun ? 12 : undefined}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          {firstRun && (
            <Field label="Confirmation">
              <Input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
          )}
          <ErrorBox error={error} />
          <Button type="submit" variant="primary" className="w-full" loading={loading}>
            {firstRun ? 'Créer le compte administrateur' : 'Se connecter'}
          </Button>
        </form>
      </div>
    </div>
  );
}
