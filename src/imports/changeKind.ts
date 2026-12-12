// v1.3 (lot B) : classement automatique d'une carte modifiée, à l'import comme dans le formulaire. Fonctions pures.
//
// Règle validée par Al le 7 décembre 2026, appliquée sans aucune question :
//  - changement léger (faute de frappe, ponctuation, mot remplacé) : la carte garde toute sa progression ;
//  - reformulation : la carte garde son niveau mais revient le lendemain pour vérification ; une réussite la remet à
//    sa place, un échec la fait repartir normalement ;
//  - question entièrement différente : la carte repart comme nouvelle pour ses propres échéances ; la maîtrise de la
//    notion reste comptée grâce à l'historique par notion (la question remplacée garde ses propres preuves).
// Un nouvel identifiant donne une nouvelle carte (plan d'import), sans passer par ce classement.
//
// Ce qui est comparé : la question (pour un QCM, l'énoncé et toutes les propositions, dans un ordre indépendant des
// lettres) et la réponse attendue (pour un QCM, le texte de la bonne proposition). Classement, explication, astuce,
// type et difficulté ne changent rien à la mémorisation.
//
// Mesures, sur des textes normalisés (minuscules, sans accents ni ponctuation, symboles significatifs conservés :
// opérateurs, signes, séparateurs décimaux, pour cent, degrés, devises ; voir tokens) :
//  - faute de frappe : mêmes mots, sauf des mots d'au moins 4 lettres à une seule opération près (lettre ajoutée,
//    retirée, remplacée ou deux lettres interverties) ;
//  - mot remplacé : un seul mot ajouté, retiré ou remplacé, dans un texte d'au moins 4 mots ;
//  - recouvrement : part des mots porteurs de sens (hors mots outils, pluriels ramenés au singulier) communs aux deux
//    versions, rapportée à la plus longue ; reformulation à partir de 50 % ;
//  - réponse complétée : tous les mots porteurs de sens de la réponse la plus courte se retrouvent dans l'autre ;
//  - un nombre, un signe, un opérateur ou une négation modifiés ne sont jamais une simple faute de frappe ni un simple
//    mot remplacé : la carte est au moins vérifiée le lendemain.
// Le classement combine la question et la réponse (voir combine) : en cas de doute, il penche vers la vérification
// (reformulation), et un changement à la fois de la question et de la réponse donne une question différente.
// 12 décembre 2026 (demande d'Al) : la comparaison porte sur le contenu seul (contentText) ; gras, italique, souligné et
// listes ajoutés ou retirés ne changent pas une carte (sans cela, « ** » et « ++ » comptaient comme des opérateurs).
import { contentText } from '../domain/richFormat';
import type { Card, McqOption } from '../domain/types';

export type ChangeKind = 'none' | 'light' | 'reworded' | 'different';

/** Champs qui comptent pour la mémorisation */
export type MemoryContent = Pick<Card, 'formatQuestion' | 'question' | 'options' | 'correctOptionId' | 'reponse'>;

export const CHANGE_RULE = {
  /** Mot remplacé : texte d'au moins 4 mots */
  swapMinWords: 4,
  /** Reformulation : au moins 50 % de mots porteurs de sens communs */
  rewordOverlap: 0.5,
  /** Question différente mais réponse inchangée et longue (au moins 5 mots porteurs de sens) : reformulation */
  longAnswerWords: 5,
  /** Faute de frappe : mots d'au moins 4 lettres, une seule opération */
  typoMinLetters: 4,
} as const;

const STOP = new Set(
  (
    'a ai as au aux avec c ce ces cet cette d dans de des du elle elles en es est et etait eu il ils j je l la le les leur leurs lui m ma me mes mon ' +
    'nous on ou par pour qu que quel quelle quelles quels qui quoi s sa se ses son sont sur t ta te tes ton tu un une vos votre vous y ' +
    'the an of to in on at for by with is are was were be been being do does did what which who whom whose how when where why this that ' +
    'these those it its as from into than then there their they them you he she we his her our your my me us and or but if'
  ).split(' '),
);
const NEGATION = new Set('ne n pas non jamais aucun aucune ni sans not no never none nor without'.split(' '));

// ---------- Découpage en mots et en symboles ----------
// La comparaison porte sur le contenu, pas sur l'exactitude : elle doit seulement voir qu'un « 5 » devenu « −5 », un
// « 8 × 7 » devenu « 8 + 7 » ou un « 1,5 » devenu « 15 » changent le sens, et qu'à l'inverse « 1,5 » et « 1.5 »,
// « 8 x 7 » et « \( 8 \times 7 \) », « x² » et « x^2 » s'écrivent différemment mais disent la même chose.

