// Évolution d'affichage du 12 décembre 2026, lot 1 : gras, italique, souligné et listes (EVOLUTIONS_AFFICHAGE, 1.6).
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RichText } from '../ui/components/RichText';
import { parseRich, plainText, type Block, type Inline } from './richFormat';
import { cardMatches } from '../library/search';
import { snippetFor } from '../library/snippet';
import type { Card } from './types';
import { buildCards } from '../imports/buildCards';
import { openFlashcardsDb } from '../storage/db';
import * as repo from '../storage/repo';
import { searchable } from './text';

/** Forme compacte d'une ligne : texte, [b:…], [i:…], [u:…], {math} */
const show = (nodes: readonly Inline[]): string =>
  nodes
    .map((n) =>
      n.kind === 'text'
        ? n.text
        : n.kind === 'math'
          ? `{${n.tex}}`
          : n.kind === 'figure'
            ? '<fig>'
            : `[${n.kind === 'strong' ? 'b' : n.kind === 'em' ? 'i' : 'u'}:${show(n.children)}]`,
    )
    .join('');
const line = (text: string) => {
  const b = parseRich(text);
  expect(b).toHaveLength(1);
  expect(b[0]!.kind).toBe('lines');
  return (b[0] as Extract<Block, { kind: 'lines' }>).lines.map(show);
};
const html = (text: string) => renderToStaticMarkup(createElement(RichText, { text }));

describe('gras, italique, souligné', () => {
  it('rubrique en gras puis texte ; italique ; souligné', () => {
    expect(line('**Règle :** le préfet représente l’État.')).toEqual(['[b:Règle :] le préfet représente l’État.']);
    expect(line('un *terme* clé')).toEqual(['un [i:terme] clé']);
    expect(line('le ++mot++ souligné')).toEqual(['le [u:mot] souligné']);
  });

  it('plusieurs paires, plusieurs lignes, début et fin de champ, combinaison', () => {
    expect(line('**A)** faux et **B)** juste')).toEqual(['[b:A)] faux et [b:B)] juste']);
    expect(line('**Règle :**\nIl représente *la commune*.\n++Fin++')).toEqual(['[b:Règle :]', 'Il représente [i:la commune].', '[u:Fin]']);
    expect(line('***gras et italique***')).toEqual(['[i:[b:gras et italique]]']);
    expect(line('**gras *et italique* dedans**')).toEqual(['[b:gras [i:et italique] dedans]']);
    expect(line('++souligné **et gras**++')).toEqual(['[u:souligné [b:et gras]]']);
  });

  it('marqueurs sans partenaire ou sans texte : affichés tels quels, aucun texte perdu', () => {
    for (const t of ['**', '****', '** **', '3 * 4', 'note **sans fin', 'fin** seule', '* puce sans liste', 'a ** b']) expect(line(t)).toEqual([t]);
    expect(line('a*b*c')).toEqual(['a[i:b]c']);
    // Ajout de prudence : un astérisque entre deux chiffres reste une multiplication
    expect(line('3*4*5 = 60')).toEqual(['3*4*5 = 60']);
    expect(line('**gras ouvert\nfermé**')).toEqual(['**gras ouvert', 'fermé**']);
  });

  it('trous « ___ » et signes « + » : jamais une mise en forme', () => {
    for (const t of ['She ___ to school.', '+2, +4, +8', 'C++ et C++', 'a +++ b +++ c', '__mot__']) expect(line(t)).toEqual([t]);
  });

  it('formules : rendues entières, jamais coupées par la mise en forme', () => {
    expect(line('**gras \\(x^2\\)**')).toEqual(['[b:gras {x^2}]']);
    expect(line('\\(a**b\\) et **c**')).toEqual(['{a**b} et [b:c]']);
    expect(line('$$a*b*c$$')).toEqual(['{a*b*c}']);
    const out = html('**gras \\(x^2\\)**');
    expect(out).toContain('<strong>');
    expect(out).toContain('katex');
  });

  it('aucun HTML interprété', () => {
    const out = html('<b>x</b> **<script>alert(1)</script>**');
    expect(out).not.toContain('<b>x');
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(out).toContain('<strong><span>&lt;script&gt;alert(1)&lt;/script&gt;</span></strong>');
  });
});

