// Figures des cartes (évolution d'affichage du 12 décembre 2026, lot 2 ; livrée en 1.3.2).
// Le texte d'une carte vient d'un fichier : une figure SVG est analysée ici, sans DOM ni HTML, puis reconstruite
// par RichText en éléments React à partir de cette structure. La chaîne d'origine n'est jamais injectée.
//  - Éléments et attributs : liste blanche de la spécification (2.3) ; valeurs contrôlées une à une.
//  - Tout écart (élément, attribut ou valeur interdits, figure mal formée, plus de 8 000 caractères) : null,
//    affiché « [figure illisible] ». Une figure n'est jamais affichée partiellement.
//  - Écart déclaré à la spécification : `xmlns` est accepté s'il vaut exactement l'espace de noms SVG (sans effet).

export interface FigureNode {
  tag: string;
  attrs: Array<[string, string]>;
  children: Array<FigureNode | string>;
}

export interface Figure {
  root: FigureNode;
  /** Description (aria-label de la figure), vide si absente */
  label: string;
  /** Proportions issues de viewBox (largeur / hauteur), 1 si inconnues */
  ratio: number;
}

export const FIGURE_MAX_LENGTH = 8000;
/** Figure sur une seule ligne, de « <svg » à la première fermeture « </svg> » */
export const FIGURE_RE = /<svg\b[^\n]*?<\/svg>/gi;

