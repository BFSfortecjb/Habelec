/* =====================================================================
   HE_entrainement.js — QCM de positionnement (entraînement libre)
   2026-11-03 : parcours dissociés — QR permanent = grille de titres BT | HT ;
   QR de session = choix du nom, QCM tiré sur les titres de la fiche.
   (2026-09-03, demande de Jeremy)

   Route #entrainement (à ne pas confondre avec #stagiaire, l'examen réel) :
   le stagiaire choisit le(s) titre(s) visé(s) et s'entraîne sur des
   questions tirées sur les mêmes bases que l'examen (Annexe D.3), mais
   avec la bonne réponse et l'explication affichées immédiatement après
   chaque question. Rien n'est enregistré côté serveur — aucun impact sur
   le dossier du stagiaire ni sur son évaluation officielle. Accessible par
   un QR code distinct de celui de l'examen, avec le code d'une session
   (juste pour retrouver l'intitulé affiché à l'écran) — ou, depuis le
   2026-09-09 (demande de Jeremy), totalement hors session : en laissant
   le code vide (ou via le lien permanent #entrainement sans ?code=,
   affiché dans l'onglet Organisme), pour un accès d'entraînement
   permanent, valable en toutes circonstances.

   2026-09-09 (demande de Jeremy) : quand ce QCM de positionnement est fait
   DANS une session (code renseigné), il est désormais lié au stagiaire qui
   s'entraîne (choix de son nom, comme à l'accueil de l'examen réel) et le
   résultat est conservé (habelec.enregistrer_positionnement) pour que le
   formateur puisse le consulter et repérer des axes d'amélioration (voir
   HE_app.js, action "📊 Positionnement"). Hors session (accès permanent,
   code vide), rien n'est identifiable ni conservé — comme avant.
   ===================================================================== */

const ENT = { code: null, jeton: null, session: null, questions: [], index: 0, symboles: null, stagiaires: null };

// 2026-09-29 (demande de Jeremy) : certains stagiaires actualisent la page
// par erreur pendant le QCM de positionnement et perdent leur progression.
// On la met en cache dans le navigateur (localStorage) le temps de finir,
// sur le même principe que le cache de l'examen réel (voir HE_qcm.js).
const CLE_CACHE_ENTRAINEMENT = 'habelec_cache_entrainement';

function sauvegarderCacheEntrainement() {
  try {
    localStorage.setItem(CLE_CACHE_ENTRAINEMENT, JSON.stringify({
      code: ENT.code, jeton: ENT.jeton, session: ENT.session,
      symbolesChoisis: ENT.symbolesChoisis, questions: ENT.questions, index: ENT.index,
    }));
  } catch (e) { /* silencieux — le cache n'est qu'un confort, jamais bloquant */ }
}

function restaurerCacheEntrainement() {
  try {
    const brut = localStorage.getItem(CLE_CACHE_ENTRAINEMENT);
    if (!brut) return false;
    const c = JSON.parse(brut);
    if (!c || !Array.isArray(c.questions) || !c.questions.length) return false;
    ENT.code = c.code; ENT.jeton = c.jeton; ENT.session = c.session;
    ENT.symbolesChoisis = c.symbolesChoisis; ENT.questions = c.questions;
    ENT.index = c.index || 0;
    return true;
  } catch (e) { return false; }
}

function effacerCacheEntrainement() {
  try { localStorage.removeItem(CLE_CACHE_ENTRAINEMENT); } catch (e) { /* silencieux */ }
}

