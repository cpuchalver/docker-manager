# Docker Manager

Tableau de bord web pour administrer plusieurs moteurs Docker distants, joints par leur API en TLS mutuel.
Suivi des conteneurs, logs et métriques, gestion des images et volumes, déploiement de stacks Compose,
le tout avec des rôles et un journal d’audit.

> État : étape 1 sur 4 livrée (comptes, rôles, serveurs TLS, audit). Voir [la feuille de route](#feuille-de-route).

## Démarrage rapide

```bash
git clone https://github.com/cpuchalver/docker-manager && cd docker-manager
cp .env.example .env
# Remplir POSTGRES_PASSWORD, SESSION_SECRET et ENCRYPTION_KEY, par exemple avec : openssl rand -hex 32
docker compose up -d
```

Ouvrez http://localhost:8080 : la première visite propose de créer le compte administrateur.
Derrière un reverse proxy HTTPS, laissez `COOKIE_SECURE=true`. En HTTP simple sur un réseau de confiance, passez-le à `false`.

## Connecter un serveur Docker

Chaque serveur doit exposer l’API Docker en TLS mutuel (`--tlsverify`). Le script fourni génère une autorité,
un certificat serveur et un certificat client :

```bash
scripts/gen-docker-tls.sh ./certs docker01.example.com 203.0.113.10
```

1. Copiez `certs/server/*` sur l’hôte Docker et ajoutez dans `/etc/docker/daemon.json` :
   ```json
   {
     "hosts": ["unix:///var/run/docker.sock", "tcp://0.0.0.0:2376"],
     "tls": true, "tlsverify": true,
     "tlscacert": "/etc/docker/tls/ca.pem",
     "tlscert": "/etc/docker/tls/server-cert.pem",
     "tlskey": "/etc/docker/tls/server-key.pem"
   }
   ```
   (Sur systemd, retirez `-H fd://` de `ExecStart` pour éviter le conflit avec `hosts`.)
2. Dans Docker Manager, **Serveurs → Ajouter un serveur**, puis collez `certs/client/ca.pem`, `cert.pem` et `key.pem`.
3. Gardez `certs/ca-key.pem` hors ligne.

Pour gérer aussi le moteur de la machine qui héberge Docker Manager, décommentez le montage du socket et
`LOCAL_DOCKER_SOCKET` dans `docker-compose.yml`, puis ajoutez un serveur de type « Local ».

## Rôles

| Permission | Lecteur | Opérateur | Administrateur |
|---|:-:|:-:|:-:|
| Voir serveurs, conteneurs, logs, métriques, images, volumes, stacks | ✓ | ✓ | ✓ |
| Démarrer / arrêter / redémarrer des conteneurs | | ✓ | ✓ |
| Pull d’images, création de volumes, déploiement de stacks | | ✓ | ✓ |
| Suppression (conteneurs, images, volumes, stacks), prune | | | ✓ |
| Gérer serveurs, utilisateurs, lire le journal d’audit | | | ✓ |

Les lecteurs et opérateurs ne voient que les serveurs qui leur sont attribués.

## Développement

Prérequis : Node 22, PostgreSQL 16+.

```bash
npm install
cp server/.env.example server/.env
npm run dev:server     # API sur :3000
npm run dev:web        # interface sur :5173, proxy /api vers :3000
```

Tests (base `dm_test` requise) :

```bash
npm test
# Avec un moteur TLS réel pour les tests d’intégration :
TEST_DOCKER_TLS_DIR=./certs/client TEST_DOCKER_HOST=localhost npm test
```

Architecture détaillée : [docs/architecture.md](docs/architecture.md).

## Feuille de route

1. ✅ Fondations : comptes, rôles, serveurs TLS chiffrés, audit, image Docker
2. Logs en direct, métriques et performances des conteneurs
3. Gestion des images et volumes
4. Stacks Compose : édition, déploiement, historique
