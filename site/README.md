# Site vitrine d'Escale

Page de présentation publique du produit (nom provisoire : **Escale**).

- Pages statiques, sans dépendance ni étape de build : `index.html` (français), `en/index.html` (anglais, pour le lancement HN/Product Hunt), `favicon.svg` et les polices dans `fonts/`.
- La version anglaise est générée à la main à partir de la française : toute modification de texte doit être reportée dans les deux fichiers.
- Les boutons Installer et Copier émettent des événements (`install-nav`, `install-hero`, `install-footer`, `copy-compose`, `newsletter`) vers `window.plausible` s'il est présent. Aucun outil d'audience n'est chargé tant qu'on n'en a pas choisi un.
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
- Le `docker-compose.yml` de la section Installation reprend celui de la racine du dépôt (sans la ligne `build`) : à resynchroniser s'il change, dans les deux langues.
- Les arguments de la section Sécurité viennent de `SECURITY.md` : ne rien y affirmer qui n'y figure pas.
- Le lien GitHub du bas de page pointe vers un dépôt privé : à remplacer si le dépôt reste privé.
- Newsletter : le formulaire (FR et EN) poste vers Buttondown avec le compte `escale` supposé (`action="https://buttondown.com/api/emails/embed-subscribe/escale"`) et un tag `site-fr` / `site-en`. Remplacer `escale` par le vrai nom d'utilisateur Buttondown dans les deux fichiers une fois le compte créé. L'envoi émet l'événement `newsletter`.
- Ajouter une image Open Graph (`og:image`) et l'URL canonique une fois le domaine choisi.