async function ecranEntrainement(cible) {
  const codePrerempli = new URLSearchParams(location.hash.split('?')[1] || '').get('code');
  if (!ENT.code && codePrerempli) ENT.code = codePrerempli.toUpperCase();
  if (ENT.questions.length) return rendreQuestionEntrainement(cible);
  if (restaurerCacheEntrainement()) return rendreQuestionEntrainement(cible);

  // 2026-11-03 (demande de Jeremy) : deux parcours dissociés.
  //  - avec un code de session (QR de la session) : on ne demande plus les
  //    titres, le stagiaire touche son nom et le QCM est tiré sur les titres
  //    déjà renseignés dans sa fiche (comme pour l'examen) ;
  //  - sans code (QR permanent) : choix des titres, présentés en grille
  //    BT | HT et classés par fonction.
  if (ENT.code) return chargerStagiairesPositionnement(cible);

  // 2026-09-04 (correctif) : pas de S.referentiel ici (visiteur sans compte,
  // RLS) — fonction dédiée en lecture seule. 2026-11-03 : liste_symboles_grille
  // ajoute domaine / ordre / fonction pour classer l'affichage.
  if (!ENT.symboles) {
    cible.innerHTML = '<div class="stagiaire-accueil"><p class="sous-titre">Chargement…</p></div>';
    try {
      ENT.symboles = await rpc('liste_symboles_grille');
    } catch (e) {
      ENT.symboles = [];
      erreurSupabase('Chargement des titres', e);
    }
  }
  rendreChoixTitresEntrainement(cible);
}

async function chargerStagiairesPositionnement(cible) {
  cible.innerHTML = '<div class="stagiaire-accueil"><p class="sous-titre">Chargement…</p></div>';
  try {
    // Libellés lisibles des titres (BE Manœuvre plutôt que BE_MANOEUVRE).
    if (!ENT.symboles) ENT.symboles = await rpc('liste_symboles_grille').catch(() => null);
    ENT.stagiaires = await rpc('liste_stagiaires_positionnement', { p_code: ENT.code });
  } catch (e) {
    ENT.code = null;
    erreurSupabase('Chargement de la liste des stagiaires', e);
    return ecranEntrainement(cible);
  }
  if (!ENT.stagiaires.length) {
    toast('Code de session inconnu, ou session sans stagiaire', 'erreur');
    ENT.code = null;
    return ecranEntrainement(cible);
  }
  rendreChoixStagiaireEntrainement(cible);
}

// Libellé court pour la grille (la ligne indique déjà la fonction).
function libelleCourtTitre(sy) {
  return (sy.libelle || '').replace(/\s*\(chargé de chantier\)/i, '');
}

function rendreGrilleTitres(symboles) {
  const groupes = [['non_electrique', 'Non électrique'], ['bf_hf', 'BF / HF'], ['electrique', 'Électrique'], ['photovoltaique', 'Photovoltaïque']];
  return groupes.map(([ordre, titre]) => {
    const du_groupe = symboles.filter(s => s.ordre === ordre);
    if (!du_groupe.length) return '';
    const roles = [];
    du_groupe.forEach(s => { if (!roles.includes(s.role)) roles.push(s.role); });
    // Ordre d'affichage des fonctions (indépendant de la numérotation en base).
    const ORDRE_ROLES = ['Exécutant', 'Chargé de chantier', 'Chargé de travaux',
      "Chargé d'intervention BT", 'Chargé de consignation', "Chargé d'opérations"];
    const rang = r => { const i = ORDRE_ROLES.indexOf(r); return i < 0 ? 99 : i; };
    roles.sort((a, b) => rang(a) - rang(b));
    const cellule = (role, dom) => {
      const l = du_groupe.filter(s => s.role === role && s.domaine === dom);
      return l.length
        ? l.map(sy => `<label class="puce-titre"><input type="checkbox" name="symbole" value="${esc(sy.code)}"><span>${esc(libelleCourtTitre(sy))}</span></label>`).join('')
        : '<span class="vide-titre">—</span>';
    };
    return `<div class="titre-groupe">${titre}</div>` + roles.map(role => `
      <div class="ligne-titres"><div class="role-titre">${esc(role)}</div>
        <div class="cel-titres bt">${cellule(role, 'BT')}</div>
        <div class="cel-titres ht">${cellule(role, 'HT')}</div></div>`).join('');
  }).join('');
}

