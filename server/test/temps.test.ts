import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plage, ajouteJours, semaine, mois, dateLocale, heureLocale, jourSemaine, estDate, joursEntre, periodePrecedente } from '../../web/temps.js';
import { emptyState, applyOp } from '../../web/logique.js';
import { bilanPeriode } from '../../web/rapports.js';
import { op, ligne, repas } from './aide.ts';

test('dates : validité calendaire et arithmétique', () => {
  assert.equal(estDate('2026-02-29'), false);
  assert.equal(estDate('2028-02-29'), true);
  assert.equal(ajouteJours('2026-12-31', 1), '2027-01-01');
  assert.equal(ajouteJours('2026-03-01', -1), '2026-02-28');
  assert.equal(joursEntre('2026-11-01', '2026-11-30'), 29);
});

test('semaine lundi→dimanche et mois', () => {
  assert.equal(jourSemaine('2026-11-30'), 0, 'le 30/11/2026 est un lundi');
  assert.deepEqual(semaine('2026-11-29'), { debut: '2026-11-23', fin: '2026-11-29' });
  assert.deepEqual(semaine('2026-11-30'), { debut: '2026-11-30', fin: '2026-12-06' });
  assert.deepEqual(mois('2028-02-10'), { debut: '2028-02-01', fin: '2028-02-29' });
  assert.deepEqual(periodePrecedente('2026-11-23', '2026-11-29'), { debut: '2026-11-16', fin: '2026-11-22' });
});

test('instant → date locale Paris (heure d\'été)', () => {
  assert.equal(dateLocale(new Date('2026-07-14T22:30:00Z')), '2026-07-15');
  assert.equal(heureLocale(new Date('2026-07-14T22:30:00Z')), '00:30');
});

test('passage à l\'heure d\'été (dimanche 29 mars 2026) : ni jour perdu ni doublé', () => {
  assert.equal(jourSemaine('2026-03-29'), 6);
  assert.equal(dateLocale(new Date('2026-03-28T23:30:00Z')), '2026-03-29'); // 00:30 CET
  assert.equal(dateLocale(new Date('2026-03-29T21:59:00Z')), '2026-03-29'); // 23:59 CEST (journée de 23 h)
  assert.equal(dateLocale(new Date('2026-03-29T22:00:00Z')), '2026-03-30'); // minuit CEST
  const jours = plage('2026-03-27', '2026-03-31');
  assert.deepEqual(jours, ['2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30', '2026-03-31']);
  assert.equal(plage(mois('2026-03-15').debut, mois('2026-03-15').fin).length, 31);
});

test('passage à l\'heure d\'hiver (dimanche 25 octobre 2026) : ni jour perdu ni doublé', () => {
  assert.equal(jourSemaine('2026-10-25'), 6);
  assert.equal(dateLocale(new Date('2026-10-24T22:00:00Z')), '2026-10-25'); // minuit CEST
  assert.equal(dateLocale(new Date('2026-10-25T22:30:00Z')), '2026-10-25'); // 23:30 CET (journée de 25 h)
  assert.equal(dateLocale(new Date('2026-10-25T23:00:00Z')), '2026-10-26');
  const jours = plage('2026-10-24', '2026-10-26');
  assert.deepEqual(jours, ['2026-10-24', '2026-10-25', '2026-10-26']);
  assert.equal(plage(mois('2026-10-15').debut, mois('2026-10-15').fin).length, 31);
  assert.equal(new Set(plage('2026-10-01', '2026-10-31')).size, 31);
});

test('un repas du jour de changement d\'heure est compté une seule fois, la semaine compte 7 jours', () => {
  for (const jour of ['2026-03-29', '2026-10-25']) {
    const s = emptyState();
    applyOp(s, op('meal.add', { meal: repas('m1', jour, [ligne('l1')]) }));
    const sem = semaine(jour);
    const b = bilanPeriode(s, sem.debut, sem.fin);
    assert.equal(b.nbJours, 7);
    assert.equal(b.nbRenseignes, 1);
    assert.equal(b.total.kcal, 325);
    assert.equal(b.jours.filter((j) => j.renseigne).length, 1);
  }
});
