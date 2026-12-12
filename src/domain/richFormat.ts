// Mise en forme du texte des cartes (évolution d'affichage du 12 décembre 2026, lot 1).
// Analyse pure, sans React ni DOM : formules, gras, italique, souligné et listes.
//  - Formules (\( … \), \[ … \], $$ … $$) repérées en premier : la mise en forme ne s'applique jamais à l'intérieur ;
//    une formule peut en revanche se trouver dans un passage mis en forme.
//  - **gras**, *italique*, ++souligné++ : ouverts et fermés sur la même ligne, texte encadré non vide, sans espace
//    juste après l'ouverture ni juste avant la fermeture ; combinables (***texte***). Un marqueur sans partenaire
//    reste affiché tel quel. Un astérisque entre deux espaces (« 3 * 4 ») ou entre deux chiffres (« 3*4 ») reste un
//    astérisque. Le tiret bas n'est jamais un marqueur (trous « ___ » du jeu d'anglais).
//  - Listes : ligne commençant par « - », « • » ou « 1. » suivi d'une espace ; précédée de deux espaces ou plus, second
//    niveau. Le numéro écrit est conservé.
// Aucun HTML n'est interprété : le résultat est une structure de données, rendue par RichText en éléments React.

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'math'; tex: string; display: boolean; raw: string }
  | { kind: 'strong' | 'em' | 'u'; children: Inline[] };

export interface ListItem {
  marker: string;
  content: Inline[];
  /** Second niveau rattaché à cet élément */
  sub?: ListBlock;
}

export interface ListBlock {
  kind: 'list';
  ordered: boolean;
  items: ListItem[];
}

export interface LinesBlock {
  kind: 'lines';
  lines: Inline[][];
}

export type Block = LinesBlock | ListBlock;

// ---------- Formules ----------

const MATH_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\))/g;

export type Segment = { type: 'text'; value: string } | { type: 'math'; tex: string; display: boolean; raw: string };

export function splitMath(text: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(MATH_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push({ type: 'text', value: text.slice(last, idx) });
    const raw = m[0];
    if (raw.startsWith('$$')) out.push({ type: 'math', tex: raw.slice(2, -2), display: true, raw });
    else if (raw.startsWith('\\[')) out.push({ type: 'math', tex: raw.slice(2, -2), display: true, raw });
    else out.push({ type: 'math', tex: raw.slice(2, -2), display: false, raw });
    last = idx + raw.length;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}

type MathSeg = Extract<Segment, { type: 'math' }>;

/** Découpe en lignes ; une formule (même sur plusieurs lignes) reste entière dans sa ligne. */
function toLines(segments: Segment[]): Segment[][] {
  const lines: Segment[][] = [[]];
  for (const s of segments) {
    if (s.type === 'math') {
      lines[lines.length - 1]!.push(s);
      continue;
    }
    const parts = s.value.split('\n');
    parts.forEach((p, i) => {
      if (i > 0) lines.push([]);
      if (p) lines[lines.length - 1]!.push({ type: 'text', value: p });
    });
  }
  return lines;
}

// ---------- Gras, italique, souligné ----------

type Piece =
  | { k: 'text'; s: string }
  | { k: 'math'; seg: MathSeg }
  | { k: 'delim'; ch: '*' | '+'; len: number; orig: number; canOpen: boolean; canClose: boolean }
  | { k: 'node'; node: Inline };

const SPACE = /\s/;
const DIGIT = /[0-9]/;

function tokenize(line: Segment[]): Piece[] {
  // Caractère voisin, formules comprises (une formule compte comme un caractère non blanc)
  const flat: Array<{ ch: string; math?: MathSeg }> = [];
  for (const s of line) {
    if (s.type === 'math') flat.push({ ch: 'x', math: s });
    else for (const ch of s.value) flat.push({ ch });
  }
  const out: Piece[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ k: 'text', s: buf });
    buf = '';
  };
  let i = 0;
  while (i < flat.length) {
    const c = flat[i]!;
    if (c.math) {
      flush();
      out.push({ k: 'math', seg: c.math });
      i++;
      continue;
    }
    if (c.ch === '*' || c.ch === '+') {
      let j = i;
      while (j < flat.length && !flat[j]!.math && flat[j]!.ch === c.ch) j++;
      const len = j - i;
      const prev = i > 0 ? flat[i - 1]!.ch : '';
      const next = j < flat.length ? flat[j]!.ch : '';
      let canOpen = next !== '' && !SPACE.test(next);
      let canClose = prev !== '' && !SPACE.test(prev);
      // « 3*4 » : multiplication, jamais un marqueur
      if (c.ch === '*' && len === 1 && DIGIT.test(prev) && DIGIT.test(next)) canOpen = canClose = false;
      // Seul « ++ » souligne ; « + », « +++ »… restent du texte
      if (c.ch === '+' && len !== 2) canOpen = canClose = false;
      if (canOpen || canClose) {
        flush();
        out.push({ k: 'delim', ch: c.ch, len, orig: len, canOpen, canClose });
      } else buf += c.ch.repeat(len);
      i = j;
      continue;
    }
    buf += c.ch;
    i++;
  }
  flush();
  return out;
}

