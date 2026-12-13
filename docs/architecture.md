# Architecture

```
navigateur ──HTTPS──▶ Docker Manager (Node 22, Fastify)  ──mTLS :2376──▶ dockerd (serveur A)
   React SPA            ├─ API REST /api/*                 ──mTLS :2376──▶ dockerd (serveur B)
                        ├─ WebSocket (logs, métriques)     ──socket────▶ dockerd local (optionnel)
                        └─ PostgreSQL (comptes, serveurs, audit, stacks)
```

## Choix

| Sujet | Choix | Raison |
|---|---|---|
| Langage | TypeScript de bout en bout | Un seul langage, types partagés, écosystème Docker mûr (`dockerode`). |
| API | Fastify 5 | Rapide, plugins officiels (JWT, cookies, WebSocket, rate limit). |
| Accès Docker | `dockerode` en HTTPS avec certificats client | Pas d’agent à installer sur les hôtes, l’API Docker native suffit. |
| Compose | CLI `docker compose` embarquée dans l’image | L’API Engine ne gère pas Compose ; la CLI officielle cible l’hôte distant via `DOCKER_HOST` + TLS. |
| Base | PostgreSQL, SQL brut + migrations versionnées | Schéma simple, pas d’ORM à apprendre, transactions et verrous consultatifs. |
| Frontend | React 19, Vite, TanStack Query, Tailwind 4 | Cache et rafraîchissement des données serveur, interface rapide à faire évoluer. |
| Auth | Cookie HttpOnly + JWT court, `token_version` en base | Révocation immédiate sans table de sessions. |

## Organisation du code

```
server/src
  app.ts                 assemblage Fastify, gestion d’erreurs, SPA statique
  config.ts              variables d’environnement validées (zod)
  db/                    pool, migrations SQL, runner
  lib/                   chiffrement (AES-256-GCM), RBAC, erreurs, validation
  plugins/auth.ts        authentification, permissions, accès par serveur
  modules/
    auth/                connexion, première installation, mot de passe
    users/               comptes, rôles, attribution des serveurs
    servers/             registre des clients Docker, santé, routes
    audit/               écriture et lecture du journal
web/src
  lib/                   client API, contexte d’authentification, formatage
  components/            kit UI, layout, formulaires
  pages/                 écrans
```

## Autorisations

Les rôles (`admin`, `operator`, `viewer`) correspondent à des listes fixes de permissions (`server/src/lib/rbac.ts`).
Chaque route déclare la permission requise via `app.requirePermission(...)`, puis vérifie l’accès au serveur ciblé
avec `app.assertServerAccess(...)`, qui renvoie 404 pour un serveur non attribué afin de ne pas révéler son existence.

## Connexions Docker

`DockerRegistry` déchiffre les certificats d’un serveur à la demande et garde un client par serveur en mémoire,
reconstruit quand la ligne `servers` change (`updated_at`). `HealthMonitor` interroge chaque moteur toutes les 30 s
et met à jour son statut.
