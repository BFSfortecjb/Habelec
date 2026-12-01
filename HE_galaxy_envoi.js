/* =====================================================================
   BFS Habelec — HE_galaxy_envoi.js — (c) Jérémy Bizeul / Vigie-lance
   Envoi vers Galaxy (étape 4) : résultat de chaque titre (set_resultat_caces, cocher_suivie=1) et dépôt de l'avis en PDF
   (set_document, type « Avis d'habilitation électrique »). Via l'Edge Function habelec-galaxy.
   Garde-fous : 1) « Contrôler » = contrôle à blanc chez Galaxy (verifier=1, rien n'est enregistré) ;
   2) « Envoyer » n'est possible qu'après un contrôle sans erreur, avec confirmation explicite ;
   3) un résultat / document déjà envoyé n'est pas renvoyé (journal galaxy_envois) sauf case cochée ;
   4) impossible une fois la session clôturée (la clôture purge les données personnelles) ;
   5) jamais d'écrasement d'un document Galaxy (remplacer=0 forcé côté serveur).
   ===================================================================== */
const TYPE_DOCUMENT_AVIS_GALAXY = 16;   // « Avis d'habilitation électrique » (Galaxy, communiqué par Amine le 26/11/2026)

const dateJJMMAAAA = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

/** Appel d'écriture (contrôle à blanc par défaut, réel si confirmer = true). */
async function galaxyEcrire(methode, sessionId, stagiaireGalaxyId, parametres, confirmer, meta = {}) {
  const { data, error } = await sb.functions.invoke('habelec-galaxy', {
    body: { methode, session_id: sessionId, stagiaire_galaxy_id: stagiaireGalaxyId, parametres, confirmer: confirmer === true, ...meta } });
  if (error) {
    let m = error.message; try { const j = await error.context.json(); m = j.error || m; if (j.extrait) m += ' — ' + j.extrait; } catch (_e) { /* garde le message */ }
    throw new Error(m);
  }
  if (!data?.ok) throw new Error(data?.error || 'Réponse Galaxy invalide');
  return data.reponse;
}

/** Documents déposés dans la fiche Galaxy de chaque stagiaire (30/11/2026, demande de Jeremy : tout envoyer).
 *  Seul le type 16 est dédié (Avis) ; preuve d'examen et copie QCM partent en « Divers » (1), NON visibles de l'entreprise. */
const DOCUMENTS_GALAXY = [
  { genre: 'avis',   libelle: "Avis d'habilitation + titre à découper", type: TYPE_DOCUMENT_AVIS_GALAXY, visible: 1, gen: id => genererTitrePdf(id, { sauvegarder: false, silencieux: true }) },
  { genre: 'preuve', libelle: "Preuve d'examen",                        type: 1, visible: 0, gen: id => genererPreuveExamenPdf(id, { sauvegarder: false }) },
  { genre: 'copie',  libelle: 'Copie du QCM',                           type: 1, visible: 0, gen: id => genererCopieQcmPdf(id, { sauvegarder: false }) },
];

/** Récapitulatif de session (tous les stagiaires). Galaxy n'accepte un document que rattaché à un stagiaire : il est déposé UNE SEULE FOIS,
 *  sur la fiche du premier stagiaire lié à Galaxy, en « Divers » non visible de l'entreprise (décision provisoire du 01/12/2026, à confirmer avec Amine). */
const DOCUMENT_RECAP_GALAXY = { genre: 'recap', libelle: 'Récapitulatif de session', type: 1, visible: 0,
  gen: async () => { const r = await construireDocRecapSessionPdf(); return r && r.doc ? r : null; } };

async function pdfBase64Document(def, stagiaireId) {
  const r = await def.gen(stagiaireId);
  if (!r?.doc) throw new Error(def.libelle + ' non généré(e)');
  const uri = r.doc.output('datauristring');
  return { base64: uri.slice(uri.indexOf('base64,') + 7), nom: String(r.nomFichier || def.genre + '.pdf') };
}