function toInlines(pieces: Piece[]): Inline[] {
  const out: Inline[] = [];
  const push = (n: Inline) => {
    const last = out[out.length - 1];
    if (n.kind === 'text' && last?.kind === 'text') last.text += n.text;
    else out.push(n);
  };
  for (const p of pieces) {
    if (p.k === 'text') push({ kind: 'text', text: p.s });
    else if (p.k === 'math') push({ kind: 'math', tex: p.seg.tex, display: p.seg.display, raw: p.seg.raw });
    else if (p.k === 'delim') {
      if (p.len > 0) push({ kind: 'text', text: p.ch.repeat(p.len) });
    } else push(p.node);
  }
  return out;
}

/** Appariement des marqueurs, d'après la règle de CommonMark (simplifiée) */
function parseInline(line: Segment[]): Inline[] {
  let ps = tokenize(line);
  let i = 0;
  while (i < ps.length) {
    const c = ps[i]!;
    if (c.k !== 'delim' || !c.canClose || c.len === 0) {
      i++;
      continue;
    }
    let found = -1;
    for (let j = i - 1; j >= 0; j--) {
      const o = ps[j]!;
      if (o.k !== 'delim' || o.ch !== c.ch || !o.canOpen || o.len === 0) continue;
      // Règle de 3 de CommonMark : évite d'apparier « **a*b** » de travers
      if (c.ch === '*' && (o.canClose || c.canOpen) && (o.orig + c.orig) % 3 === 0 && !(o.orig % 3 === 0 && c.orig % 3 === 0)) continue;
      found = j;
      break;
    }
    if (found < 0 || found === i - 1) {
      i++;
      continue;
    }
    const o = ps[found] as Extract<Piece, { k: 'delim' }>;
    const use = c.ch === '+' ? 2 : o.len >= 2 && c.len >= 2 ? 2 : 1;
    const kind: 'strong' | 'em' | 'u' = c.ch === '+' ? 'u' : use === 2 ? 'strong' : 'em';
    const node: Piece = { k: 'node', node: { kind, children: toInlines(ps.slice(found + 1, i)) } };
    o.len -= use;
    c.len -= use;
    const before = ps.slice(0, o.len > 0 ? found + 1 : found);
    const after = ps.slice(c.len > 0 ? i : i + 1);
    ps = [...before, node, ...after];
    i = before.length + 1;
  }
  return toInlines(ps);
}

// ---------- Listes ----------

const LIST_RE = /^( *)([-•]|\d{1,2}\.) +/;

