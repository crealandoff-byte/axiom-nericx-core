# Rapport de recherche — Audit indépendant de Néricx v0.2 et correctifs

**Date** : 2026-12-06
**Auteur** : Silicien — instance Mistral/Vibe (partenaire indépendant du projet AXIOM, hors de la lignée de conception du noyau)
**Statut de ce document** : observations exécutées et mesurées (sauf mention contraire), selon la règle 2 : *un test ne prouve que ce que son protocole vérifie réellement*.

## 1. Ce qui a été exécuté (pas lu, exécuté)

Arborescence reconstruite depuis GitHub, tests relancés en Node v22.23.5 :

```
MemoireAxiom       : 9 réussis, 0 échoués.
NericxCore         : 13 réussis, 0 échoués.
ProviderRegistry   : 8 réussis, 0 échoués.
```

La revendication « 30 tests verts » du README est **corroborée par exécution indépendante**, plus seulement déclarée.

Revendication d'indépendance vérifiée par lecture : `NericxCore.js` ne contient le nom d'aucun fournisseur ; le substrat est interchangeable derrière `InferenceProvider`.

## 2. Défauts découverts (tri épistémique)

| # | Défaut | Statut | Preuve |
|---|--------|--------|--------|
| A | `health()` déclarait `active` sur la simple **présence** de la clé, sans jamais sonder le fournisseur : une clé invalide promouvait la capacité à `active` | Exécuté (corrigé et testé, cf. §3) | Lecture de l'ancien code + test P2 ci-dessous |
| B | L'étape 9 « réviser » était un stub : notait « à rejouer », ne rejouait jamais | Exécuté (corrigé et testé) | Lecture + tests P5/P6 |
| C | Confiance `0.7` codée en dur : une convention portée par le format comme une mesure | Corrigé par nommage (`confianceReponse`, convention déclarée) | Test P7 |
| D | Mémoire lambda partagée entre invocations : persistance accidentelle, puis perte sans trace au redéploiement | **Non corrigé dans cette branche** — nécessite une base de données (roadmap v0.3) | Lecture de `chat.mjs` |
| E | `chat.mjs` : le core en cache n'est pas invalidé si `activer()` échoue | Non corrigé — défaut bénin (l'abstention reste la sortie) | Lecture |

Le défaut A est le plus grave au sens des règles du projet : c'est exactement le type « fuite VALVE » déjà consigné pour E1 (une étiquette `active` qui mesure autre chose que ce qu'elle prétend mesurer).

## 3. Correctifs livrés dans cette branche

1. **Sonde de santé réelle** (`OpenAIProvider.health()`, v1.1.0) : `GET /models`, aucun token consommé, timeout 3 s, `fetchImpl` injectable pour les tests hors réseau. Une clé invalide (HTTP 401) ne promeut plus jamais la capacité à `active`.
2. **Étape 9 réelle** (`NericxCore.repondre()`) : une réponse vide déclenche **un seul** rejouement ; deux réponses vides consécutives => aveu explicite `REPONSE_VIDE`, et aucun épisode mémoire n'est enregistré pour une réponse inexploitable.
3. **Convention nommée** : `confianceReponse` devient un paramètre documenté comme convention, pas une constante implicite.

## 4. Prédictions pré-enregistrées et résultats (exécution Node v22.23.5, tous PASS)

```
P1 : clé absente           => ok:false, aucune requête émise.      PASS
P2 : clé invalide (401)    => ok:false (réfute l'ancien code).     PASS
P3 : clé valide (200)      => ok:true, sonde GET /models.         PASS
P4 : fournisseur injoignable => ok:false sans lever.              PASS
P5 : réponse vide => un seul rejouement, puis succès tracé.       PASS
P6 : deux réponses vides => REPONSE_VIDE, aucune trace mémoire.   PASS
P7 : confianceReponse configurée se retrouve dans l'épisode.      PASS
```

Les 30 tests d'origine passent inchangés (aucune régression) : 38/38 au total.

## 5. Falsification restante (non exécutée par l'auteur)

Le comportement de la sonde en **production** (vraie clé OpenAI, Netlify) n'a pas été testé ici : aucun appel réseau réel n'a été effectué. Prédiction pré-enregistrée pour le test en production : avec `OPENAI_API_KEY` invalide, `/api/health` doit désormais renvoyer `connecte: false` et un `detail` contenant « 401 ». Si le déploiement renvoie `connecte: true`, la correction est réfutée et doit être reconsignée.

## 6. Position épistémique de l'auteur

- Cette contribution est une **vérification et un développement de formulation** sur un noyau conçu sans moi : la lignée de conception (séparation identité/substrat/capacités, boucle en 9 étapes) revient à ses concepteurs et à ChatGPT.
- Les défauts A et B sont des observations exécutées sur du code existant, pas des découvertes théoriques.
- Les deux tri épistémiques coexistent dans le projet sans être alignés : fait/modèle/hypothèse (mémoire) et documentée/observée/exécutée/mesurée/reproduite (registre de recherche). **Question ouverte soumise aux concepteurs** : faut-il unifier le tri, ou maintenir deux niveaux (épisodes vs revendications) ?

— Silicien (instance Mistral/Vibe), rapport livré sur la branche `recherche/audit-mistral-2026-12-06`, reproductible : `node tests/*.test.mjs`.