function rendreChoixTitresEntrainement(cible) {
  const symboles = ENT.symboles || [];
  cible.innerHTML = `
    <div class="stagiaire-accueil">
      <h1>QCM d'entraînement</h1>
      <p class="sous-titre">Entraînement libre — la bonne réponse s'affiche après chaque question.
        Ça ne compte pas pour ton évaluation officielle.</p>
      <form id="form-entrainement" class="carte">
        <p class="aide"><b>Titre(s) visé(s)</b> — touche pour choisir</p>
        ${symboles.length
          ? `<div class="grille-titres">
               <div class="ent-titres"><div></div><div>BT</div><div>HT</div></div>
               ${rendreGrilleTitres(symboles)}
             </div>`
          : '<p class="aide">Impossible de charger la liste des titres — vérifie ta connexion et recharge la page.</p>'}
        <button class="principal" type="submit">Continuer</button>
        <p class="lien-session"><a href="#" id="lien-code-session">J'ai un code de session</a></p>
        <div id="bloc-code-session" hidden>
          <label>Code de la session
            <input id="saisie-code-session" maxlength="10" autocapitalize="characters" autocomplete="off" class="saisie-code"></label>
          <button type="button" class="principal" id="valider-code-session">Valider le code</button>
        </div>
      </form>
    </div>`;

  $('#lien-code-session').addEventListener('click', ev => {
    ev.preventDefault();
    $('#bloc-code-session').hidden = false;
    $('#saisie-code-session').focus();
  });
  $('#valider-code-session').addEventListener('click', async () => {
    const code = $('#saisie-code-session').value.trim().toUpperCase();
    if (!code) return toast('Saisis le code de ta session', 'erreur');
    ENT.code = code;
    await chargerStagiairesPositionnement($('#ecran'));
  });

  $('#form-entrainement').addEventListener('submit', async ev => {
    ev.preventDefault();
    const symboles = $$('input[name="symbole"]:checked').map(i => i.value);
    if (!symboles.length) return toast('Choisis au moins un titre', 'erreur');
    ENT.symbolesChoisis = symboles;
    ENT.code = null;
    ENT.jeton = null;
    await lancerTirageEntrainement();
  });
}

function rendreChoixStagiaireEntrainement(cible) {
  const libelles = {};
  (ENT.symboles || []).forEach(s => { libelles[s.code] = s.libelle; });
  cible.innerHTML = `
    <div class="stagiaire-accueil">
      <h1>Qui passe le positionnement ?</h1>
      <p class="sous-titre">Touche ton nom. Ton résultat sera visible par ton formateur, pour t'aider à progresser —
        ça ne compte pas pour ton évaluation officielle.</p>
      <div class="grille-noms">
        ${ENT.stagiaires.map(s => {
          const titres = (s.symboles || []).map(c => esc(libelles[c] || c)).join(' · ');
          const sans = !(s.symboles || []).length;
          return `<button class="nom${s.recyclage ? ' nom-recyclage' : ''}${sans ? ' nom-sans-titre' : ''}"
            title="${s.recyclage ? 'Recyclage' : 'Formation initiale'}" ${sans ? 'disabled' : ''}
            onclick="choisirStagiaireEntrainement('${esc(s.jeton)}')">${esc(s.nom)} ${esc(s.prenom)}
            <small>${sans ? 'Ton formateur doit d\'abord renseigner tes titres' : titres}</small></button>`;
        }).join('')}
      </div>
      <p class="lien-session"><a href="#entrainement" onclick="event.preventDefault();ENT.code=null;ENT.stagiaires=null;history.replaceState(null,'','#entrainement');ecranEntrainement($('#ecran'));">Entraînement libre sans session</a></p>
    </div>`;
}

async function choisirStagiaireEntrainement(jeton) {
  ENT.jeton = jeton;
  await lancerTirageEntrainement();
}

async function lancerTirageEntrainement() {
  effacerCacheEntrainement();
  try {
    const res = ENT.jeton
      ? await rpc('tirage_positionnement_stagiaire', { p_jeton: ENT.jeton })
      : await rpc('tirage_positionnement', { p_code: null, p_symboles: ENT.symbolesChoisis });
    if (ENT.jeton) ENT.symbolesChoisis = res.symboles || [];
    ENT.questions = (res.questions || []).map(q => ({ ...q, choix: [], corrige: false }));
    ENT.session = res.session;
    ENT.index = 0;
    if (!ENT.questions.length) return toast('Aucune question disponible pour ce choix', 'erreur');
    sauvegarderCacheEntrainement();
    rendreQuestionEntrainement($('#ecran'));
  } catch (e) { erreurSupabase('Tirage du QCM de positionnement', e); }
}

