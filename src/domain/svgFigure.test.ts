// 1.3.2 (lot 2) : figures dans les cartes. Tests de la spécification (2.8), plus le format réel du jeu Logique.
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RichText } from '../ui/components/RichText';
import { buildCards } from '../imports/buildCards';
import { cardMatches } from '../library/search';
import { snippetFor } from '../library/snippet';
import { classifyChange } from '../imports/changeKind';
import { contentText, parseRich, plainText } from './richFormat';
import { figureText, parseFigure } from './svgFigure';
import { searchable } from './text';
import type { Card } from './types';

const html = (text: string, className?: string) => renderToStaticMarkup(createElement(RichText, { text, className }));

// Carte d'exemple de la spécification (2.7)
const GRID =
  "<svg viewBox='0 0 300 300' role='img' aria-label='grille de 3 sur 3, case en bas à droite manquante'><rect x='1.5' y='1.5' width='297' height='297' fill='none' stroke='currentColor' stroke-width='3'/><line x1='100' y1='0' x2='100' y2='300' stroke='currentColor' stroke-width='2'/><line x1='200' y1='0' x2='200' y2='300' stroke='currentColor' stroke-width='2'/><line x1='0' y1='100' x2='300' y2='100' stroke='currentColor' stroke-width='2'/><line x1='0' y1='200' x2='300' y2='200' stroke='currentColor' stroke-width='2'/><circle cx='50' cy='50' r='28' fill='none' stroke='currentColor' stroke-width='3'/><circle cx='150' cy='50' r='28' fill='currentColor' fill-opacity='0.35' stroke='currentColor' stroke-width='3'/><circle cx='250' cy='50' r='28' fill='currentColor' stroke='currentColor' stroke-width='3'/><rect x='22' y='122' width='56' height='56' fill='none' stroke='currentColor' stroke-width='3'/><rect x='122' y='122' width='56' height='56' fill='currentColor' fill-opacity='0.35' stroke='currentColor' stroke-width='3'/><rect x='222' y='122' width='56' height='56' fill='currentColor' stroke='currentColor' stroke-width='3'/><polygon points='50,220 18,276 82,276' fill='none' stroke='currentColor' stroke-width='3'/><polygon points='150,220 118,276 182,276' fill='currentColor' fill-opacity='0.35' stroke='currentColor' stroke-width='3'/><text x='250' y='272' font-size='64' text-anchor='middle' fill='currentColor'>?</text></svg>";
const tri = (label: string, points: string, fill: string) => `<svg viewBox='0 0 70 70' role='img' aria-label='${label}'><polygon points='${points}' ${fill} stroke='currentColor' stroke-width='3'/></svg>`;
const OPTS = {
  A: tri('triangle gris', '35,11.5 7.8,59.1 62.2,59.1', "fill='currentColor' fill-opacity='0.35'"),
  B: "<svg viewBox='0 0 70 70' role='img' aria-label='carré noir'><rect x='11.2' y='13.2' width='47.6' height='47.6' fill='currentColor' stroke='currentColor' stroke-width='3'/></svg>",
  C: tri('triangle noir', '35,11.5 7.8,59.1 62.2,59.1', "fill='currentColor'"),
  D: tri('triangle blanc', '35,11.5 7.8,59.1 62.2,59.1', "fill='none'"),
  E: tri('triangle noir pointe en bas', '7.8,14.9 62.2,14.9 35,62.5', "fill='currentColor'"),
};
const QUESTION = ['Quelle figure complète la grille ?', GRID, ...Object.entries(OPTS).map(([k, v]) => `${k}) ${v}`)].join('\n');

