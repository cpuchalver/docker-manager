export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('dm:unauthorized'));
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? res.statusText);
  }
  return data as T;
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p),
  post: <T>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  patch: <T>(p: string, b: unknown) => request<T>('PATCH', p, b),
  put: <T>(p: string, b: unknown) => request<T>('PUT', p, b),
  del: <T = void>(p: string) => request<T>('DELETE', p),
};

export type Role = 'admin' | 'operator' | 'viewer';

export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  permissions: string[];
}

export interface Server {
  id: string;
  name: string;
  description: string;
  kind: 'tls' | 'local';
  host: string | null;
  port: number | null;
  status: 'unknown' | 'online' | 'offline';
  lastError: string | null;
  lastSeenAt: string | null;
  engineVersion: string | null;
  createdAt: string;
}

export interface EngineInfo {
  name: string;
  serverVersion: string;
  operatingSystem: string;
  kernelVersion: string;
  architecture: string;
  cpus: number;
  memTotal: number;
  containers: number;
  containersRunning: number;
  containersPaused: number;
  containersStopped: number;
  images: number;
  storageDriver: string;
  swarm: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  serverIds: string[];
}

export interface AuditEntry {
  id: number;
  at: string;
  userEmail: string | null;
  action: string;
  serverId: string | null;
  serverName: string | null;
  target: string | null;
  details: Record<string, unknown>;
  ip: string | null;
}

export interface ContainerSummary {
  id: string;
  name: string;
  image: string;
  imageId: string;
  command: string;
  created: number;
  state: 'created' | 'running' | 'paused' | 'restarting' | 'removing' | 'exited' | 'dead';
  status: string;
  ports: { ip?: string; private: number; public?: number; type: string }[];
  composeProject: string | null;
  composeService: string | null;
  networks: string[];
  mounts: { type: string; name: string | null; source: string; destination: string }[];
}

export interface ContainerDetail {
  id: string;
  name: string;
  image: string;
  imageId: string;
  created: string;
  state: {
    Status: string;
    Running: boolean;
    Paused: boolean;
    Restarting: boolean;
    StartedAt: string;
    FinishedAt: string;
    ExitCode: number;
    OOMKilled: boolean;
    Error: string;
  };
  restartCount: number;
  tty: boolean;
  cmd: string[] | null;
  entrypoint: string[] | string | null;
  workingDir: string;
  env: string[] | null;
  labels: Record<string, string>;
  restartPolicy: { Name: string; MaximumRetryCount: number };
  memoryLimit: number;
  nanoCpus: number;
  ports: Record<string, { HostIp: string; HostPort: string }[] | null>;
  networks: Record<string, { ip: string; gateway: string; aliases: string[] | null }>;
  mounts: { Type: string; Name?: string; Source: string; Destination: string; RW: boolean }[];
  healthcheck: { Status: string; FailingStreak: number } | null;
}

export interface LogLine {
  stream: 'stdout' | 'stderr';
  ts: string | null;
  text: string;
}

export interface ServerSample {
  t: number;
  cpu: number;
  mem: number;
  running: number;
}

export interface ContainerSample {
  t: number;
  cpu: number;
  mem: number;
  netRx: number;
  netTx: number;
}

export interface ContainerLatest {
  id: string;
  name: string;
  t: number;
  cpuPercent: number;
  onlineCpus: number;
  memUsage: number;
  memLimit: number;
  netRxRate: number;
  netTxRate: number;
  pids: number;
}

export interface ServerMetrics {
  intervalMs: number;
  memTotal: number | null;
  ncpu: number | null;
  samples: ServerSample[];
  containers: ContainerLatest[];
}

export interface LiveStats extends ContainerLatest {
  blkReadRate: number;
  blkWriteRate: number;
}

/** ws:// or wss:// URL for an API path on the current origin. */
export function wsUrl(path: string): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/api${path}`;
}

export interface ImageSummary {
  id: string;
  tags: string[];
  digests: string[];
  size: number;
  created: number;
  dangling: boolean;
  containers: string[];
}

export interface ImageDetail {
  id: string;
  tags: string[];
  digests: string[];
  created: string;
  size: number;
  architecture: string;
  os: string;
  author: string;
  config: {
    cmd: string[] | null;
    entrypoint: string[] | null;
    env: string[] | null;
    exposedPorts: string[];
    workingDir: string;
    user: string;
    labels: Record<string, string> | null;
  };
  layers: { id: string; created: number; createdBy: string; size: number }[];
}

export interface VolumeSummary {
  name: string;
  driver: string;
  mountpoint: string;
  scope: string;
  created: string | null;
  labels: Record<string, string>;
  composeProject: string | null;
  anonymous: boolean;
  containers: string[];
}

export interface DiskUsage {
  images: { total: number; count: number };
  containers: { total: number; count: number };
  volumes: { total: number; count: number; sizes: Record<string, number> };
  buildCache: { total: number; count: number };
}

export interface NetworkSummary {
  id: string;
  name: string;
  driver: string;
  scope: string;
  internal: boolean;
  subnets: string[];
  composeProject: string | null;
}

export type OpStatus = 'running' | 'success' | 'failed';

export interface StackSummary {
  name: string;
  managed: boolean;
  lastStatus: 'never' | OpStatus | null;
  lastAction?: string | null;
  lastOperationAt?: string | null;
  running: number;
  total: number;
  services: string[];
}

export interface StackOperation {
  id: string;
  action: string;
  status: OpStatus;
  exitCode: number | null;
  userEmail: string | null;
  startedAt: string;
  finishedAt: string | null;
  output?: string;
  compose?: string;
}

export interface StackDetail {
  name: string;
  managed: boolean;
  compose: string | null;
  env: string | null;
  lastStatus: 'never' | OpStatus | null;
  lastAction: string | null;
  busy: boolean;
  updatedAt: string | null;
  containers: ContainerSummary[];
  operations: StackOperation[];
}
