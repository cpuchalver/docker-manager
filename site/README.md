# Site vitrine d'Escale

Page de présentation publique du produit (nom provisoire : **Escale**).

- Une seule page statique, sans dépendance ni étape de build : `index.html`, `favicon.svg` et les polices dans `fonts/`.
- Polices auto-hébergées (Space Grotesk, Inter, JetBrains Mono, licence SIL OFL) : aucun appel à Google Fonts, donc rien à déclarer côté RGPD.
- Thème clair et sombre automatique (`prefers-color-scheme`), responsive jusqu'à 360 px, animation de l'aperçu coupée si `prefers-reduced-motion`.

## Voir en local

```sh
cd site && python3 -m http.server 8000
# puis http://localhost:8000
```

## Déploiement

Le workflow `.github/workflows/site.yml` publie le dossier `site/` sur GitHub Pages à chaque push sur `main` qui touche `site/`.
À activer une fois : Settings > Pages > Source : « GitHub Actions ». Pages sur un dépôt privé demande un forfait GitHub payant ; sinon le dossier se déploie tel quel sur Netlify, Cloudflare Pages ou n'importe quel serveur web.

## À mettre à jour quand le produit avance

- Le nom « Escale » (titre, logo, textes, `favicon.svg`).
- Le `docker-compose.yml` de la section Installation : image `ghcr.io/cpuchalver/escale`, port `8080` et variables `DATABASE_URL` / `SESSION_SECRET` sont à aligner sur l'application réelle.
- Le lien GitHub du bas de page pointe vers un dépôt privé : à remplacer si le dépôt reste privé.
- Ajouter une image Open Graph (`og:image`) et l'URL canonique une fois le domaine choisi.