describe('listes', () => {
  const lists = (text: string) =>
    parseRich(text).map((b) =>
      b.kind === 'lines'
        ? `L:${b.lines.map(show).join('|')}`
        : `${b.ordered ? 'OL' : 'UL'}:${b.items.map((it) => `${it.marker} ${show(it.content)}${it.sub ? `(${it.sub.items.map((s) => `${s.marker} ${show(s.content)}`).join(',')})` : ''}`).join(';')}`,
    );

  it('puces « - » et « • », numéros conservés', () => {
    expect(lists('- a\n- b')).toEqual(['UL:- a;- b']);
    expect(lists('• a\n• **b**')).toEqual(['UL:• a;• [b:b]']);
    expect(lists('1. a\n3. b')).toEqual(['OL:1. a;3. b']);
  });

  it('second niveau, liste suivie d’un paragraphe, ligne vide entre deux éléments', () => {
    expect(lists('1. Étape\n  - détail\n  - autre\n2. Suite')).toEqual(['OL:1. Étape(- détail,- autre);2. Suite']);
    expect(lists('**Procédure :**\n1. a\n2. b\nConclusion.')).toEqual(['L:[b:Procédure :]', 'OL:1. a;2. b', 'L:Conclusion.']);
    expect(lists('- a\n\n- b')).toEqual(['UL:- a', 'L:', 'UL:- b']);
  });

  it('seule une ligne qui commence par le marqueur devient un élément', () => {
    expect(lists('Prix : 3 - 2 = 1')).toEqual(['L:Prix : 3 - 2 = 1']);
    expect(lists('-3 est négatif')).toEqual(['L:-3 est négatif']);
    expect(lists('- ')).toEqual(['L:- ']);
    expect(lists('2026. Année')).toEqual(['L:2026. Année']);
  });

  it('rendu : listes à puces et numérotées, second niveau imbriqué, lignes vides conservées', () => {
    const out = html('Intro\n\n1. a\n  - b\n2. c\n\nFin');
    expect(out).toContain('<ol class="rich-list"><li class="rich-li"><span class="rich-mark">1.</span>');
    expect(out).toContain('<ul class="rich-list"><li class="rich-li"><span class="rich-mark">•</span><span class="rich-li-body"><span>b</span></span></li></ul>');
    expect(out.match(/rich-gap/g)).toHaveLength(2);
    // Sans liste, le rendu reste un seul flux de texte, retours à la ligne compris
    expect(html('a\n\nb')).toBe('<div class="rich "><span>a</span>\n\n<span>b</span></div>');
  });
});

describe('texte brut et recherche', () => {
  it('plainText retire les marqueurs et garde le texte', () => {
    expect(plainText('**Règle :** le ++préfet++ *représente* l’État.')).toBe('Règle : le préfet représente l’État.');
    expect(plainText('- a\n  - b\n1. c')).toBe('• a\n  • b\n1. c');
    expect(plainText('3 * 4 et **ouvert')).toBe('3 * 4 et **ouvert');
    expect(plainText('a\n\nb')).toBe('a\n\nb');
    expect(plainText('\\(a**b\\)')).toBe('\\(a**b\\)');
  });

  const card = (over: Partial<Card>): Card =>
    ({ cardId: 'c', collectionId: 'x', matiere: 'Droit', question: 'Q ?', rawQuestion: 'Q ?', reponse: 'R.', formatQuestion: 'open', ...over }) as Card;

  it('la recherche trouve un mot souligné, en gras ou en italique ; les extraits sont sans marqueurs', () => {
    const c = card({ explication: '**Règle :** le ++préfet++ représente l’État dans le *département*.' });
    for (const q of ['prefet', 'regle : le', 'departement']) expect(cardMatches(c, searchable(q).split(' '), { format: 'all' })).toBe(true);
    const snip = snippetFor(c, ['prefet'])!;
    expect(snip.segments.map((s) => s.text).join('')).toBe('Règle : le préfet représente l’État dans le département.');
  });
});

