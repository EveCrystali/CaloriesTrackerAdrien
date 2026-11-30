import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importe, parseTeneur, reperesConstituants, blocs } from '../outils/importe-ciqual.ts';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ciqual');

test('parseTeneur : traces → 0, « < x » → x/2, « - » et vide → null, virgule décimale', () => {
  assert.equal(parseTeneur('traces'), 0);
  assert.equal(parseTeneur(' Traces '), 0);
  assert.equal(parseTeneur('< 0,5'), 0.25);
  assert.equal(parseTeneur('<2'), 1);
  assert.equal(parseTeneur('-'), null);
  assert.equal(parseTeneur(''), null);
  assert.equal(parseTeneur(undefined), null);
  assert.equal(parseTeneur('12,4'), 12.4);
  assert.equal(parseTeneur('130'), 130);
  assert.equal(parseTeneur('n/a ??'), null);
});

test('import de la fixture (format reconstitué) : constituants repérés par libellé, valeurs du contrat', () => {
  const journal: string[] = [];
  const ref = importe(FIXTURE, (m) => journal.push(m));
  assert.equal(ref.version, 'CIQUAL 2020');
  assert.equal(ref.aliments.length, 5);
  // le journal dit ce qui a été retenu (kcal UE 1169/2011, pas le kJ ; Jones, pas N x 6.25)
  assert.ok(journal.some((l) => l.includes('kcal ← const 328')));
  assert.ok(journal.some((l) => l.includes('p ← const 25003') && l.includes('Jones')));
  const [riz, rizCru, poulet, sel, vide] = ref.aliments as any[];
  assert.equal(riz.id, 'ciqual:9001');
  assert.deepEqual([riz.kcal, riz.p, riz.g, riz.l, riz.fibres, riz.sel], [130, 2.7, 28.2, 0.3, 0.4, 0.01]);
  assert.equal(riz.source, 'CIQUAL');
  assert.equal(riz.groupe, 'féculents (test)', 'sous-groupes ignorés, accents décodés (windows-1252)');
  assert.equal(rizCru.sel, 0, 'traces → 0');
  assert.equal(poulet.nom, 'Poulet & sauce, rôti (test)', 'entités et accents décodés');
  assert.equal(poulet.g, 0.25, '< 0,5 → 0,25');
  assert.equal(poulet.fibres, null, '« - » → null');
  assert.equal(sel.g, null, 'vide → null, pas 0');
  assert.equal(sel.p, 0);
  assert.equal(vide.kcal, null, 'aliment sans composition → null partout');
  assert.equal(vide.l, null);
});

test('constituant attendu introuvable ou ambigu : l\'import échoue franchement', () => {
  const base = [
    { const_code: '1', const_nom_fr: 'Energie, Règlement UE N° 1169/2011 (kcal/100 g)' },
    { const_code: '2', const_nom_fr: 'Protéines, N x facteur de Jones (g/100 g)' },
    { const_code: '3', const_nom_fr: 'Glucides (g/100 g)' },
    { const_code: '4', const_nom_fr: 'Lipides (g/100 g)' },
    { const_code: '5', const_nom_fr: 'Fibres alimentaires (g/100 g)' },
    { const_code: '6', const_nom_fr: 'Sel chlorure de sodium (g/100 g)' },
  ];
  assert.equal(reperesConstituants(base).retenus.length, 6);
  assert.throws(() => reperesConstituants(base.filter((c) => c.const_code !== '5')), /introuvable.*Fibres/);
  assert.throws(() => reperesConstituants([...base, { const_code: '9', const_nom_fr: 'Lipides (g/100 g)' }]), /ambigu/);
  assert.throws(() => reperesConstituants(base.map((c) => (c.const_code === '1' ? { ...c, const_nom_fr: 'Energie (kJ/100 g)' } : c))), /introuvable/);
});

test('dossier incomplet : échec explicite', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciqual-vide-'));
  assert.throws(() => importe(dir), /introuvable/);
  fs.copyFileSync(path.join(FIXTURE, 'alim_2020_fixture.xml'), path.join(dir, 'alim_2020_fixture.xml'));
  assert.throws(() => importe(dir), /alim_grp/);
});

test('blocs : extraction tolérante (balises vides, espaces, retours ligne)', () => {
  const r = blocs('<T><X>\n<a> 1 </a>\n<b></b><c/>\n</X><X><a>2</a></X></T>', 'X');
  assert.deepEqual(r, [{ a: '1', b: '', c: '' }, { a: '2' }]);
});