const ELEMENTS = new Set(['svg', 'g', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan', 'title']);
const TEXT_PARENTS = new Set(['text', 'tspan', 'title']);
const SVG_NS = 'http://www.w3.org/2000/svg';

const NUM_SRC = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
const NUM = new RegExp(`^${NUM_SRC}$`);
const isNum = (v: string) => NUM.test(v.trim());
const numList = (v: string, min = 1) => {
  const parts = v.trim().split(/[\s,]+/).filter(Boolean);
  return parts.length >= min && parts.every((p) => NUM.test(p));
};
const oneOf = (...vals: string[]) => (v: string) => vals.includes(v.trim());
const TRANSFORM = new RegExp(`^\\s*(?:(?:translate|rotate|scale|matrix)\\(\\s*${NUM_SRC}(?:[\\s,]+${NUM_SRC})*\\s*\\)[\\s,]*)+$`);

const VALIDATORS: Record<string, (v: string) => boolean> = {
  viewBox: (v) => numList(v, 4) && v.trim().split(/[\s,]+/).length === 4,
  ...Object.fromEntries(
    ['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'opacity', 'font-size'].map((a) => [a, isNum]),
  ),
  points: (v) => numList(v, 2),
  d: (v) => /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]+$/.test(v) && /[MmLlHhVvCcSsQqTtAaZz]/.test(v),
  transform: (v) => TRANSFORM.test(v),
  fill: oneOf('none', 'currentColor'),
  stroke: oneOf('none', 'currentColor'),
  'stroke-dasharray': (v) => v.trim() === 'none' || numList(v),
  'stroke-linecap': oneOf('butt', 'round', 'square'),
  'stroke-linejoin': oneOf('miter', 'round', 'bevel', 'arcs', 'miter-clip'),
  'font-weight': (v) => oneOf('normal', 'bold', 'bolder', 'lighter')(v) || isNum(v),
  'text-anchor': oneOf('start', 'middle', 'end'),
  'dominant-baseline': oneOf('auto', 'middle', 'central', 'hanging', 'alphabetic', 'ideographic', 'mathematical', 'text-before-edge', 'text-after-edge', 'text-top', 'text-bottom'),
  role: oneOf('img'),
  'aria-label': () => true,
  xmlns: (v) => v === SVG_NS,
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

class Illegible extends Error {}
const fail = (): never => {
  throw new Illegible();
};

/** Analyse stricte ; null si la figure doit être affichée « [figure illisible] ». */
function parse(raw: string): Figure | null {
  if (raw.length > FIGURE_MAX_LENGTH) return null;
  try {
    let i = 0;
    let count = 0;
    const stack: FigureNode[] = [];
    let root: FigureNode | null = null;
    while (i < raw.length) {
      if (root && stack.length === 0) {
        // Rien après la fermeture de la figure
        if (raw.slice(i).trim()) fail();
        break;
      }
      const lt = raw.indexOf('<', i);
      // Texte entre deux balises
      const textEnd = lt < 0 ? raw.length : lt;
      if (textEnd > i) {
        const txt = raw.slice(i, textEnd);
        const parent = stack[stack.length - 1];
        if (!parent) fail();
        if (TEXT_PARENTS.has(parent!.tag)) {
          if (/url\(/i.test(txt)) fail();
          parent!.children.push(decode(txt));
        } else if (txt.trim()) fail();
        i = textEnd;
        continue;
      }
      if (raw.startsWith('</', i)) {
        const m = /^<\/([a-zA-Z][\w-]*)\s*>/.exec(raw.slice(i));
        if (!m) fail();
        const open = stack.pop();
        if (!open || open.tag !== m![1]) fail();
        i += m![0].length;
        continue;
      }
      const m = /^<([a-zA-Z][\w-]*)/.exec(raw.slice(i));
      if (!m) fail(); // commentaire, déclaration, CDATA ou balise invalide
      const tag = m![1]!;
      if (!ELEMENTS.has(tag)) fail();
      if (!root && tag !== 'svg') fail();
      if (++count > 2000 || stack.length > 20) fail();
      i += m![0].length;
      const node: FigureNode = { tag, attrs: [], children: [] };
      const seen = new Set<string>();
      let selfClose = false;
      for (;;) {
        const ws = /^\s*/.exec(raw.slice(i))![0];
        i += ws.length;
        if (raw.startsWith('/>', i)) {
          selfClose = true;
          i += 2;
          break;
        }
        if (raw.startsWith('>', i)) {
          i += 1;
          break;
        }
        if (!ws) fail(); // attributs collés
        const a = /^([a-zA-Z][\w:.-]*)\s*=\s*(?:'([^'<]*)'|"([^"<]*)")/.exec(raw.slice(i));
        if (!a) fail();
        const name = a![1]!;
        const value = decode(a![2] ?? a![3] ?? '');
        const check = VALIDATORS[name];
        if (!check || seen.has(name) || /url\(/i.test(value) || !check(value)) fail();
        seen.add(name);
        node.attrs.push([name, value]);
        i += a![0].length;
      }
      const parent = stack[stack.length - 1];
      if (parent) {
        if (parent.tag === 'title') fail();
        parent.children.push(node);
      } else root = node;
      if (!selfClose) stack.push(node);
    }
    if (!root || stack.length > 0) return null;
    const attr = (n: string) => root!.attrs.find(([k]) => k === n)?.[1];
    const vb = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
    const w = vb ? vb[2]! : Number(attr('width'));
    const h = vb ? vb[3]! : Number(attr('height'));
    const ratio = w > 0 && h > 0 ? w / h : 1;
    return { root, label: (attr('aria-label') ?? '').trim(), ratio };
  } catch (e) {
    if (e instanceof Illegible) return null;
    throw e;
  }
}

const cache = new Map<string, Figure | null>();

/** Figure analysée (mise en cache par chaîne, les cartes sont revues souvent) ; null : « [figure illisible] ». */
export function parseFigure(raw: string): Figure | null {
  const hit = cache.get(raw);
  if (hit !== undefined) return hit;
  const fig = parse(raw);
  if (cache.size >= 500) cache.delete(cache.keys().next().value as string);
  cache.set(raw, fig);
  return fig;
}

/** Forme texte d'une figure (aperçus, recherche, lecteurs d'écran) : « [figure : description] » */
export function figureText(raw: string): string {
  const fig = parseFigure(raw);
  if (!fig) return '[figure illisible]';
  return fig.label ? `[figure : ${fig.label}]` : '[figure]';
}