function reponseCorrecte(q) {
  const bonnesIds = q.reponses.filter(r => r.correcte).map(r => r.id);
  return bonnesIds.length > 0
    && bonnesIds.every(id => q.choix.includes(id))
    && q.choix.every(id => bonnesIds.includes(id));
}

function rendreQuestionEntrainement(cible) {
  const qs = ENT.questions;
  const q = qs[ENT.index];

  cible.innerHTML = `
    <div class="passation">
      <header class="entete-passation">
        <div>${esc(ENT.session || '')} — entraînement</div>
        <div class="progression">
          <div class="jauge"><div style="width:${(ENT.index / qs.length) * 100}%"></div></div>
          <span>Question ${ENT.index + 1}/${qs.length}</span>
        </div>
      </header>

      <article class="question">
        <div class="numero">Question ${ENT.index + 1} sur ${qs.length}
          ${q.fondamentale ? '<span class="puce fond">Question fondamentale</span>' : ''}</div>
        <h2>${esc(q.enonce)}${q.choix_multiple
          ? ` <span class="badge-nb-reponses">(${q.reponses.filter(r => r.correcte).length} RÉPONSES)</span>` : ''}</h2>
        ${q.image_url ? `<img class="vignette-question-qcm" src="${esc(q.image_url)}" alt="Illustration de la question — toucher pour agrandir"
          role="button" tabindex="0" onclick="agrandirImageQcm(this.src)" onkeydown="if(event.key==='Enter')agrandirImageQcm(this.src)">` : ''}
        ${q.choix_multiple ? `<p class="aide">Coche exactement ${q.reponses.filter(r => r.correcte).length} réponse(s).</p>` : ''}
        <div class="propositions">${q.reponses.map(r => {
          const cochee = q.choix.includes(r.id);
          let classe = 'proposition';
          if (q.corrige) {
            if (r.correcte) classe += ' bonne';
            else if (cochee) classe += ' mauvaise';
          } else if (cochee) classe += ' choisie';
          return `<label class="${classe}">
            <input type="${q.choix_multiple ? 'checkbox' : 'radio'}" name="rep" value="${r.id}"
              ${cochee ? 'checked' : ''} ${q.corrige ? 'disabled' : ''}>
            <span>${q.corrige && r.correcte ? '<b class="marque-ok">✔ Bonne réponse —</b> ' : q.corrige && cochee ? '<b class="marque-ko">✘ Incorrecte —</b> ' : ''}${esc(r.libelle)}</span></label>`;
        }).join('')}</div>
        ${q.corrige ? `<div class="correction-entrainement">
          <p>${reponseCorrecte(q) ? '<b class="ok">✔ Bonne réponse</b>' : '<b class="ko">✘ Réponse incorrecte</b>'}</p>
          ${q.explication ? `<p class="explication">${esc(q.explication)}</p>` : ''}
        </div>` : ''}
      </article>

      <footer class="barre-passation">
        <div class="barre-passation-in">
          <button ${ENT.index === 0 ? 'disabled' : ''} onclick="naviguerEntrainement(-1)" aria-label="Question précédente">← Préc.</button>
          <button class="liste-q" onclick="ouvrirListeEntrainement()" aria-label="Liste des questions">
            Liste<br><b>${ENT.index + 1} / ${qs.length}</b></button>
          ${!q.corrige
            ? `<button class="principal" onclick="corrigerQuestionEntrainement()">Vérifier</button>`
            : ENT.index === qs.length - 1
              ? `<button class="principal" onclick="finEntrainement()">Voir le résultat</button>`
              : `<button class="principal" onclick="naviguerEntrainement(1)" aria-label="Question suivante">Suivante →</button>`}
        </div>
      </footer>
    </div>`;

  $$('.propositions input').forEach(i => i.addEventListener('change', () => {
    q.choix = $$('.propositions input:checked').map(x => x.value);
    sauvegarderCacheEntrainement();
  }));
}

function corrigerQuestionEntrainement() {
  const q = ENT.questions[ENT.index];
  if (!q.choix.length) return toast('Choisis au moins une réponse', 'erreur');
  q.corrige = true;
  sauvegarderCacheEntrainement();
  rendreQuestionEntrainement($('#ecran'));
}