describe('figures : carte d’exemple de la spécification', () => {
  const M = { externalId: 0, matiere: 1, question: 2, reponse: 3 } as const;
  const built = buildCards([['FIG-1', 'Logique', QUESTION, `C) ${OPTS.C}`]], M, {});

  it('5 propositions reconnues, bonne réponse C', () => {
    expect(built.issues).toEqual([]);
    const d = built.drafts[0]!;
    expect(d.formatQuestion).toBe('mcq');
    expect(d.options!.map((o) => o.id)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(d.correctOptionId).toBe('C');
    expect(d.question).toBe(`Quelle figure complète la grille ?\n${GRID}`);
  });

  it('figures affichées : reconstruites élément par élément, fond clair, description pour les lecteurs d’écran', () => {
    const d = built.drafts[0]!;
    const q = html(d.question, 'question');
    expect(q).toContain('<span class="fig fig-alone"><svg');
    expect(q).toContain('role="img" aria-label="grille de 3 sur 3, case en bas à droite manquante"');
    expect(q).toContain('viewBox="0 0 300 300"');
    expect(q).toContain('stroke-width="3"');
    expect(q).toContain('fill-opacity="0.35"');
    expect((q.match(/<(rect|line|circle|polygon|text)\b/g) ?? []).length).toBe(14);
    expect(q).toContain('>?</text>');
    expect(q).not.toContain('&lt;svg');
    // Proposition : figure seule
    expect(html(d.options![2]!.text)).toMatch(/^<div class="rich "><span class="fig fig-alone"><svg [^>]*aria-label="triangle noir"/);
  });

  it('une figure seule sur sa ligne est « alone » ; dans une phrase, elle reste en ligne', () => {
    expect(html(`Réponse : ${OPTS.C} (triangle noir).`)).toContain('<span class="fig"><svg');
    expect(html(`Texte\n${OPTS.C}`)).toContain('<span class="fig fig-alone">');
  });

  it('figure large (série) : marquée comme telle', () => {
    const series = "<svg viewBox='0 0 500 100' role='img' aria-label='série de flèches'><line x1='10' y1='50' x2='90' y2='50' stroke='currentColor' stroke-width='4'/></svg>";
    expect(html(series, 'question')).toContain('class="fig fig-alone fig-wide"');
  });
});

describe('figures : sécurité (liste blanche)', () => {
  const ok = (inner: string, root = "viewBox='0 0 10 10' role='img' aria-label='x'") => `<svg ${root}>${inner}</svg>`;
  const bad: [string, string][] = [
    ['script', ok('<script>alert(1)</script>')],
    ['foreignObject', ok('<foreignObject><div>x</div></foreignObject>')],
    ['image', ok("<image href='x.png'/>")],
    ['use', ok("<use href='#a'/>")],
    ['a', ok("<a href='https://x'><rect x='1' y='1' width='2' height='2'/></a>")],
    ['style (élément)', ok('<style>rect{fill:red}</style>')],
    ['defs', ok('<defs></defs>')],
    ['onload', ok('', "viewBox='0 0 10 10' onload='alert(1)'")],
    ['href', ok("<rect href='x' x='1' y='1' width='2' height='2'/>")],
    ['xlink:href', ok("<rect xlink:href='x' x='1' y='1' width='2' height='2'/>")],
    ['style (attribut)', ok("<rect style='fill:red' x='1' y='1' width='2' height='2'/>")],
    ['class', ok("<rect class='a' x='1' y='1' width='2' height='2'/>")],
    ['id', ok("<rect id='a' x='1' y='1' width='2' height='2'/>")],
    ['url(', ok("<rect x='1' y='1' width='2' height='2' fill='url(#g)'/>")],
    ['url( dans le texte', ok("<text x='1' y='1'>url(x)</text>")],
    ['url( dans la description', ok('', "viewBox='0 0 10 10' aria-label='url(x)'")],
    ['fill rouge', ok("<rect x='1' y='1' width='2' height='2' fill='red'/>")],
    ['coordonnée non numérique', ok("<rect x='un' y='1' width='2' height='2'/>")],
    ['transform skewX', ok("<rect x='1' y='1' width='2' height='2' transform='skewX(10)'/>")],
    ['role autre que img', ok('', "viewBox='0 0 10 10' role='button'")],
    ['commentaire', ok('<!-- x -->')],
    ['CDATA', ok('<![CDATA[x]]>')],
    ['valeur sans guillemets', ok('<rect x=1 y=1 width=2 height=2/>')],
    ['attribut en double', ok("<rect x='1' x='2' y='1' width='2' height='2'/>")],
    ['balise non fermée', `<svg viewBox='0 0 10 10'><rect x='1' y='1' width='2' height='2'></svg>`],
    ['fermeture croisée', `<svg viewBox='0 0 10 10'><g><text x='1' y='1'>a</g></text></svg>`],
    ['texte hors de text', ok('bonjour')],
    ['path avec lettre interdite', ok("<path d='M 0 0 L 5 5 X'/>")],
  ];
  for (const [label, raw] of bad) {
    it(`${label} : « [figure illisible] », aucun élément créé`, () => {
      expect(parseFigure(raw)).toBeNull();
      const out = html(`Question ${raw}`);
      expect(out).toContain('[figure illisible]');
      expect(out).not.toMatch(/<(svg|script|foreignObject|image|use|a|style|rect|text|path)\b/);
    });
  }

  it('figure de plus de 8 000 caractères : « [figure illisible] »', () => {
    const big = ok("<rect x='1' y='1' width='2' height='2'/>".repeat(250));
    expect(big.length).toBeGreaterThan(8000);
    expect(parseFigure(big)).toBeNull();
    expect(html(big)).toContain('[figure illisible]');
  });

  it('SVG non fermé : texte échappé, aucune erreur', () => {
    const open = "Question <svg viewBox='0 0 10 10'><rect x='1' y='1' width='2' height='2'/>";
    expect(() => html(open)).not.toThrow();
    const out = html(open);
    expect(out).toContain('&lt;svg');
    expect(out).not.toMatch(/<svg\b/);
  });

  it('figure sur plusieurs lignes : non reconnue, texte échappé', () => {
    const out = html("<svg viewBox='0 0 10 10'>\n<rect x='1' y='1' width='2' height='2'/></svg>");
    expect(out).not.toMatch(/<svg\b/);
    expect(out).toContain('&lt;svg');
  });

  it('valeurs autorisées acceptées : chemins, transformations, pointillés, polices, entités', () => {
    const fig = parseFigure(
      ok(
        "<g transform='translate(5,5) rotate(45) scale(0.5) matrix(1 0 0 1 0 0)'><path d='M0 0 L5 5 Z' fill='none' stroke='currentColor' stroke-dasharray='2 1' stroke-linecap='round' stroke-linejoin='bevel'/><ellipse cx='5' cy='5' rx='2' ry='1' opacity='0.5'/><polyline points='0,0 1,1 2,0'/><text x='5' y='5' font-size='4' font-weight='bold' text-anchor='middle' dominant-baseline='middle'>A&amp;B<tspan>x</tspan></text><title>titre</title></g>",
        "xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10' width='100' height='100' role='img' aria-label='l&apos;essai'",
      ),
    );
    expect(fig).not.toBeNull();
    expect(fig!.label).toBe('l’essai'.replace('’', "'"));
    const out = html(ok("<text x='5' y='5'>A&amp;B &lt;b&gt;</text>"));
    expect(out).toContain('>A&amp;B &lt;b&gt;</text>');
  });

  it('xmlns autre que l’espace de noms SVG : refusé', () => {
    expect(parseFigure(ok('', "xmlns='http://evil' viewBox='0 0 10 10'"))).toBeNull();
  });
});

describe('figures : texte brut, recherche et comparaison des cartes', () => {
  const card = (over: Partial<Card>): Card =>
    ({ cardId: 'c', collectionId: 'x', matiere: 'Logique', question: 'Q ?', rawQuestion: 'Q ?', reponse: 'R.', formatQuestion: 'open', ...over }) as Card;

  it('plainText : description à la place du code', () => {
    expect(plainText(`Quelle figure ?\n${GRID}`)).toBe('Quelle figure ?\n[figure : grille de 3 sur 3, case en bas à droite manquante]');
    expect(figureText("<svg viewBox='0 0 1 1'></svg>")).toBe('[figure]');
    expect(plainText("x <svg viewBox='0 0 1 1'><script/></svg>")).toBe('x [figure illisible]');
  });

  it('la recherche indexe la description, jamais le code : « rect » ne trouve pas la carte, « grille » oui', () => {
    const c = card({ question: `Quelle figure complète la grille ?\n${GRID}`, rawQuestion: QUESTION, reponse: `C) ${OPTS.C}` });
    expect(cardMatches(c, ['rect'], { format: 'all' })).toBe(false);
    expect(cardMatches(c, ['currentcolor'], { format: 'all' })).toBe(false);
    expect(cardMatches(c, searchable('manquante').split(' '), { format: 'all' })).toBe(true);
    expect(cardMatches(c, searchable('triangle noir').split(' '), { format: 'all' })).toBe(true);
    // Extrait d'une explication qui contient une figure : description, jamais le code
    const e = card({ explication: `La pièce manquante est ${OPTS.C}, car chaque ligne garde la même forme.` });
    const snip = snippetFor(e, ['forme'])!;
    const text = snip.segments.map((s) => s.text).join('');
    expect(text).toContain('[figure : triangle noir]');
    expect(text).not.toContain('<svg');
  });

  it('figure et formule dans le même champ : les deux sont rendues', () => {
    const out = html(`Si \\(x = 2\\), quelle figure ? ${OPTS.B}`);
    expect(out).toContain('class="katex"');
    expect(out).toContain('aria-label="carré noir"');
    expect(parseRich(`\\(a\\) ${OPTS.B}`)[0]).toMatchObject({ kind: 'lines' });
  });

  it('formule en bloc : rendue dans un bloc ajustable', () => {
    expect(html('$$\\begin{array}{|c|}\\hline 3\\\\ \\hline 5\\\\ \\hline\\end{array}$$')).toContain('<span class="math-block"><span class="katex-display">');
  });

  it('une figure modifiée change la carte ; une figure identique non', () => {
    const q = (fig: string) => ({ formatQuestion: 'open' as const, question: `Quelle figure ?\n${fig}`, reponse: 'C.' });
    expect(classifyChange(q(OPTS.C), q(OPTS.C))).toBe('none');
    expect(classifyChange(q(OPTS.C), q(OPTS.E))).not.toBe('none');
    expect(contentText(`a ${OPTS.C}`)).toBe(`a ${OPTS.C}`);
  });
});

describe('formules dans les aperçus, extraits et la recherche (1.3.2, jeu Logique)', () => {
  const card = (over: Partial<Card>): Card =>
    ({ cardId: 'c', collectionId: 'x', matiere: 'Logique', question: 'Q ?', rawQuestion: 'Q ?', reponse: 'R.', formatQuestion: 'open', ...over }) as Card;
  const DOMINOS =
    'Quel domino complète la série ?\n$$\\begin{array}{|c|}\\hline 1\\\\ \\hline 2\\\\ \\hline\\end{array}\\quad \\begin{array}{|c|}\\hline 2\\\\ \\hline 4\\\\ \\hline\\end{array}\\quad ?$$';

  it('un tableau devient « [tableau] », une autre formule à part « [formule] », une formule dans la phrase reste écrite', () => {
    expect(plainText(DOMINOS)).toBe('Quel domino complète la série ?\n[tableau]');
    expect(plainText('D) \\(\\begin{array}{|c|}\\hline 5\\\\ \\hline 3\\\\ \\hline\\end{array}\\)')).toBe('D) [tableau]');
    expect(plainText('Calculer :\n$$1+2+3=6$$')).toBe('Calculer :\n[formule]');
    expect(plainText('Calculer :\n\\[1+2\\]')).toBe('Calculer :\n[formule]');
    expect(plainText('Si \\(x = 2\\), combien ?')).toBe('Si \\(x = 2\\), combien ?');
    expect(plainText('Prix : 3 $ et 4 $')).toBe('Prix : 3 $ et 4 $');
  });

  it('la recherche ne trouve pas le code d’un tableau ; l’empreinte de contenu garde la formule', () => {
    const c = card({ question: DOMINOS, rawQuestion: DOMINOS });
    expect(cardMatches(c, ['hline'], { format: 'all' })).toBe(false);
    expect(cardMatches(c, ['begin'], { format: 'all' })).toBe(false);
    expect(cardMatches(c, searchable('domino').split(' '), { format: 'all' })).toBe(true);
    expect(contentText(DOMINOS)).toContain('\\begin{array}');
    const other = DOMINOS.replace('2\\\\ \\hline 4', '2\\\\ \\hline 5');
    expect(classifyChange(card({ question: DOMINOS, rawQuestion: DOMINOS }), { ...card({}), question: other, rawQuestion: other } as Card)).not.toBe('none');
  });
});