/** Symboles qui comptent ; « ÷ » est ramené à « / » */
const OPERATORS = '+-×/=≠≈<>≤≥±∓^√∞∑∏∫∂∈∉∪∩';
const UNITS = '%‰°€$£¥';
const BRACKETS = '()[]';
const SIGNS = '+-±∓';
const WORD_CHAR = /[\p{L}\p{N}]/u;
const DIGIT = /\p{N}/u;
/** Caractère après lequel + ou − relie deux termes (sinon c'est le signe du nombre qui suit) */
const OPERAND_END = /[\p{L}\p{N})\]%‰°€$£¥]/u;

const SUPERSCRIPT: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-' };
const LATEX: Record<string, string> = {
  times: '×', cdot: '×', ast: '×', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', leqslant: '≤', ge: '≥', geq: '≥', geqslant: '≥',
  ne: '≠', neq: '≠', approx: '≈', simeq: '≈', lt: '<', gt: '>', sqrt: '√', infty: '∞', sum: '∑', prod: '∏', int: '∫',
  partial: '∂', in: '∈', notin: '∉', cup: '∪', cap: '∩', minus: '-', plus: '+', '%': '%', $: '$',
};
const simple = (x: string) => /^\s*[\p{L}\p{N}.,]*\s*$/u.test(x);

/** Écriture commune : accents, exposants, formules LaTeX, variantes typographiques des symboles. */
function canonical(s: string): string {
  return s
    .replace(/[⁰¹²³⁴-⁹⁺⁻]+/g, (m) => `^${[...m].map((c) => SUPERSCRIPT[c] ?? c).join('')}`)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    // LaTeX : délimiteurs, fractions simples, commandes connues ; les autres gardent leur nom (\alpha → alpha)
    .replace(/\$\$|\\[()[\]]/g, ' ')
    .replace(/\\(?:left|right|big|bigg|big[lr]|bigg[lr])\b/g, ' ')
    .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a: string, b: string) => ` ${simple(a) ? a : `(${a})`} / ${simple(b) ? b : `(${b})`} `)
    .replace(/\\([a-z]+|[%$])/g, (_, c: string) => ` ${LATEX[c] ?? c} `)
    .replace(/\\[,;:! ]/g, ' ')
    // Flèches : simple liaison entre deux idées
    .replace(/<=>|<->|==>|-->|=>|->|[→⇒⟶⟹↔⇔←⇐]/g, ' ')
    .replace(/<=/g, '≤')
    .replace(/>=/g, '≥')
    .replace(/!=/g, '≠')
    // Moins : toutes les variantes ; tiret demi-cadratin traité à part ; tiret cadratin = ponctuation
    .replace(/[‐‑‒−﹣－]/g, '-')
    .replace(/[—―]/g, ' ')
    // Multiplication et division
    .replace(/[*⋅∙✕✖]/g, '×')
    .replace(/(\p{N})\s*[x·]\s*(?=\p{N})/gu, '$1 × ')
    .replace(/[∕⁄]/g, '/')
    // Séparateur décimal : virgule ou point entre deux chiffres
    .replace(/(\p{N})[,.](?=\p{N})/gu, '$1.');
}

/**
 * Mots, nombres (avec leur signe et leurs décimales) et symboles significatifs, dans l'ordre du texte.
 * Le trait d'union entre deux mots (« a-t-il », « élasticité-prix ») reste un séparateur ; parenthèses et crochets ne
 * comptent que dans une formule (texte contenant un opérateur).
 */
export function tokens(text: string): string[] {
  const t = canonical(text);
  const out: string[] = [];
  const prev = (k: number) => {
    for (let j = k - 1; j >= 0; j--) if (t[j] !== ' ') return t[j]!;
    return '';
  };
  const next = (k: number) => {
    for (let j = k + 1; j < t.length; j++) if (t[j] !== ' ') return t[j]!;
    return '';
  };
  const wordEnd = (k: number) => {
    let j = k;
    while (j < t.length && (WORD_CHAR.test(t[j]!) || (t[j] === '.' && DIGIT.test(t[j - 1] ?? '') && DIGIT.test(t[j + 1] ?? '')))) j++;
    return j;
  };
  let i = 0;
  while (i < t.length) {
    const c = t[i]!;
    if (WORD_CHAR.test(c)) {
      const j = wordEnd(i);
      out.push(t.slice(i, j));
      i = j;
      continue;
    }
    if (SIGNS.includes(c) || c === '–') {
      const before = prev(i);
      const after = t[i + 1] ?? '';
      const unary = !OPERAND_END.test(before);
      // Signe d'un nombre : « −5 », « x = -5 », « (+3) »
      if (unary && DIGIT.test(after)) {
        const j = wordEnd(i + 1);
        out.push((c === '–' ? '-' : c) + t.slice(i + 1, j));
        i = j;
        continue;
      }
      const digits = DIGIT.test(before) || DIGIT.test(next(i));
      // Tiret demi-cadratin : un moins seulement entre deux nombres ; trait d'union : seulement près d'un nombre ou
      // devant un terme (« = -b »)
      const keep =
        c === '–' ? DIGIT.test(before) && DIGIT.test(next(i)) : c !== '-' || digits || (unary && (WORD_CHAR.test(after) || after === '('));
      if (keep) out.push(c === '–' ? '-' : c);
      i++;
      continue;
    }
    if (c === '/') {
      if (DIGIT.test(prev(i)) || DIGIT.test(next(i))) out.push('/');
    } else if (c === '÷') out.push('/');
    else if (OPERATORS.includes(c) || UNITS.includes(c) || BRACKETS.includes(c)) out.push(c);
    i++;
  }
  return out.some((w) => w.length === 1 && OPERATORS.includes(w)) ? out : out.filter((w) => !BRACKETS.includes(w));
}

