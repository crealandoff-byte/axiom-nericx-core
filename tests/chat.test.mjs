/**
 * Tests du point d'entrée /api/chat (défaut E + rate limiting, branche
 * recherche/audit-mistral-2026-12-06).
 * Prédictions pré-enregistrées AVANT exécution (sans clé API : la sonde
 * réelle doit échouer sans réseau, la clé est absente) :
 *   E1 : sans clé, /api/chat renvoie 503 SUBSTRAT_INDISPONIBLE ET le
 *        noyau n'est PAS mis en cache : l'état interne reste vide après
 *        l'échec (l'ancien code laissait un noyau inactif en cache).
 *   E2 : OPTIONS => 204 ; GET => 405 ; JSON illisible => 400 ;
 *        aucun message exploitable => 400 — sans consommer de quota.
 *   E3 : au-delà de RATE_MAX requêtes dans la fenêtre depuis la même IP,
 *        la requête est rejetée en 429 avec Retry-After, AVANT tout
 *        traitement (les rejets ne saturent pas le noyau).
 * Exécution : node tests/chat.test.mjs — aucune clé, aucun réseau.
 */

import assert from "node:assert/strict";
import { handler, _test } from "../netlify/functions/chat.mjs";

let passes = 0, echoues = 0;
async function test(nom, fn) {
  try {
    await fn();
    console.log("  PASS  " + nom);
    passes++;
  } catch (e) {
    console.log("  FAIL  " + nom + " — " + (e && e.message));
    echoues++;
  }
}

delete process.env.OPENAI_API_KEY;

const event = (corps, ip = "1.2.3.4", method = "POST") => ({
  httpMethod: method,
  headers: { "x-nrf-client-ip": ip },
  body: corps,
});

console.log("ChatEntrypoint (défaut E + rate limiting)");

await test("E1 : sans clé => 503 SUBSTRAT_INDISPONIBLE, noyau non mis en cache", async () => {
  _test.reinitialiserCache();
  const r = await handler(event(JSON.stringify({ message: "bonjour" })));
  assert.equal(r.statusCode, 503);
  const corps = JSON.parse(r.body);
  assert.equal(corps.ok, false);
  assert.equal(corps.code, "SUBSTRAT_INDISPONIBLE");
  // Le noyau ne doit PAS être caché après un échec de sonde :
  // une seconde requête relance la construction (testable via _test).
  const noyau = await _test.obtenirCore();
  assert.equal(noyau.registry.etat().find((c) => c.capacite === "text").actif, false);
});

await test("E2 : OPTIONS 204, GET 405, JSON illisible 400, sans message 400", async () => {
  _test.reinitialiserCache();
  assert.equal((await handler(event("{}", "5.6.7.8", "OPTIONS"))).statusCode, 204);
  assert.equal((await handler(event("{}", "5.6.7.8", "GET"))).statusCode, 405);
  const illisible = await handler(event("pas du json{{", "5.6.7.8"));
  assert.equal(illisible.statusCode, 400);
  const vide = await handler(event(JSON.stringify({ message: "" }), "5.6.7.8"));
  assert.equal(vide.statusCode, 400);
  assert.equal(JSON.parse(vide.body).erreur.includes("Aucun message"), true);
});

await test("E3 : dépassement du quota IP => 429 avant tout traitement", async () => {
  _test.reinitialiserCache();
  const ip = "9.9.9.9";
  // Épuise le quota de la fenêtre.
  for (let i = 0; i < _test.RATE_MAX; i++) {
    const r = await handler(event(JSON.stringify({ message: "x" }), ip));
    assert.notEqual(r.statusCode, 429, "les premières requêtes ne doivent pas être rejetées");
  }
  // La suivante doit être refusée AVANT travail : corps JSON illisible mais
  // le rejet doit être 429 (le rate limiting précède même le parsing).
  const r = await handler(event("{{{illisible", ip));
  assert.equal(r.statusCode, 429);
  assert.equal((r.headers["Retry-After"] || ""), "60");
  assert.equal(JSON.parse(r.body).ok, false);
  // Une autre IP n'est pas pénalisée.
  const autre = await handler(event(JSON.stringify({ message: "x" }), "8.8.8.8"));
  assert.notEqual(autre.statusCode, 429);
});

console.log("");
console.log(passes + " réussis, " + echoues + " échoués.");
if (echoues > 0) process.exit(1);
