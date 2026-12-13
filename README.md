# Docker Manager

Tableau de bord web pour administrer plusieurs moteurs Docker distants, joints par leur API en TLS mutuel.
Suivi des conteneurs, logs et métriques, gestion des images et volumes, déploiement de stacks Compose,
le tout avec des rôles et un journal d’audit.

## Fonctionnalités

- **Multi-serveurs** : moteurs Docker distants en TLS mutuel, plus le moteur local (socket monté) en option.
- **Conteneurs** : liste filtrable, démarrage, arrêt, pause, redémarrage, suppression, inspection.
- **Logs en direct** : flux WebSocket, stdout/stderr séparés, filtre, téléchargement.
- **Métriques** : CPU, mémoire, réseau, disque et PIDs en direct, historique d’une heure par serveur et par conteneur.
- **Images** : pull avec progression, couches, nettoyage des images orphelines ou inutilisées.
- **Volumes et réseaux** : taille, conteneurs qui les utilisent, création, suppression, nettoyage.
- **Stacks Compose** : éditeur avec validation, `.env` chiffré, déploiement, pull, redémarrage, historique de chaque version et retour arrière, découverte des projets Compose existants.
- **Sécurité** : trois rôles, accès par serveur, certificats et `.env` chiffrés, journal d’audit de toutes les actions sensibles.

## Démarrage rapide

```bash
git clone https://github.com/cpuchalver/docker-manager && cd docker-manager
cp .env.example .env
# Remplir POSTGRES_PASSWORD, SESSION_SECRET et ENCRYPTION_KEY, par exemple avec : openssl rand -hex 32
docker compose up -d
```

Ouvrez http://localhost:8080 : la première visite propose de créer le compte administrateur.
Derrière un reverse proxy HTTPS, laissez `COOKIE_SECURE=true`. En HTTP simple sur un réseau de confiance, passez-le à `false`.

## Démo à trois serveurs

```bash
docker compose -f demo/compose.yml up -d
```

Lance Docker Manager, PostgreSQL et trois moteurs Docker-in-Docker en TLS mutuel (paris, lyon, lille),
puis enregistre les serveurs, deux utilisateurs (opératrice et lecteur) et des stacks d’exemple.
Connexion : `admin@demo.local` / `demo-password-123`. Réservé aux essais : les moteurs tournent en mode privilégié.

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

## Publier une version

Pousser un tag `vX.Y.Z` publie l’image `ghcr.io/cpuchalver/docker-manager:X.Y.Z` (et `latest`) puis crée la release GitHub.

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

## Variables d’environnement

| Variable | Obligatoire | Rôle |
|---|:-:|---|
| `DATABASE_URL` | ✓ | Connexion PostgreSQL |
| `SESSION_SECRET` | ✓ | Signature des sessions (32 caractères minimum) |
| `ENCRYPTION_KEY` | ✓ | Chiffrement des certificats et `.env` (64 caractères hexadécimaux). À sauvegarder. |
| `COOKIE_SECURE` | | `false` uniquement en HTTP simple (défaut `true`) |
| `PORT` | | Port d’écoute (défaut `8080`) |
| `LOCAL_DOCKER_SOCKET` | | Chemin du socket Docker monté, pour gérer le moteur local |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | | Crée l’admin au premier démarrage sans passer par l’interface |
| `METRICS_INTERVAL_SECONDS` | | Fréquence de collecte des métriques (défaut `15`) |

## Stacks Compose : limites

Docker Manager exécute `docker compose` avec la cible `DOCKER_HOST` du serveur choisi. Conséquences :
les chemins de bind mount sont ceux du serveur Docker, `build:` et `env_file:` ne sont pas pris en charge
(publiez vos images dans un registre), et les registres privés ne sont pas encore gérés.
Le déploiement d’une stack donne de fait un accès root à l’hôte : réservez le rôle Opérateur aux personnes de confiance.
