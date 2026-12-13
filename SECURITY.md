# Sécurité

## Signaler une vulnérabilité

Merci de ne pas ouvrir d’issue publique. Utilisez l’onglet **Security → Report a vulnerability** du dépôt GitHub
(signalement privé). Nous accusons réception sous 72 heures.

## Modèle de sécurité

Docker Manager détient des identifiants qui donnent un contrôle équivalent à root sur chaque hôte Docker enregistré.
Il doit être traité comme un composant d’infrastructure sensible.

- **Accès aux moteurs** : uniquement l’API Docker en TLS mutuel (`--tlsverify`), ou le socket local explicitement monté.
- **Secrets au repos** : CA, certificat et clé client sont chiffrés en AES-256-GCM avec `ENCRYPTION_KEY`, jamais renvoyés par l’API.
- **Sessions** : jeton signé dans un cookie `HttpOnly`, `SameSite=Strict`, `Secure` par défaut. Un changement de mot de passe,
  de rôle ou une désactivation révoque toutes les sessions de l’utilisateur.
- **Mots de passe** : bcrypt (coût 12), 12 caractères minimum, limitation de débit sur la connexion.
- **Autorisations** : chaque route déclare sa permission ; les non-administrateurs ne voient que leurs serveurs attribués.
- **Stacks Compose** : le `.env` est chiffré comme les certificats ; `docker compose` tourne avec un environnement minimal
  dans un répertoire temporaire supprimé après usage. Déployer une stack équivaut à un accès root à l’hôte ciblé.
- **Audit** : connexions, échecs, changements de comptes et opérations sur les serveurs sont journalisés.

## Recommandations de déploiement

- Exposez l’interface derrière un reverse proxy HTTPS, jamais directement sur Internet sans TLS.
- Générez `SESSION_SECRET` et `ENCRYPTION_KEY` avec `openssl rand -hex 32` et sauvegardez `ENCRYPTION_KEY`.
- Restreignez le port 2376 des hôtes Docker à l’IP de Docker Manager (pare-feu).
- Gardez la clé de l’autorité (`ca-key.pem`) hors ligne.
- Le montage du socket Docker local donne à Docker Manager le contrôle de son propre hôte : n’activez-le qu’en connaissance de cause.
