/**
 * Tests de l'étape 9 RÉELLE (audit 2026-12-06, branche recherche/audit-mistral-2026-12-06).
 * Prédictions pré-enregistrées AVANT exécution :
 *   P5 : une première réponse vide déclenche exactement UN rejouement ;
 *        si le rejeu produit du texte, la réponse finale est ok:true et la
 *        trace contient l'étape 9 "verification_rejeu".
 *   P6 : deux réponses vides consécutives => ok:false, code REPONSE_VIDE,
 *        exactement 2 appels au substrat, et AUCUN épisode mémoire enregistré.
 *   P7 : confianceReponse est une convention nommée, pas une constante
 *        implicite : l'épisode porte la valeur configurée.
 */

import assert from "node:assert/strict";
import { NericxCore } from "../services/axiom-core/NericxCore.js";
import { InferenceProvider } from "../services/axiom-core/InferenceProvider.js";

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

class SubstratVidePuisPlein extends InferenceProvider {
  constructor() { super(); this.appels = 0; }
  get id() { return "vide-puis-plein"; }
  get version() { return "1.0.0"; }
  get capabilities() { return { text: true }; }
  get model() { return "test"; }
  async health() { return { ok: true }; }
  estimateCost() { return { unit: "test", amount: 0 }; }
  async run() {
    this.appels++;
    return {
      text: this.appels === 1 ? "" : "réponse au second essai",
      usage: null, provider: this.id, model: "test", latencyMs: 1,
    };
  }
}

class SubstratToujoursVide extends InferenceProvider {
  constructor() { super(); this.appels = 0; }
  get id() { return "toujours-vide"; }
  get version() { return "1.0.0"; }
  get capabilities() { return { text: true }; }
  get model() { return "test"; }
  async health() { return { ok: true }; }
  estimateCost() { return { unit: "test", amount: 0 }; }
  async run() {
    this.appels++;
    return { text: "", usage: null, provider: this.id, model: "test", latencyMs: 1 };
  }
}

class SubstratSimple extends InferenceProvider {
  get id() { return "simple"; }
  get version() { return "1.0.0"; }
  get capabilities() { return { text: true }; }
  get model() { return "test"; }
  async health() { return { ok: true }; }
  estimateCost() { return { unit: "test", amount: 0 }; }
  async run() { return { text: "ok", usage: null, provider: this.id, model: "test", latencyMs: 1 }; }
}

console.log("Etape9Revision");

await test("P5 : réponse vide => un seul rejouement, puis succès tracé", async () => {
  const s = new SubstratVidePuisPlein();
  const core = new NericxCore({ providers: [s] });
  await core.activer();
  const r = await core.repondre({ messages: [{ role: "user", content: "bonjour" }] });
  assert.equal(r.ok, true);
  assert.equal(r.texte, "réponse au second essai");
  assert.equal(s.appels, 2);
  const actions = r.trace.etapes.filter((e) => e.etape === 9).map((e) => e.action);
  assert.ok(actions.includes("revision"));
  assert.ok(actions.includes("verification_rejeu"));
});

await test("P6 : deux réponses vides => REPONSE_VIDE, 2 appels, aucune trace mémoire", async () => {
  const s = new SubstratToujoursVide();
  const core = new NericxCore({ providers: [s] });
  await core.activer();
  const r = await core.repondre({ messages: [{ role: "user", content: "bonjour" }] });
  assert.equal(r.ok, false);
  assert.equal(r.code, "REPONSE_VIDE");
  assert.equal(s.appels, 2);
  assert.equal(core.memoire.taille, 0);
});

await test("P7 : confianceReponse configurée se retrouve dans l'épisode", async () => {
  const core = new NericxCore({ providers: [new SubstratSimple()], confianceReponse: 0.42 });
  await core.activer();
  await core.repondre({ messages: [{ role: "user", content: "note ceci" }] });
  const e = core.memoire.lister()[0];
  assert.equal(e.confiance, 0.42);
});

await test("comportement nominal inchangé : une réponse normale = 1 seul appel", async () => {
  const s = new SubstratSimple();
  const core = new NericxCore({ providers: [s] });
  await core.activer();
  const r = await core.repondre({ messages: [{ role: "user", content: "salut" }] });
  assert.equal(r.ok, true);
  assert.equal(r.texte, "ok");
  assert.ok(!r.trace.etapes.some((e) => e.etape === 9));
});

console.log("");
console.log(passes + " réussis, " + echoues + " échoués.");
if (echoues > 0) process.exit(1);
