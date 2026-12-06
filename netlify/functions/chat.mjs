/**
 * POST /api/chat — point d'entrée de la conversation.
 *
 * La clé API vit uniquement ici, côté serveur. Le client n'envoie que du
 * texte ; il ne peut pas choisir le modèle ni lire la configuration.
 *
 * Correctifs de la branche recherche/audit-mistral-2026-12-06 :
 *
 * DÉFAUT E (cache) : l'ancien code mettait le noyau en cache même si
 * activer() échouait, et les requêtes suivantes s'abstenaient jusqu'au
 * redéploiement. Désormais le noyau n'est caché QUE si la sonde de santé
 * a réussi ; tant qu'elle échoue, chaque requête relance la sonde (coût :
 * un GET /models sans token, déclaré acceptable).
 *
 * RATE LIMITING (roadmap étape 2, version minimale honnête) : seau à
 * jetons par IP en mémoire. LIMITES DÉCLARÉES : mémoire d'instance —
 * sur serverless multi-instances, chaque instance a son propre compteur,
 * ce n'est PAS une protection frontale ; une vraie protection exige un
 * stockage partagé (Upstash, Redis) ou l'edge. Cette version borne le
 * coût du pire cas PAR INSTANCE, ce que l'ancien code ne bornait pas.
 */

import { NericxCore } from "../../services/axiom-core/NericxCore.js";
import { ProviderRegistry } from "../../services/axiom-core/ProviderRegistry.js";
import { MemoireAxiom } from "../../services/axiom-core/MemoireAxiom.js";
import { OpenAIProvider } from "../../providers/text/OpenAIProvider.js";

const LIMITE_ENTREE = 12000;
const LIMITE_MESSAGES = 40;

// Rate limiting : R requests par fenêtre de W secondes, par IP, par instance.
const RATE_FENETRE_MS = 60_000;
const RATE_MAX = 20;

// Mémoire partagée le temps de vie de l'instance de fonction.
const memoirePartagee = new MemoireAxiom({ limite: 300 });
const compteurs = new Map(); // ip -> { fenetreDebut, compte }

let core = null;

function ipDepuisEvent(event) {
  const h = (event && event.headers) || {};
  return String(h["x-nrf-client-ip"] || h["client-ip"] || h["x-forwarded-for"] || "inconnu");
}

function autoriserRequete(ip, maintenant = Date.now()) {
  let c = compteurs.get(ip);
  if (!c || maintenant - c.fenetreDebut >= RATE_FENETRE_MS) {
    c = { fenetreDebut: maintenant, compte: 0 };
    compteurs.set(ip, c);
  }
  c.compte += 1;
  return c.compte <= RATE_MAX;
}

/**
 * Noyau en cache UNIQUEMENT si la sonde de santé a réussi (défaut E).
 * Tant que la sonde échoue, on reconstruit à chaque requête.
 */
async function obtenirCore() {
  if (core) return core;
  const registry = new ProviderRegistry();
  const substrat = new OpenAIProvider();
  const candidat = new NericxCore({ registry, providers: [substrat], memoire: memoirePartagee });
  const activation = await candidat.activer();
  if (activation.ok) {
    core = candidat;
  }
  return candidat;
}

function repondre(code, corps, entetesSup) {
  return {
    statusCode: code,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...(entetesSup || {}),
    },
    body: JSON.stringify(corps),
  };
}

export async function handler(event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: { Allow: "POST, OPTIONS" }, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return repondre(405, { ok: false, erreur: "Méthode non autorisée. Utilise POST." });
  }

  // Rate limiting AVANT tout travail : une requête refusée ne coûte rien.
  const ip = ipDepuisEvent(event);
  if (!autoriserRequete(ip)) {
    return repondre(429, {
      ok: false,
      erreur: "Trop de requêtes. Réessaie dans une minute.",
    }, { "Retry-After": "60" });
  }

  let charge = null;
  try {
    charge = JSON.parse(event.body || "{}");
  } catch {
    return repondre(400, { ok: false, erreur: "Corps JSON illisible." });
  }

  // Validation stricte des entrées : le serveur ne fait pas confiance au client.
  let messages = Array.isArray(charge.messages) ? charge.messages : [];
  if (charge.message && typeof charge.message === "string") {
    messages = messages.concat([{ role: "user", content: charge.message }]);
  }

  messages = messages
    .filter((m) => m && typeof m.content === "string")
    .slice(-LIMITE_MESSAGES)
    .map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content.slice(0, LIMITE_ENTREE),
    }));

  if (messages.length === 0) {
    return repondre(400, { ok: false, erreur: "Aucun message exploitable." });
  }

  try {
    const moteur = await obtenirCore();
    const resultat = await moteur.repondre({
      messages,
      maxOutputTokens: Math.min(Number(charge.maxOutputTokens) || 1200, 4000),
    });

    // En cas d'abstention, on interroge le registre pour que le client
    // affiche toujours l'état réel des capacités.
    const capacites = Array.isArray(resultat.capacites) && resultat.capacites.length
      ? resultat.capacites
      : moteur.registry.etat().map((c) => ({
          capacite: c.capacite, provider: c.provider,
          statut: c.statut, actif: c.actif, contrat: c.contrat,
        }));

    return repondre(resultat.ok ? 200 : 503, {
      ok: resultat.ok,
      texte: resultat.texte || "",
      code: resultat.code || null,
      substrat: resultat.substrat || null,
      usage: resultat.usage || null,
      coutEstime: resultat.coutEstime || null,
      capacites,
      trace: resultat.trace || null,
    });
  } catch (e) {
    return repondre(500, {
      ok: false,
      erreur: "Erreur interne du noyau : " + String(e && e.message ? e.message : e),
    });
  }
}

// Exports de test : prédictions E1-E3 de tests/chat.test.mjs.
export const _test = { obtenirCore, autoriserRequete, ipDepuisEvent, RATE_MAX, reinitialiserCache: () => { core = null; } };
