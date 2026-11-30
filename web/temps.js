// temps.js — dates locales (Europe/Paris) : calendrier pur, sans millisecondes.
//
// Les repas portent une date locale « AAAA-MM-JJ » et une heure « HH:MM ». Tous les calculs de période
// se font sur ces dates (arithmétique de calendrier en UTC pur) : le passage heure d'été/hiver ne peut donc
// ni perdre ni doubler un jour. La seule conversion instant → date locale est `dateLocale(now)`,
// où `now` est TOUJOURS injecté (jamais d'horloge implicite).

export const FUSEAU = 'Europe/Paris';
const RE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_HEURE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MS_JOUR = 86_400_000;

/** @param {unknown} s @returns {boolean} vrai pour une date calendaire réelle « AAAA-MM-JJ ». */
export function estDate(s) {
  if (typeof s !== 'string') return false;
  const m = RE_DATE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** @param {unknown} s @returns {boolean} vrai pour « HH:MM » (00:00–23:59). */
export function estHeure(s) {
  return typeof s === 'string' && RE_HEURE.test(s);
}

/** @param {string} date @returns {number} jours depuis 1970-01-01 (calendrier pur). */
function jourNumero(date) {
  const m = RE_DATE.exec(date);
  if (!m || !estDate(date)) throw new RangeError(`date invalide : ${date}`);
  return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_JOUR);
}

/** @param {number} n @returns {string} */
function depuisNumero(n) {
  return new Date(n * MS_JOUR).toISOString().slice(0, 10);
}

/** Ajoute `n` jours (négatif accepté) à une date locale. */
export function ajouteJours(date, n) {
  return depuisNumero(jourNumero(date) + n);
}

/** Nombre de jours entre deux dates (fin − début ; 0 si identiques). */
export function joursEntre(debut, fin) {
  return jourNumero(fin) - jourNumero(debut);
}

/** Toutes les dates de `debut` à `fin` incluses ([] si fin < debut). */
export function plage(debut, fin) {
  const a = jourNumero(debut);
  const b = jourNumero(fin);
  const out = [];
  for (let i = a; i <= b; i++) out.push(depuisNumero(i));
  return out;
}

/** Jour de semaine, lundi = 0 … dimanche = 6. */
export function jourSemaine(date) {
  // 1970-01-01 était un jeudi (3).
  return (((jourNumero(date) + 3) % 7) + 7) % 7;
}

/** Semaine lundi→dimanche contenant `date`. */
export function semaine(date) {
  const debut = ajouteJours(date, -jourSemaine(date));
  return { debut, fin: ajouteJours(debut, 6) };
}

/** Mois calendaire contenant `date`. */
export function mois(date) {
  if (!estDate(date)) throw new RangeError(`date invalide : ${date}`);
  const [y, m] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))];
  const debut = `${date.slice(0, 7)}-01`;
  const fin = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { debut, fin };
}

/** Période de même longueur juste avant [debut, fin] (pour les comparaisons). */
export function periodePrecedente(debut, fin) {
  const n = joursEntre(debut, fin) + 1;
  return { debut: ajouteJours(debut, -n), fin: ajouteJours(debut, -1) };
}

/**
 * Date et heure locales d'un instant.
 * @param {Date|number|string} now instant injecté
 * @param {string} [fuseau]
 * @returns {{ date: string, heure: string }}
 */
export function maintenant(now, fuseau = FUSEAU) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) throw new RangeError('instant invalide');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: fuseau, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, heure: `${get('hour')}:${get('minute')}` };
}

/** Date locale (AAAA-MM-JJ) d'un instant. */
export function dateLocale(now, fuseau = FUSEAU) {
  return maintenant(now, fuseau).date;
}

/** Heure locale (HH:MM) d'un instant. */
export function heureLocale(now, fuseau = FUSEAU) {
  return maintenant(now, fuseau).heure;
}

const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** « lundi 12 janvier » (+ année si `avecAnnee`). */
export function libelleDate(date, avecAnnee = false) {
  const base = `${JOURS[jourSemaine(date)]} ${Number(date.slice(8, 10))} ${MOIS[Number(date.slice(5, 7)) - 1]}`;
  return avecAnnee ? `${base} ${date.slice(0, 4)}` : base;
}