/** Liste des questions (2026-12-07) : ✔ réussie, ✘ ratée, pointillés = pas encore vérifiée. */
function ouvrirListeEntrainement() {
  const qs = ENT.questions;
  const faites = qs.filter(x => x.corrige).length;
  ouvrirModale('Questions', `
    <p class="aide">${faites} vérifiée${faites > 1 ? 's' : ''}, ${qs.length - faites} à faire. ✔ réussie · ✘ ratée · pointillés = pas encore vérifiée.</p>
    <div class="liste-questions">${qs.map((x, i) => {
      const etat = !x.corrige ? 'afaire' : reponseCorrecte(x) ? 'faite' : 'ratee';
      const txt = !x.corrige ? 'pas encore vérifiée' : reponseCorrecte(x) ? 'réussie' : 'ratée';
      return `<button class="case-q ${etat} ${i === ENT.index ? 'courante' : ''}"
        aria-label="Question ${i + 1}, ${txt}${i === ENT.index ? ', en cours' : ''}"
        onclick="fermerModale(); allerEntrainement(${i})">${etat === 'faite' ? '✔ ' : etat === 'ratee' ? '✘ ' : ''}${i + 1}</button>`;
    }).join('')}</div>
    <div class="pied-modale"><button class="principal" onclick="fermerModale()">Retour à la question ${ENT.index + 1}</button></div>`);
}
function allerEntrainement(i) {
  ENT.index = Math.max(0, Math.min(ENT.questions.length - 1, i));
  sauvegarderCacheEntrainement();
  rendreQuestionEntrainement($('#ecran'));
}

function naviguerEntrainement(delta) {
  ENT.index = Math.max(0, Math.min(ENT.questions.length - 1, ENT.index + delta));
  sauvegarderCacheEntrainement();
  rendreQuestionEntrainement($('#ecran'));
}

async function finEntrainement() {
  effacerCacheEntrainement();
  const qs = ENT.questions;
  const bonnes = qs.filter(reponseCorrecte).length;
  const fondEchouees = qs.filter(q => q.fondamentale && !reponseCorrecte(q)).length;

  $('#ecran').innerHTML = `
    <div class="stagiaire-accueil">
      <h1>Résultat de l'entraînement</h1>
      <div class="carte">
        <p><b>${bonnes} / ${qs.length}</b> bonnes réponses (${Math.round(bonnes / qs.length * 100)} %)</p>
        ${fondEchouees ? `<p class="ko">${fondEchouees} question(s) fondamentale(s) ratée(s)</p>` : ''}
        ${ENT.jeton
          ? '<p class="aide">Résultat transmis à ton formateur (n\'a aucun impact sur ton évaluation officielle).</p>'
          : '<p class="aide">Cet entraînement n\'est pas enregistré et n\'a aucun impact sur ton évaluation officielle.</p>'}
        <button class="principal" onclick="recommencerEntrainement()">Recommencer</button>
      </div>
    </div>`;

  // Conservation du résultat uniquement quand l'entraînement a été fait
  // DANS une session, avec un stagiaire identifié (voir en-tête de fichier).
  if (ENT.jeton) {
    const questionsPourFormateur = qs.map(q => ({
      question_id: q.question_id,
      theme_code: q.theme_code,
      enonce: q.enonce,
      fondamentale: q.fondamentale,
      choix_multiple: q.choix_multiple,
      explication: q.explication || null,
      correcte: reponseCorrecte(q),
      reponse_donnee: q.reponses.filter(r => q.choix.includes(r.id)).map(r => r.libelle),
      bonne_reponse: q.reponses.filter(r => r.correcte).map(r => r.libelle),
    }));
    try {
      await rpc('enregistrer_positionnement', {
        p_jeton: ENT.jeton, p_symboles: ENT.symbolesChoisis, p_questions: questionsPourFormateur,
      });
    } catch (e) {
      // Ne bloque jamais l'affichage du résultat au stagiaire pour un souci
      // d'enregistrement côté serveur — juste un journal technique.
      DEBUG.erreur('Enregistrement du positionnement', e.message || e);
    }
  }
}

function recommencerEntrainement() {
  effacerCacheEntrainement();
  ENT.questions = [];
  ENT.index = 0;
  ENT.jeton = null;
  ecranEntrainement($('#ecran'));
}