/** Texte normalisé (mots et symboles séparés par une espace), utilisé aussi pour ordonner les propositions d'un QCM */
export function normalizeText(s: string): string {
  return tokens(s).join(' ');
}

const wordsOf = (s: string) => (s ? tokens(s) : []);
const isNumber = (w: string) => DIGIT.test(w);
const isSymbol = (w: string) => w.length === 1 && (OPERATORS.includes(w) || UNITS.includes(w) || BRACKETS.includes(w));
const stem = (w: string) => {
  let x = w;
  if (x.length > 3) x = x.replace(/(es|s|x)$/, '');
  if (x.length > 4) x = x.replace(/e$/, '');
  return x;
};

/** Distance d'édition avec transposition (Damerau restreinte), bornée : renvoie max + 1 au-delà. */
function osa(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length]![b.length]!;
}

/** Deux mots identiques, ou à une faute de frappe près (mots d'au moins 4 lettres, sans chiffre). */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (isNumber(a) || isNumber(b) || NEGATION.has(a) || NEGATION.has(b)) return false;
  if (Math.min(a.length, b.length) < CHANGE_RULE.typoMinLetters) return false;
  return osa(a, b, 1) <= 1;
}

/** Nombre de mots ajoutés, retirés ou remplacés (mots à une faute près considérés égaux). */
function wordEdits(a: readonly string[], b: readonly string[]): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (near(a[i - 1]!, b[j - 1]!) ? 0 : 1));
    prev.splice(0, prev.length, ...cur);
  }
  return prev[b.length]!;
}

// Les symboles ne comptent pas dans le recouvrement (un « / » commun ne rapproche pas « 6/8 » de « 9/12 ») : ils
// comptent dans les mots remplacés et rendent la modification sensible.
const contentWords = (ws: readonly string[]) => new Set(ws.filter((w) => !isSymbol(w) && (isNumber(w) || (!STOP.has(w) && !NEGATION.has(w)))).map(stem));
const numbers = (ws: readonly string[]) => ws.filter(isNumber).sort();
const negations = (ws: readonly string[]) => ws.filter((w) => NEGATION.has(w)).length;
const symbols = (ws: readonly string[]) => ws.filter(isSymbol).sort();

/** same : identique ; minor : fautes de frappe (réponse : aussi mêmes mots porteurs de sens dans un autre ordre) */
export type Delta = 'same' | 'minor' | 'swap' | 'extended' | 'reworded' | 'different';

export interface TextComparison {
  delta: Delta;
  /** Mots porteurs de sens communs / plus longue version */
  overlap: number;
  /** Mots porteurs de sens communs / plus courte version */
  containment: number;
  /** Mots porteurs de sens de la version la plus courte */
  shorter: number;
}

/**
 * Écart entre deux versions d'un texte. `answer` : texte d'une réponse (la réponse complétée est reconnue ; un nombre
 * remplacé ou un mot remplacé y change le fait attendu).
 */
