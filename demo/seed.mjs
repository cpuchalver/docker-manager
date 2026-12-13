// Seeds the demo: first admin, two extra users, three TLS engines and a few stacks.
import { readFile } from 'node:fs/promises';

const BASE = process.env.DM_URL ?? 'http://localhost:8080';
const ADMIN = { email: 'admin@demo.local', name: 'Admin démo', password: 'demo-password-123' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cookie = '';

async function call(method, path, body, { allow = [] } = {}) {
  const res = await fetch(BASE + '/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', cookie },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !allow.includes(res.status)) throw new Error(`${method} ${path}: ${res.status} ${data.message ?? ''}`);
  return { status: res.status, data };
}

async function waitFor(what, fn, tries = 90) {
  for (let i = 0; i < tries; i++) {
    try {
      if (await fn()) return;
    } catch {}
    await sleep(2000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const ENGINES = [
  { name: 'paris', host: 'engine-paris', description: 'Production, boutique en ligne' },
  { name: 'lyon', host: 'engine-lyon', description: 'Recette' },
  { name: 'lille', host: 'engine-lille', description: 'Outils internes' },
];

const STACKS = {
  paris: [
    {
      name: 'boutique',
      env: 'SHOP_NAME=Boutique démo',
      compose: `services:
  web:
    image: nginx:1.27-alpine
    ports: ["8081:80"]
    restart: unless-stopped
  api:
    image: alpine:3.20
    command: ["sh", "-c", "i=0; while true; do echo \\"GET /api/products/$$((i % 40)) 200\\"; [ $$((i % 9)) -eq 0 ] && echo 'WARN slow query' >&2; i=$$((i+1)); sleep 0.5; done"]
    restart: unless-stopped
  worker:
    image: alpine:3.20
    command: ["sh", "-c", "while true; do timeout 3 sh -c 'while :; do :; done'; echo 'job processed'; sleep 2; done"]
    restart: unless-stopped
  cache:
    image: redis:7-alpine
    volumes: [cache:/data]
    restart: unless-stopped
volumes:
  cache: {}
`,
    },
  ],
  lyon: [
    {
      name: 'recette',
      env: '',
      compose: `services:
  web:
    image: nginx:1.27-alpine
    ports: ["8082:80"]
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_PASSWORD: recette
    volumes: [pgdata:/var/lib/postgresql/data]
volumes:
  pgdata: {}
`,
    },
  ],
  lille: [
    {
      name: 'outils',
      env: '',
      compose: `services:
  wiki:
    image: nginx:1.27-alpine
    ports: ["8083:80"]
  cron:
    image: alpine:3.20
    command: ["sh", "-c", "while true; do echo \\"backup $$(date)\\"; sleep 30; done"]
`,
    },
  ],
};

console.log('waiting for Docker Manager…');
await waitFor('app', async () => (await fetch(BASE + '/api/health')).ok);

const { data: setup } = await call('GET', '/setup/status');
if (setup.needsSetup) await call('POST', '/setup', ADMIN);
else await call('POST', '/auth/login', { email: ADMIN.email, password: ADMIN.password });

const { data: existing } = await call('GET', '/servers');
const ids = {};
for (const e of ENGINES) {
  const found = existing.servers.find((s) => s.name === e.name);
  if (found) {
    ids[e.name] = found.id;
    continue;
  }
  const dir = `/certs/${e.host}/client`;
  await waitFor(`${e.host} certificates`, async () => Boolean(await readFile(`${dir}/key.pem`)));
  const tls = {
    ca: await readFile(`${dir}/ca.pem`, 'utf8'),
    cert: await readFile(`${dir}/cert.pem`, 'utf8'),
    key: await readFile(`${dir}/key.pem`, 'utf8'),
  };
  await waitFor(`${e.host} engine`, async () => {
    const r = await call('POST', '/servers', { kind: 'tls', name: e.name, description: e.description, host: e.host, port: 2376, tls }, { allow: [502] });
    if (r.status === 201) ids[e.name] = r.data.server.id;
    return r.status === 201;
  });
  console.log(`registered ${e.name}`);
}

for (const [email, name, role, servers] of [
  ['ops@demo.local', 'Opératrice', 'operator', ['paris', 'lyon']],
  ['lecture@demo.local', 'Lecteur', 'viewer', ['lyon']],
]) {
  await call('POST', '/users', { email, name, role, password: 'demo-password-123', serverIds: servers.map((s) => ids[s]) }, { allow: [409] });
}

for (const [server, stacks] of Object.entries(STACKS)) {
  for (const s of stacks) {
    // Re-running the seed redeploys existing stacks (compose up is idempotent).
    await call('POST', `/servers/${ids[server]}/stacks`, { name: s.name, compose: s.compose, env: s.env }, { allow: [409] });
    const { data } = await call('POST', `/servers/${ids[server]}/stacks/${s.name}/deploy`);
    console.log(`deploying ${s.name} on ${server} (operation ${data.operationId})`);
  }
}
console.log(`done: open ${BASE.replace('app', 'localhost')} and sign in as ${ADMIN.email} / ${ADMIN.password}`);