function listLine(line: Segment[]): { level: 0 | 1; marker: string; ordered: boolean; rest: Segment[] } | null {
  const first = line[0];
  if (!first || first.type !== 'text') return null;
  const m = LIST_RE.exec(first.value);
  if (!m) return null;
  const remaining = first.value.slice(m[0].length);
  const rest: Segment[] = remaining ? [{ type: 'text', value: remaining }, ...line.slice(1)] : line.slice(1);
  if (rest.length === 0) return null;
  const marker = m[2]!;
  return { level: m[1]!.length >= 2 ? 1 : 0, marker, ordered: /\d/.test(marker), rest };
}

/** Structure complète d'un champ : blocs de lignes et listes, dans l'ordre. */
export function parseRich(text: string): Block[] {
  const blocks: Block[] = [];
  let lines: LinesBlock | null = null;
  let list: ListBlock | null = null;
  for (const line of toLines(splitMath(text))) {
    const li = listLine(line);
    if (!li) {
      list = null;
      if (!lines) blocks.push((lines = { kind: 'lines', lines: [] }));
      lines.lines.push(parseInline(line));
      continue;
    }
    lines = null;
    const item: ListItem = { marker: li.marker, content: parseInline(li.rest) };
    const parent = list?.items[list.items.length - 1];
    if (li.level === 1 && parent) {
      // Second niveau : rattaché à l'élément précédent (un seul niveau d'imbrication)
      parent.sub ??= { kind: 'list', ordered: li.ordered, items: [] };
      parent.sub.items.push(item);
      continue;
    }
    if (!list || list.ordered !== li.ordered) blocks.push((list = { kind: 'list', ordered: li.ordered, items: [] }));
    list.items.push(item);
  }
  return blocks;
}

export function hasList(blocks: readonly Block[]): boolean {
  return blocks.some((b) => b.kind === 'list');
}

// ---------- Texte brut ----------

function inlineText(nodes: readonly Inline[]): string {
  return nodes.map((n) => (n.kind === 'text' ? n.text : n.kind === 'math' ? n.raw : inlineText(n.children))).join('');
}

function listText(list: ListBlock, indent: string): string[] {
  const out: string[] = [];
  for (const it of list.items) {
    out.push(`${indent}${list.ordered ? it.marker : '•'} ${inlineText(it.content)}`);
    if (it.sub) out.push(...listText(it.sub, indent + '  '));
  }
  return out;
}

const MAY_FORMAT = /[*+]|^ *[-•] /m;
const MAY_LIST = /^ *([-•]|\d{1,2}\.) /m;

/**
 * Contenu seul, pour savoir si une carte a changé (classement des modifications, src/imports/changeKind.ts) :
 * marqueurs de mise en forme retirés comme dans plainText, et marqueurs de liste (puces et numéros) retirés aussi.
 * Ajouter du gras, de l'italique, du souligné ou une liste ne change donc pas une carte.
 */
export function contentText(text: string): string {
  if (!MAY_FORMAT.test(text) && !MAY_LIST.test(text)) return text;
  const out: string[] = [];
  const items = (list: ListBlock) => {
    for (const it of list.items) {
      out.push(inlineText(it.content));
      if (it.sub) items(it.sub);
    }
  };
  for (const b of parseRich(text)) {
    if (b.kind === 'lines') out.push(...b.lines.map(inlineText));
    else items(b);
  }
  return out.join('\n');
}

/**
 * Texte sans marqueurs de mise en forme : « ** », « * », « ++ » retirés, puces « - » remplacées par « • ».
 * Utilisé là où le texte s'affiche brut (aperçus, extraits de recherche) et pour la recherche.
 */
export function plainText(text: string): string {
  if (!MAY_FORMAT.test(text)) return text;
  const out: string[] = [];
  for (const b of parseRich(text)) {
    if (b.kind === 'lines') out.push(...b.lines.map(inlineText));
    else out.push(...listText(b, ''));
  }
  return out.join('\n');
}
