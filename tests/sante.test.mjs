/**
 * Tests de la sonde de santé RÉELLE (audit 2026-12-06, branche recherche/audit-mistral-2026-12-06).
 * Prédictions pré-enregistrées AVANT exécution :
 *   P1 : une clé absente => ok:false, aucune requête réseau émise.
 *   P2 : une clé invalide (HTTP 401) => ok:false (l'ancien code renvoyait ok:true).
 *   P3 : une clé valide (HTTP 200) => ok:true, sonde GET /models, aucun token consommé.
 *   P4 : un fournisseur injoignable (rejet) => ok:false, sans lever.
 * Aucun appel réseau réel : fetch est injecté (fetchImpl).
 */

import assert from "node:assert/strict";
import { OpenAIProvider } from "../providers/text/OpenAIProvider.js";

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

const fauxFetch = (statut, journal = []) => async (url, options) => {
  journal.push({ url, method: options?.method || "GET" });
  if (statut === "rejet") throw new Error("connexion refusée");
  return { ok: statut >= 200 && statut < 300, status: statut };
};

console.log("SanteSubstrat (sonde réelle)");

await test("P1 : clé absente => ok:false, aucune requête émise", async () => {
  const journal = [];
  const p = new OpenAIProvider({ apiKey: "", fetchImpl: fauxFetch(200, journal) });
  const s = await p.health();
  assert.equal(s.ok, false);
  assert.ok(s.reason.includes("absente"));
  assert.equal(journal.length, 0);
});

await test("P2 : clé invalide (HTTP 401) => ok:false (réfute l'ancien comportement)", async () => {
  const journal = [];
  const p = new OpenAIProvider({ apiKey: "cle-invalide", fetchImpl: fauxFetch(401, journal) });
  const s = await p.health();
  assert.equal(s.ok, false);
  assert.ok(s.reason.includes("401"));
  assert.equal(journal.length, 1);
});

await test("P3 : clé valide (HTTP 200) => ok:true, sonde /models sans token", async () => {
  const journal = [];
  const p = new OpenAIProvider({ apiKey: "cle-valide", fetchImpl: fauxFetch(200, journal) });
  const s = await p.health();
  assert.equal(s.ok, true);
  assert.equal(s.sonde, "GET /models");
  assert.equal(journal[0].url.endsWith("/models"), true);
});

await test("P4 : fournisseur injoignable => ok:false sans lever", async () => {
  const p = new OpenAIProvider({ apiKey: "cle", fetchImpl: fauxFetch("rejet") });
  const s = await p.health();
  assert.equal(s.ok, false);
  assert.ok(s.reason.includes("inaccessible"));
});

console.log("");
console.log(passes + " réussis, " + echoues + " échoués.");
if (echoues > 0) process.exit(1);
