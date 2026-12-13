import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { AuthProvider, useAuth } from './lib/auth';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { Login } from './pages/Login';
import { Servers } from './pages/Servers';
import { ServerLayout } from './pages/server/ServerLayout';
import { Overview } from './pages/server/Overview';
import { Containers } from './pages/server/Containers';
import { ContainerDetail } from './pages/server/ContainerDetail';
import { Images } from './pages/server/Images';
import { Volumes } from './pages/server/Volumes';
import { Stacks } from './pages/server/Stacks';
import { NewStack } from './pages/server/NewStack';
import { StackDetail } from './pages/server/StackDetail';
import { Users } from './pages/Users';
import { Audit } from './pages/Audit';
import { Account } from './pages/Account';

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

function RequireAuth({ children, permission }: { children: ReactNode; permission?: string }) {
  const { user, loading, can } = useAuth();
  const location = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (permission && !can(permission)) return <Navigate to="/servers" replace />;
  return <>{children}</>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route
              element={
                <RequireAuth>
                  <Layout />
                </RequireAuth>
              }
            >
              <Route path="/servers" element={<Servers />} />
              <Route path="/servers/:id" element={<ServerLayout />}>
                <Route index element={<Overview />} />
                <Route path="containers" element={<Containers />} />
                <Route path="containers/:cid" element={<ContainerDetail />} />
                <Route path="images" element={<Images />} />
                <Route path="volumes" element={<Volumes />} />
                <Route path="stacks" element={<Stacks />} />
                <Route path="stacks/new" element={<NewStack />} />
                <Route path="stacks/:name" element={<StackDetail />} />
              </Route>
              <Route
                path="/users"
                element={
                  <RequireAuth permission="user:manage">
                    <Users />
                  </RequireAuth>
                }
              />
              <Route
                path="/audit"
                element={
                  <RequireAuth permission="audit:read">
                    <Audit />
                  </RequireAuth>
                }
              />
              <Route path="/account" element={<Account />} />
              <Route path="*" element={<Navigate to="/servers" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
