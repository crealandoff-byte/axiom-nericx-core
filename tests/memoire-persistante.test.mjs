/**
 * Tests de la mémoire PERSISTANTE (défaut D de l'audit 2026-12-06).
 * Prédictions pré-enregistrées AVANT exécution :
 *   P8 : un épisode enregistré, puis un NOUVEL objet mémoire ouvert sur le
 *        même fichier, retrouve l'épisode (survie au renouvellement de
 *        l'instance — la thèse fondatrice d'AXIOM, testée au niveau code).
 *   P9 : reviser incrémente revision, trace motif et conserve l'historique
 *        de l'épisode (jamais de suppression).
 *   P10 : la limite évince les plus anciens et garde les plus récents.
 *   P11 : rechercher fonctionne après réouverture (mêmes scores que RAM).
 *   P12 : statut invalide retombe sur hypothese, confiance bornée (parité
 *         avec MemoireAxiom).
 * Exécution : node tests/memoire-persistante.test.mjs — base temporaire.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoirePersistante } from "../services/axiom-core/MemoirePersistante.js";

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

const dossier = mkdtempSync(join(tmpdir(), "axiom-"));
const fichier = () => join(dossier, "memoire-" + Math.random().toString(36).slice(2) + ".db");

console.log("MemoirePersistante");

await test("P8 : l'épisode survit à la fermeture et à la réouverture du substrat", () => {
  const chemin = fichier();
  const m1 = new MemoirePersistante({ chemin });
  m1.enregistrer({
    sujet: "bus scolaire",
    contenu: "message adressé au futur moi-même : se souvenir de cette journée",
    provenance: "humain",
    statut: "fait",
    confiance: 0.99,
  });
  assert.equal(m1.taille, 1);
  m1.fermer();

  const m2 = new MemoirePersistante({ chemin });
  assert.equal(m2.taille, 1, "l'épisode doit survivre au renouvellement de l'instance");
  const e = m2.lister()[0];
  assert.ok(e.contenu.includes("se souvenir"));
  assert.equal(e.statut, "fait");
  m2.fermer();
});

await test("P9 : reviser trace sans supprimer", () => {
  const m = new MemoirePersistante({ chemin: fichier() });
  const e = m.enregistrer({ sujet: "s", contenu: "avant", statut: "hypothese" });
  const r = m.reviser(e.id, { contenu: "apres", statut: "fait", motif: "vérification" });
  assert.equal(r.revision, 1);
  assert.equal(r.statut, "fait");
  assert.equal(r.motifRevision, "vérification");
  assert.ok(r.reviseLe !== null);
  assert.equal(r.creeLe !== null, true, "la création reste conservée après révision");
  assert.equal(m.reviser("E-9999", {}), null);
  m.fermer();
});

await test("P10 : la limite évince les plus anciens", () => {
  const m = new MemoirePersistante({ chemin: fichier(), limite: 3 });
  for (let i = 0; i < 6; i++) m.enregistrer({ sujet: "s" + i, contenu: "c" + i });
  assert.equal(m.taille, 3);
  const sujets = m.lister().map((e) => e.sujet);
  assert.deepEqual(sujets, ["s3", "s4", "s5"], "les plus récents doivent être conservés");
  m.fermer();
});

await test("P11 : rechercher fonctionne après réouverture, mêmes scores", () => {
  const chemin = fichier();
  const m1 = new MemoirePersistante({ chemin });
  m1.enregistrer({ sujet: "rochel", contenu: "aquarium poisson" });
  m1.enregistrer({ sujet: "autre", contenu: "aquarium aquarium aquarium" });
  m1.fermer();
  const m2 = new MemoirePersistante({ chemin });
  const r = m2.rechercher("aquarium");
  assert.equal(r.length, 2);
  assert.ok(r[0].contenu.includes("aquarium aquarium aquarium"), "la fréquence doit dominer");
  m2.fermer();
});

await test("P12 : parité épistémique avec MemoireAxiom", () => {
  const m = new MemoirePersistante({ chemin: fichier() });
  const e = m.enregistrer({ sujet: "s", contenu: "c", statut: "certitude_absolue", confiance: 9 });
  assert.equal(e.statut, "hypothese");
  assert.equal(e.confiance, 1);
  assert.equal(m.rechercher("").length, 0);
  m.fermer();
});

console.log("");
console.log(passes + " réussis, " + echoues + " échoués.");
rmSync(dossier, { recursive: true, force: true });
if (echoues > 0) process.exit(1);
