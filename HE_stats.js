/* HE_stats.js — Tableau de bord de statistiques (2026-12-07)
 * - Organisme > Statistiques (admin + secrétariat) : chiffres de tout l'organisme, filtre formateur facultatif.
 * - « Mon compte » : bloc « Mes chiffres » pour chaque formateur (le serveur force auth.uid()).
 * Données : fonctions SQL habelec.statistiques() et habelec.statistiques_detail() (patch_2026-12-07_statistiques.sql).
 * RETOUR ARRIÈRE : supprimer ce fichier + ses références (index.html, sw.js, HE_app.js 'statistiques'). */

function _statPct(a, b) { return b ? Math.round(100 * a / b) + ' %' : '—'; }
function _statTuile(valeur, libelle) { return `<div class="stat-tuile"><strong>${esc(String(valeur))}</strong><span>${esc(libelle)}</span></div>`; }
function _statBarres(lignes) {
  const max = Math.max(1, ...lignes.map(l => l.v));
  return `<div class="stat-barres">${lignes.map(l => `<div class="stat-barre"><span class="stat-lib">${esc(l.l)}</span>
    <span class="stat-piste"><span class="stat-rempli" style="width:${Math.round(100 * l.v / max)}%"></span></span><span class="stat-val">${l.v}</span></div>`).join('')}</div>`;
}
function _statPeriodeDefaut() {
  const a = new Date().getFullYear();
  return { debut: `${a}-01-01`, fin: `${a}-12-31` };
}

function _statHtml(d, org) {
  const k = d.kpi || {}, su = d.suivi || {};
  const tuiles = [
    _statTuile(k.sessions || 0, 'sessions'), _statTuile(k.stagiaires || 0, 'stagiaires'),
    _statTuile(`${k.initial || 0} / ${k.recyclage || 0}`, 'initial / recyclage'),
    _statTuile(k.titres || 0, 'titres examinés'),
    _statTuile(_statPct(k.favorables || 0, (k.favorables || 0) + (k.defavorables || 0)), 'réussite (avis favorables)'),
    _statTuile(k.taux_moyen_theorie != null ? Math.round(k.taux_moyen_theorie) + ' %' : '—', 'note moyenne théorie'),
  ].join('');
  const suivi = [
    ['avis_en_attente', 'avis en attente'], ['sessions_a_cloturer', 'sessions à clôturer'],
    ['sessions_non_envoyees_secretariat', 'sessions non envoyées au secrétariat'],
    ['sessions_galaxy_a_envoyer', 'sessions à envoyer à Galaxy'], ['envois_galaxy_en_erreur', 'envois Galaxy en erreur'],
    ['archivees', 'sessions archivées']].map(([c, l]) => `<li class="${su[c] ? 'stat-alerte' : ''}"><strong>${su[c] || 0}</strong> ${l}</li>`).join('');
  const mois = (d.par_mois || []).map(m => ({ l: m.mois, v: m.stagiaires || 0 }));
  const titres = (d.par_titre || []).map(t => `<tr><td data-label="Titre">${esc(t.code)} — ${esc(t.libelle || '')}</td>
    <td data-label="Examinés">${t.total}</td><td data-label="Favorables">${t.fav}</td><td data-label="Défavorables">${t.def}</td>
    <td data-label="En attente">${t.att}</td><td data-label="Réussite">${_statPct(t.fav, t.fav + t.def)}</td>
    <td data-label="Théorie KO">${t.theorie_ko}</td><td data-label="Pratique KO">${t.pratique_ko}</td></tr>`).join('');
  const form = (d.par_formateur || []).map(f => `<tr><td data-label="Formateur">${esc(f.nom || '')}</td><td data-label="Sessions">${f.sessions}</td>
    <td data-label="Stagiaires">${f.stagiaires}</td><td data-label="Titres">${f.titres}</td><td data-label="Réussite">${_statPct(f.fav, f.fav + f.def)}</td></tr>`).join('');
  const themes = (d.themes || []).map(t => `<tr><td data-label="Thème">${esc(t.libelle || t.code)}</td><td data-label="Réponses">${t.reponses}</td>
    <td data-label="Fausses">${t.fausses}</td><td data-label="Taux d'erreur">${t.taux_erreur != null ? Math.round(t.taux_erreur) + ' %' : '—'}</td></tr>`).join('');
  const rat = (d.questions_ratees || []).map(q => `<tr><td data-label="N°">${esc(String(q.numero ?? ''))}</td><td data-label="Question">${esc((q.enonce || '').slice(0, 140))}</td>
    <td data-label="Réponses">${q.reponses}</td><td data-label="Fausses">${q.fausses}</td></tr>`).join('');
  const T = (h, rows) => rows ? `<table class="tableau cartes-mobile"><thead><tr>${h.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>` : '<p class="aide">Aucune donnée sur la période.</p>';
  return `<div class="stat-tuiles">${tuiles}</div>
    <section class="carte"><h3>Suivi administratif</h3><ul class="stat-suivi">${suivi}</ul></section>
    <section class="carte"><h3>Activité — stagiaires par mois</h3>${mois.length ? _statBarres(mois) : '<p class="aide">Aucune donnée sur la période.</p>'}</section>
    <section class="carte"><h3>Réussite par titre</h3>${T(['Titre', 'Examinés', 'Favorables', 'Défavorables', 'En attente', 'Réussite', 'Théorie KO', 'Pratique KO'], titres)}</section>
    ${org ? `<section class="carte"><h3>Titres et réussite par formateur</h3>${T(['Formateur', 'Sessions', 'Stagiaires', 'Titres', 'Réussite'], form)}</section>` : ''}
    <section class="carte"><h3>Qualité des QCM — thèmes</h3>${T(['Thème', 'Réponses', 'Fausses', "Taux d'erreur"], themes)}</section>
    <section class="carte"><h3>Questions les plus ratées</h3>${T(['N°', 'Question', 'Réponses', 'Fausses'], rat)}</section>`;
}