export function compareText(before: string, after: string, answer = false): TextComparison {
  const wa = wordsOf(before);
  const wb = wordsOf(after);
  const ca = contentWords(wa);
  const cb = contentWords(wb);
  const common = [...ca].filter((w) => cb.has(w)).length;
  const overlap = Math.max(ca.size, cb.size) ? common / Math.max(ca.size, cb.size) : 1;
  const shorter = Math.min(ca.size, cb.size);
  const containment = shorter ? common / shorter : 1;
  const out = (delta: Delta): TextComparison => ({ delta, overlap, containment, shorter });
  if (wa.join(' ') === wb.join(' ')) return out('same');
  const na = numbers(wa);
  const nb = numbers(wb);
  const numberReplaced = na.some((x) => !nb.includes(x)) && nb.some((x) => !na.includes(x));
  // Nombre, signe, opérateur, unité ou négation modifiés
  const sensitive = na.join(' ') !== nb.join(' ') || negations(wa) !== negations(wb) || symbols(wa).join(' ') !== symbols(wb).join(' ');
  const edits = wordEdits(wa, wb);
  if (!sensitive && wa.length === wb.length && edits === 0) return out('minor');
  if (answer) {
    // Mêmes mots porteurs de sens (ordre, articles, « c'est ») : même réponse
    if (!sensitive && ca.size > 0 && overlap === 1) return out('minor');
    if (numberReplaced) return out(edits <= 1 || overlap >= CHANGE_RULE.rewordOverlap ? 'reworded' : 'different');
    if (shorter > 0 && containment === 1) return out('extended');
    if (overlap >= CHANGE_RULE.rewordOverlap || (edits <= 1 && Math.min(wa.length, wb.length) >= CHANGE_RULE.swapMinWords)) return out('reworded');
    return out('different');
  }
  // Un seul mot remplacé : changement léger, sauf s'il touche un nombre, un signe, un opérateur ou une négation
  if (edits <= 1 && Math.min(wa.length, wb.length) >= CHANGE_RULE.swapMinWords) return out(sensitive ? 'reworded' : 'swap');
  if (sensitive && edits <= 1) return out('reworded');
  if (overlap >= CHANGE_RULE.rewordOverlap) return out('reworded');
  return out('different');
}

const correctText = (c: MemoryContent) => contentText(c.options?.find((o: McqOption) => o.id === c.correctOptionId)?.text ?? c.reponse);
/** Question telle qu'elle est posée : énoncé, et pour un QCM ses propositions dans un ordre indépendant des lettres */
const questionText = (c: MemoryContent, withOptions: boolean) =>
  withOptions && c.formatQuestion === 'mcq' && c.options?.length
    ? [contentText(c.question), ...c.options.map((o) => contentText(o.text)).sort((x, y) => normalizeText(x).localeCompare(normalizeText(y)))].join(' \n ')
    : contentText(c.question);
/** Réponse attendue : texte de la bonne proposition d'un QCM, sinon la réponse */
const answerText = (c: MemoryContent) => (c.formatQuestion === 'mcq' ? correctText(c) : contentText(c.reponse));

export interface ChangeAnalysis {
  kind: ChangeKind;
  question: TextComparison;
  answer: TextComparison;
  formatChanged: boolean;
}

/**
 * Classement d'une modification.
 *
 * | Réponse \ Question  | identique, faute | mot remplacé | reformulée | différente                        |
 * |---------------------|------------------|--------------|------------|-----------------------------------|
 * | identique, faute    | aucun, léger     | léger        | reformul.  | reformul. si réponse longue, sinon différente |
 * | complétée           | reformul.        | reformul.    | reformul.  | différente                        |
 * | reformulée          | reformul.        | différente   | différente | différente                        |
 * | différente          | reformul.        | différente   | différente | différente                        |
 *
 * Une réponse modifiée sous une question inchangée est une correction : vérification (reformulation). Un changement de
 * format (QCM ↔ question ouverte) demande au moins une vérification.
 */
export function analyseChange(before: MemoryContent, after: MemoryContent): ChangeAnalysis {
  // Format changé (QCM ↔ question ouverte) : seuls les énoncés se comparent
  const formatChanged = before.formatQuestion !== after.formatQuestion;
  const q = compareText(questionText(before, !formatChanged), questionText(after, !formatChanged));
  const a = compareText(answerText(before), answerText(after), true);
  const kind = combine(q, a);
  const bumped = formatChanged && (kind === 'none' || kind === 'light') ? 'reworded' : kind;
  return { kind: bumped, question: q, answer: a, formatChanged };
}

export function classifyChange(before: MemoryContent, after: MemoryContent): ChangeKind {
  return analyseChange(before, after).kind;
}

function combine(q: TextComparison, a: TextComparison): ChangeKind {
  const qSame = q.delta === 'same' || q.delta === 'minor';
  switch (a.delta) {
    case 'same':
    case 'minor':
      if (q.delta === 'same') return a.delta === 'same' ? 'none' : 'light';
      if (q.delta === 'minor' || q.delta === 'swap') return 'light';
      if (q.delta === 'different') return a.shorter >= CHANGE_RULE.longAnswerWords ? 'reworded' : 'different';
      return 'reworded';
    case 'extended':
      return q.delta === 'different' ? 'different' : 'reworded';
    default:
      // Réponse reformulée ou différente : correction si la question est inchangée, sinon autre question
      return qSame ? 'reworded' : 'different';
  }
}