async function ouvrirEnvoiGalaxy() {
  const s = S.session;
  if (s.statut === 'cloturee') return toast('Session clôturée : les données personnelles ont été purgées, envoi impossible.', 'erreur', 6000);
  if (!Number(String(s.numero_session_galaxy || '').trim())) return toast('N° de session Galaxy numérique obligatoire.', 'erreur', 6000);
  ouvrirModale('Envoi vers Galaxy', '<p class="chargement">Préparation…</p>');
  try {
    const [{ data: stags, error: e1 }, { data: envois, error: e2 }] = await Promise.all([
      sb.from('stagiaires').select('id, nom, prenom, galaxy_stagiaire_id, recyclage, resultats_symbole(symbole_code, avis, theorie_ok)').eq('session_id', s.id).order('nom'),
      sb.from('galaxy_envois').select('stagiaire_id, nature, code_galaxy, symbole_code').eq('session_id', s.id).eq('mode', 'reel').eq('statut', 'ok')]);
    if (e1) throw e1; if (e2) throw e2;
    // Codes réellement « suivis » par chaque stagiaire dans Galaxy (un même stagiaire peut mélanger initial et « Rec » :
    // ex. B0 Rec. + BEE sans Rec). Le code envoyé doit exister dans ses catégories ; à défaut (catégories vides), on suit le drapeau recyclage.
    const suiviGalaxy = new Map();
    try {
      const rs = await galaxy('get_sta_ins', { search: { convention_element_id: Number(String(s.numero_session_galaxy).trim()) } }, 1, 400);
      (rs.result || []).forEach(x => suiviGalaxy.set(String(x.stagiaire_id), new Set(categoriesGalaxy(x.categorie_suivi).map(normCodeGalaxy))));
    } catch (_e) { /* repli sur le drapeau recyclage */ }
    const codePourStagiaire = (st, sy) => {
      const suivis = suiviGalaxy.get(String(st.galaxy_stagiaire_id));
      const ini = sy.code_galaxy, rec = sy.code_galaxy_rec;
      if (suivis && suivis.size) {
        if (ini && suivis.has(normCodeGalaxy(ini))) return ini;
        if (rec && suivis.has(normCodeGalaxy(rec))) return rec;
      }
      return st.recyclage ? (rec || ini) : ini;
    };
    // Code coché dans Galaxy ? (si Galaxy ne donne aucune catégorie pour ce stagiaire, on ne peut pas le savoir : on laisse passer)
    const estSuivi = (st, code) => { const su = suiviGalaxy.get(String(st.galaxy_stagiaire_id)); return !su || !su.size || su.has(normCodeGalaxy(code)); };
    const dejaEnvoye = (stId, nature, code) => (envois || []).some(e => e.stagiaire_id === stId && e.nature === nature && (nature === 'document' ? e.symbole_code === code : e.code_galaxy === code));
    const symboles = S.referentiel?.symboles || [];
    const dateObtention = dateJJMMAAAA(s.date_fin || s.date_debut);
    const lignes = [];   // { cle, st, nature, ... }
    (stags || []).forEach(st => {
      if (!st.galaxy_stagiaire_id) { lignes.push({ cle: 'x' + st.id, st, nature: 'absent' }); return; }
      // Théorie du stagiaire (une seule ligne « THÉORIE » dans Galaxy) : envoyée seulement si nette — tous les titres tranchés réussis → admis, tous échoués → non_admis.
      // Cas mixte (ou théorie non renseignée) : rien n'est envoyé, la ligne reste « En attente » ; le détail est porté par le résultat de chaque titre.
      const tranches = (st.resultats_symbole || []).filter(r => r.avis === 'favorable' || r.avis === 'defavorable');
      const theorie = !tranches.length ? null : tranches.every(r => r.theorie_ok === true) ? 'admis' : tranches.every(r => r.theorie_ok === false) ? 'non_admis' : null;
      const theorieMixte = tranches.some(r => r.theorie_ok === true) && tranches.some(r => r.theorie_ok === false);
      tranches.forEach(r => {
        const sy = symboles.find(x => x.code === r.symbole_code) || {};
        const code = codePourStagiaire(st, sy);
        lignes.push({ cle: `r${st.id}${r.symbole_code}`, st, nature: 'resultat', symbole: r.symbole_code, libelle: sy.libelle || r.symbole_code, code,
          resultat: r.avis === 'favorable' ? 'admis' : 'non_admis', theorie, theorieMixte, nonCoche: !!code && !estSuivi(st, code), deja: !!code && dejaEnvoye(st.id, 'resultat', code) });
      });
      const decides = (st.resultats_symbole || []).some(r => r.avis === 'favorable' || r.avis === 'defavorable');
      if (decides) DOCUMENTS_GALAXY.forEach(def => lignes.push({ cle: `d${def.genre}${st.id}`, st, nature: 'document', def, deja: dejaEnvoye(st.id, 'document', def.genre) }));
    });
    // Récapitulatif de session : une seule ligne, rattachée au premier stagiaire lié à Galaxy qui a un résultat tranché
    const porteur = (stags || []).find(st => st.galaxy_stagiaire_id && (st.resultats_symbole || []).some(r => r.avis === 'favorable' || r.avis === 'defavorable'));
    if (porteur) lignes.push({ cle: 'drecap' + porteur.id, st: porteur, nature: 'document', def: DOCUMENT_RECAP_GALAXY, recap: true,
      deja: (envois || []).some(e => e.nature === 'document' && e.symbole_code === 'recap') });
    // Deux tableaux distincts : les résultats (informations) et les documents PDF.
    const caseEnvoi = (l, sansCode) => `<td style="white-space:nowrap"><input type="checkbox" class="env-coche" ${l.deja || sansCode ? '' : 'checked'} ${sansCode ? 'disabled' : ''}>
      ${l.deja ? '<span class="aide" title="Déjà envoyé. Cocher pour renvoyer (un document renvoyé est ajouté en double dans Galaxy).">déjà envoyé</span>'
        : sansCode ? (l.nonCoche ? '<span class="aide">non coché dans Galaxy — non envoyé</span>' : '<span class="aide">code Galaxy manquant</span>') : ''}</td>`;
    const nomCell = l => `<td style="white-space:nowrap"><b>${esc(l.st.nom)}</b> ${esc(l.st.prenom)}</td>`;
    const libTheorie = l => l.theorie ? (l.theorie === 'admis' ? 'réussie' : 'échouée') : l.theorieMixte ? 'mixte (non envoyée)' : '—';
    const lignesRes = lignes.filter(l => l.nature === 'resultat' || l.nature === 'absent');
    const lignesDoc = [...lignes.filter(l => l.recap), ...lignes.filter(l => l.nature === 'document' && !l.recap)];
    const htmlRes = lignesRes.map(l => {
      if (l.nature === 'absent') return `<tr>${nomCell(l)}<td colspan="5" class="aide">Pas de lien Galaxy — faire d'abord « ⇄ Galaxy »</td></tr>`;
      const sansCode = !l.code || l.nonCoche;
      return `<tr data-cle="${esc(l.cle)}">${nomCell(l)}<td>${esc(l.libelle)}</td><td><b>${esc(l.code || '?')}</b></td>
        <td>${l.resultat === 'admis' ? 'admis' : 'non admis'}</td><td>${libTheorie(l)}</td>${caseEnvoi(l, sansCode)}<td class="env-statut aide">—</td></tr>`;
    }).join('');
    const htmlDoc = lignesDoc.map(l => `<tr data-cle="${esc(l.cle)}">${nomCell(l)}<td>${esc(l.def.libelle)}${l.recap ? ' <span class="aide">(tous les stagiaires — déposé une seule fois, sur cette fiche)</span>' : ' (PDF)'}</td>${caseEnvoi(l, false)}<td class="env-statut aide">—</td></tr>`).join('');
    const tableauRes = lignesRes.length ? `<h3 style="margin:16px 0 6px">Résultats (${lignesRes.filter(l => l.nature === 'resultat').length})</h3>
      <table class="tableau compact"><thead><tr><th>Stagiaire</th><th>Titre</th><th>Code Galaxy</th><th>Résultat</th><th>Théorie</th><th>Envoyer</th><th>Statut</th></tr></thead><tbody>${htmlRes}</tbody></table>` : '';
    const tableauDoc = lignesDoc.length ? `<h3 style="margin:18px 0 6px">Documents PDF (${lignesDoc.length})</h3>
      <table class="tableau compact"><thead><tr><th>Stagiaire</th><th>Document</th><th>Envoyer</th><th>Statut</th></tr></thead><tbody>${htmlDoc}</tbody></table>` : '';
    ouvrirModale('Envoi vers Galaxy — session ' + esc(s.numero_session_galaxy), `
      <p class="aide">Résultats titre par titre (catégorie cochée « suivie » automatiquement, date d'obtention <b>${esc(dateObtention || '?')}</b>) et documents PDF : avis d'habilitation avec titre à découper (type ${TYPE_DOCUMENT_AVIS_GALAXY}, visible de l'entreprise), preuve d'examen et copie du QCM (type « Divers », non visibles de l'entreprise). Le contrôle se fait <b>à blanc</b> : rien n'est enregistré dans Galaxy tant que tu n'as pas confirmé l'envoi.</p>
      ${lignes.length ? tableauRes + tableauDoc : '<p class="vide">Aucun résultat tranché (favorable / défavorable) à envoyer pour l\'instant.</p>'}
      <div class="pied-modale"><button type="button" onclick="fermerModale()">Fermer</button>
        <button type="button" id="btn-env-controle" ${lignes.length ? '' : 'disabled'}>1. Contrôler (à blanc)</button>
        <button type="button" id="btn-env-reel" class="principal" disabled>2. Envoyer réellement</button></div>`);
    if (!lignes.length) return;

    const choisies = () => lignes.filter(l => l.nature !== 'absent' && document.querySelector(`tr[data-cle="${l.cle}"] .env-coche`)?.checked);
    const statut = (l, txt, cls) => { const td = document.querySelector(`tr[data-cle="${l.cle}"] .env-statut`); if (td) { td.textContent = txt; td.style.color = cls === 'ko' ? '#b2181a' : cls === 'ok' ? '#2e8b57' : ''; } };
    const parametresResultat = l => { const p = { categorie: l.code, resultat: l.resultat, cocher_suivie: 1 }; if (l.resultat === 'admis' && dateObtention) p.date_obtention = dateObtention; if (l.theorie) p.resultat_theorie = l.theorie; return p; };
    const lancer = async (confirmer) => {
      const aEnvoyer = choisies(); let erreurs = 0;
      $('#btn-env-controle').disabled = true; $('#btn-env-reel').disabled = true;
      for (const l of aEnvoyer) {
        statut(l, confirmer ? 'envoi…' : 'contrôle…');
        try {
          let rep;
          if (l.nature === 'resultat') rep = await galaxyEcrire('set_resultat_caces', s.id, l.st.galaxy_stagiaire_id, parametresResultat(l), confirmer, { symbole_code: l.symbole, code_galaxy: l.code });
          else { const pdf = await pdfBase64Document(l.def, l.st.id);
            rep = await galaxyEcrire('set_document', s.id, l.st.galaxy_stagiaire_id, { type_document_id: l.def.type, nom_fichier: pdf.nom, fichier_base64: pdf.base64, visible_ent: l.def.visible }, confirmer, { symbole_code: l.def.genre }); }
          const brut = JSON.stringify(rep);
          const trouverCats = o => (o && typeof o === 'object') ? (Array.isArray(o.categories) ? o.categories : Object.values(o).map(trouverCats).find(Boolean)) : null;
          const cat = l.nature === 'resultat' ? (trouverCats(rep) || []).find(c => normCodeGalaxy(c.categorie) === normCodeGalaxy(l.code)) : null;
          const suivie = (/"cochee_suivie":\s*"?1/.test(brut) || Number(cat?.suivi) === 1) ? ' — catégorie cochée ✓' : (l.nature === 'resultat' && confirmer ? ' — ⚠ catégorie non cochée dans Galaxy' : '');
          statut(l, (confirmer ? 'envoyé ✓' : 'contrôle OK ✓') + suivie, 'ok');
        } catch (e) { erreurs++; statut(l, '✗ ' + e.message, 'ko'); }
      }
      $('#btn-env-controle').disabled = false;
      if (!confirmer) { $('#btn-env-reel').disabled = erreurs > 0 || !aEnvoyer.length; toast(erreurs ? `Contrôle : ${erreurs} erreur(s) — corrige avant d'envoyer` : 'Contrôle sans erreur : tu peux envoyer', erreurs ? 'erreur' : 'ok', 5000); }
      else { toast(erreurs ? `Envoi terminé avec ${erreurs} erreur(s)` : 'Envoi terminé', erreurs ? 'erreur' : 'ok', 6000); }
    };
    document.querySelectorAll('.env-coche').forEach(c => c.addEventListener('change', () => { $('#btn-env-reel').disabled = true; }));   // toute modification impose un nouveau contrôle
    $('#btn-env-controle').onclick = () => lancer(false);
    $('#btn-env-reel').onclick = () => {
      const n = choisies(), nr = n.filter(l => l.nature === 'resultat').length, nd = n.filter(l => l.nature === 'document').length;
      if (!confirmer_envoi_galaxy(nr, nd, s.numero_session_galaxy)) return;
      lancer(true);
    };
  } catch (e) { fermerModale(); erreurSupabase('Préparation de l\'envoi Galaxy', e); }
}

function confirmer_envoi_galaxy(nr, nd, numero) {
  return confirm(`ENVOI RÉEL vers Galaxy (session ${numero}) :\n- ${nr} résultat(s) de titre\n- ${nd} document(s) PDF déposé(s)\n\nGalaxy enregistrera ces données. Continuer ?`);
}