async function _statCharger(cible, debut, fin, formateur, org) {
  cible.innerHTML = '<p class="chargement">Calcul des statistiques…</p>';
  const { data, error } = await sb.rpc('statistiques', { p_debut: debut, p_fin: fin, p_formateur: formateur || null });
  if (error) { cible.innerHTML = ''; return erreurSupabase('Statistiques', error); }
  cible.innerHTML = _statHtml(data || {}, org);
}

async function _statExportCsv(debut, fin, formateur) {
  const { data, error } = await sb.rpc('statistiques_detail', { p_debut: debut, p_fin: fin, p_formateur: formateur || null });
  if (error) return erreurSupabase('Export des statistiques', error);
  const cols = ['session_intitule', 'date_debut', 'formateur', 'nom', 'prenom', 'recyclage', 'titre', 'theorie_ok', 'pratique_ok', 'avis'];
  const cel = v => { const s = v == null ? '' : v === true ? 'oui' : v === false ? 'non' : String(v); return '"' + s.replace(/"/g, '""') + '"'; };
  const csv = '﻿' + cols.join(';') + '\r\n' + (data || []).map(r => cols.map(c => cel(r[c])).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `statistiques_${debut}_${fin}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function _statBarreFiltres(p, formateurs) {
  return `<div class="stat-filtres">
    <label>Du <input type="date" class="stat-debut" value="${p.debut}"></label>
    <label>au <input type="date" class="stat-fin" value="${p.fin}"></label>
    ${formateurs ? `<label>Formateur <select class="stat-formateur"><option value="">Tous</option>${formateurs.map(f => `<option value="${f.id}">${esc((f.prenom || '') + ' ' + (f.nom || ''))}</option>`).join('')}</select></label>` : ''}
    <button type="button" class="stat-maj">Actualiser</button>
    <button type="button" class="stat-csv">⬇ Export CSV</button></div>`;
}

function _statBrancher(zone, org) {
  const lire = () => ({ d: zone.querySelector('.stat-debut').value, f: zone.querySelector('.stat-fin').value,
    fo: zone.querySelector('.stat-formateur')?.value || null });
  const cible = zone.querySelector('.stat-resultat');
  const maj = () => { const v = lire(); if (!v.d || !v.f || v.d > v.f) return toast('Période invalide'); _statCharger(cible, v.d, v.f, v.fo, org && !v.fo); };
  zone.querySelector('.stat-maj').addEventListener('click', maj);
  zone.querySelector('.stat-csv').addEventListener('click', () => { const v = lire(); _statExportCsv(v.d, v.f, v.fo); });
  zone.querySelectorAll('.stat-debut,.stat-fin,.stat-formateur').forEach(e => e.addEventListener('change', maj));
  maj();
}

async function rendreStatistiques(zone) {
  const p = _statPeriodeDefaut();
  const { data: formateurs } = await sb.from('formateurs').select('id,nom,prenom').order('nom');
  zone.innerHTML = `<div class="barre-actions"><h2>Statistiques</h2></div>${_statBarreFiltres(p, formateurs || [])}<div class="stat-resultat"></div>`;
  _statBrancher(zone, true);
}

/** Bloc « Mes chiffres » ajouté à l'écran Mon compte (chaque formateur voit ses propres chiffres). */
function rendreMesChiffres(zone) {
  const bloc = document.createElement('section');
  bloc.className = 'carte stat-mes-chiffres';
  bloc.innerHTML = `<h3>Mes chiffres</h3>${_statBarreFiltres(_statPeriodeDefaut(), null)}<div class="stat-resultat"></div>`;
  zone.appendChild(bloc);
  _statBrancher(bloc, false);
}
