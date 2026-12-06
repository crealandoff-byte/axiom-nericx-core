/**
 * MemoirePersistante — mêmes traces, même tri, mais sur disque (SQLite).
 *
 * Concerne le défaut D de l'audit 2026-12-06 : MemoireAxiom vit en RAM et
 * disparaît sans trace au redéploiement. Cette classe corrige la DURABILITÉ
 * DU FORMAT en local et sur serveur avec disque persistant.
 *
 * LIMITES DÉCLARÉES (règle AXIOM : une capacité manquante est affichée) :
 *   - PAS adaptée au serverless multi-instances sans disque partagé
 *     (Netlify Functions) : là-bas, la solution reste une base externe.
 *   - Recherche lexicale uniquement, comme MemoireAxiom.
 *
 * Même contrat que MemoireAxiom : enregistrer / reviser / rechercher /
 * lister / taille. Un remplacement direct, testé par les mêmes protocoles.
 */

import { DatabaseSync } from "node:sqlite";
import { STATUTS } from "./MemoireAxiom.js";

export class MemoirePersistante {
  constructor({ chemin = "axiom-memoire.db", limite = 10000 } = {}) {
    this._chemin = chemin;
    this._limite = limite;
    this._db = new DatabaseSync(chemin);
    this._db.exec(
      "CREATE TABLE IF NOT EXISTS episodes (" +
      " id TEXT PRIMARY KEY," +
      " sujet TEXT," +
      " contenu TEXT," +
      " provenance TEXT," +
      " statut TEXT," +
      " confiance REAL," +
      " creeLe TEXT," +
      " reviseLe TEXT," +
      " revision INTEGER DEFAULT 0," +
      " motifRevision TEXT" +
      ");"
    );
    this._compteur = this._maxId();
  }

  _maxId() {
    const r = this._db.prepare("SELECT id FROM episodes ORDER BY id DESC LIMIT 1").get();
    if (!r) return 0;
    return Number.parseInt(String(r.id).replace("E-", ""), 10) || 0;
  }

  _epure(entree) {
    const statut = STATUTS.includes(entree.statut) ? entree.statut : "hypothese";
    const confiance = Number.isFinite(entree.confiance)
      ? Math.min(1, Math.max(0, entree.confiance))
      : 0.5;
    return {
      sujet: String(entree.sujet || "").slice(0, 200),
      contenu: String(entree.contenu || "").slice(0, 4000),
      provenance: String(entree.provenance || "inconnue").slice(0, 200),
      statut,
      confiance,
    };
  }

  enregistrer(entree) {
    const e = this._epure(entree);
    const id = "E-" + String(++this._compteur).padStart(4, "0");
    const episode = {
      id,
      sujet: e.sujet, contenu: e.contenu, provenance: e.provenance,
      statut: e.statut, confiance: e.confiance,
      creeLe: new Date().toISOString(),
      reviseLe: null,
      revision: 0,
      motifRevision: null,
    };
    this._db.prepare(
      "INSERT INTO episodes (id, sujet, contenu, provenance, statut, confiance, creeLe, reviseLe, revision) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0)"
    ).run(id, episode.sujet, episode.contenu, episode.provenance, episode.statut, episode.confiance, episode.creeLe);

    // Élagage : au-delà de la limite, les plus anciens partent.
    const exces = this.taille - this._limite;
    if (exces > 0) {
      const anciens = this._db.prepare("SELECT id FROM episodes ORDER BY id ASC LIMIT ?").all(exces);
      for (const a of anciens) this._db.prepare("DELETE FROM episodes WHERE id = ?").run(a.id);
    }
    return episode;
  }

  /** Correction : on ne supprime pas, on révise et on trace. */
  reviser(id, { contenu, statut, confiance, motif }) {
    const e = this._lire(id);
    if (!e) return null;
    const maj = this._epure({
      sujet: e.sujet,
      contenu: contenu !== undefined ? contenu : e.contenu,
      provenance: e.provenance,
      statut: statut !== undefined ? statut : e.statut,
      confiance: confiance !== undefined ? confiance : e.confiance,
    });
    this._db.prepare(
      "UPDATE episodes SET contenu = ?, statut = ?, confiance = ?, reviseLe = ?, revision = revision + 1, motifRevision = ? WHERE id = ?"
    ).run(maj.contenu, maj.statut, maj.confiance, new Date().toISOString(), String(motif || "").slice(0, 300), id);
    return this._lire(id);
  }

  _lire(id) {
    const r = this._db.prepare("SELECT * FROM episodes WHERE id = ?").get(id);
    if (!r) return null;
    return {
      id: r.id, sujet: r.sujet, contenu: r.contenu, provenance: r.provenance,
      statut: r.statut, confiance: r.confiance, creeLe: r.creeLe,
      reviseLe: r.reviseLe, revision: r.revision, motifRevision: r.motifRevision,
    };
  }

  /**
   * Recherche lexicale, même algorithme que MemoireAxiom (présence puis
   * fréquence bornée à 5, plus récent devant à égalité).
   */
  rechercher(requete, limite = 8) {
    const mots = String(requete || "").toLowerCase().split(/\s+/).filter((m) => m.length > 2);
    if (mots.length === 0) return [];

    const occurrences = (texte, mot) => {
      let n = 0, i = 0;
      while ((i = texte.indexOf(mot, i)) !== -1) { n++; i += mot.length; }
      return Math.min(n, 5);
    };

    return this.lister(this._limite)
      .map((e, index) => {
        const texte = (e.sujet + " " + e.contenu).toLowerCase();
        const presence = mots.reduce((n, m) => n + (texte.includes(m) ? 1 : 0), 0);
        const frequence = mots.reduce((n, m) => n + occurrences(texte, m), 0);
        return { episode: e, presence, frequence, index };
      })
      .filter((x) => x.presence > 0)
      .sort((a, b) =>
        b.presence - a.presence ||
        b.frequence - a.frequence ||
        b.index - a.index)
      .slice(0, limite)
      .map((x) => x.episode);
  }

  lister(limite = 50) {
    const lignes = this._db.prepare("SELECT * FROM episodes ORDER BY id DESC LIMIT ?").all(limite);
    return lignes.map((r) => this._lire(r.id)).reverse();
  }

  get taille() {
    const r = this._db.prepare("SELECT COUNT(*) AS n FROM episodes").get();
    return r.n;
  }

  /** Ferme proprement le fichier — exigé pour un état durable. */
  fermer() { this._db.close(); }
}