describe('cartes déjà importées (règle du lot B)', () => {
  it('réimporter un jeu dont seules l’explication et l’astuce sont reformatées garde la progression', async () => {
    const db = await openFlashcardsDb('format-reimport');
    const M = { externalId: 0, matiere: 1, notion: 2, question: 3, reponse: 4, explication: 5, astucePiege: 6 } as const;
    const v1 = [['P1', 'Droit', 'Préfet', 'Qui représente l’État dans le département ?', 'Le préfet.', 'Règle : le préfet représente l’État.', 'Penser à l’État.']];
    const out = await repo.commitImport(db, { kind: 'new', name: 'Droit' }, 'droit.csv', buildCards(v1, M, {}).drafts, '2026-11-01T10:00:00.000Z');
    const c = (await repo.getCardsOfCollection(db, out.collectionId))[0]!;
    const st = {
      cardId: c.cardId,
      status: 'review' as const,
      reviewCount: 4,
      lapses: 0,
      successStreak: 4,
      lastRating: 'good' as const,
      intervalDays: 14,
      firstReviewedDay: '2026-11-02',
      lastReviewedAt: '2026-12-01T10:00:00.000Z',
      lastReviewedDay: '2026-12-01',
      dueDay: '2026-12-15',
    };
    await db.put('reviewStates', st);
    const v2 = [['P1', 'Droit', 'Préfet', 'Qui représente l’État dans le département ?', 'Le préfet.', '**Règle :** le préfet représente l’État.\n\n**Pourquoi :** il est nommé par décret.', '**Astuce :** penser à l’État.']];
    const r = await repo.commitImport(db, { kind: 'existing', collectionId: out.collectionId }, 'droit.csv', buildCards(v2, M, {}).drafts, '2026-12-12T10:00:00.000Z');
    expect(r.updated).toBe(1);
    const after = (await repo.getCardsOfCollection(db, out.collectionId))[0]!;
    expect(after.cardId).toBe(c.cardId);
    expect(after.explication).toContain('**Pourquoi :**');
    expect(await repo.getReviewState(db, c.cardId)).toEqual(st);
    expect(after.historyFrom).toBeUndefined();
  });

  it('réimporter un jeu dont la question et la réponse sont mises en forme garde la progression, sans vérification', async () => {
    // 12 décembre 2026 (demande d'Al) : souligné dans la question, gras dans la réponse et dans une option de QCM
    const db = await openFlashcardsDb('format-reimport-question');
    const M = { externalId: 0, matiere: 1, notion: 2, question: 3, reponse: 4 } as const;
    const v1 = [
      ['Q1', 'Droit', 'Actes', 'Quel acte n’a pas été publié au Journal officiel ?', 'Le décret du 3 mai.'],
      ['Q2', 'Calcul', 'Pourcentages', 'Combien font 15 % de 80 ?\nA) 8\nB) 12\nC) 15', 'B) 12'],
    ];
    const out = await repo.commitImport(db, { kind: 'new', name: 'Mix' }, 'mix.csv', buildCards(v1, M, {}).drafts, '2026-11-01T10:00:00.000Z');
    const cards = await repo.getCardsOfCollection(db, out.collectionId);
    const states = cards.map((c) => ({
      cardId: c.cardId,
      status: 'review' as const,
      reviewCount: 3,
      lapses: 0,
      successStreak: 3,
      lastRating: 'good' as const,
      intervalDays: 7,
      firstReviewedDay: '2026-11-02',
      lastReviewedAt: '2026-12-05T10:00:00.000Z',
      lastReviewedDay: '2026-12-05',
      dueDay: '2026-12-12',
    }));
    for (const st of states) await db.put('reviewStates', st);
    const v2 = [
      ['Q1', 'Droit', 'Actes', 'Quel acte n’a ++pas++ été publié au *Journal officiel* ?', '**Le décret du 3 mai.**'],
      ['Q2', 'Calcul', 'Pourcentages', 'Combien font 15 % de 80 ?\nA) 8\nB) **12**\nC) 15', 'B) **12**'],
    ];
    const drafts = buildCards(v2, M, {}).drafts;
    expect(drafts[1]!.formatQuestion).toBe('mcq');
    const r = await repo.commitImport(db, { kind: 'existing', collectionId: out.collectionId }, 'mix.csv', drafts, '2026-12-12T10:00:00.000Z');
    expect(r.updated).toBe(2);
    const after = await repo.getCardsOfCollection(db, out.collectionId);
    expect(after.map((c) => c.cardId).sort()).toEqual(cards.map((c) => c.cardId).sort());
    expect(after.find((c) => c.externalId === 'Q1')!.question).toContain('++pas++');
    for (const st of states) expect(await repo.getReviewState(db, st.cardId)).toEqual(st);
    expect(after.every((c) => c.historyFrom === undefined)).toBe(true);
  });
});
