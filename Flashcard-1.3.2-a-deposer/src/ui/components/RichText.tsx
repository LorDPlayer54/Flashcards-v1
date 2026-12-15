// Affichage sûr d'un texte de carte : jamais de HTML exécuté.
// Formules : seules les délimitations LaTeX explicites \( … \), \[ … \] et $$ … $$ sont rendues par KaTeX
// (le « $ » simple est ignoré pour ne pas confondre avec des montants en dollars).
// Mise en forme (12 décembre 2026, lot 1) : **gras**, *italique*, ++souligné++ et listes, analysés par
// src/domain/richFormat.ts et construits en éléments React ; le texte reste échappé par React.
// Figures (1.3.2, lot 2) : SVG analysé en liste blanche par src/domain/svgFigure.ts, puis reconstruit élément par
// élément ; la chaîne d'origine n'est jamais injectée. Fond clair et encre sombre dans tous les thèmes.
// Formules en bloc plus larges que l'écran (dominos, pyramides, grilles) : réduites pour tenir dans la largeur (1.3.2).
import katex from 'katex';
import { createElement, memo, useLayoutEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { hasList, parseRich, type Inline, type ListBlock } from '../../domain/richFormat';
import { parseFigure, type FigureNode } from '../../domain/svgFigure';

export { splitMath, type Segment } from '../../domain/richFormat';

function renderTex(tex: string, display: boolean): string {
  // trust:false interdit \href, \url, \htmlClass… ; KaTeX échappe le texte : aucune injection HTML possible.
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, strict: 'ignore', maxExpand: 500 });
}

/** Formule en bloc : si elle dépasse la largeur disponible, sa taille est réduite (jusqu'à la moitié) pour tenir. */
function MathBlock({ tex }: { tex: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Réduction par passes : traits de tableau et marges ne rétrécissent pas avec la police, une seule règle de trois
    // laissait quelques pixels de trop dans une bulle étroite (correction en fin de test)
    const fit = () => {
      el.style.fontSize = '';
      const have = el.clientWidth;
      if (have <= 0) return;
      let scale = 1;
      for (let pass = 0; pass < 4 && el.scrollWidth > have + 1 && scale > 0.5; pass++) {
        scale = Math.max(0.5, (scale * (have - 2)) / el.scrollWidth);
        el.style.fontSize = `${scale * 100}%`;
      }
    };
    fit();
    // Les polices des formules se chargent à la première formule affichée : nouvelle mesure une fois chargées
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    fonts?.addEventListener?.('loadingdone', fit);
    if (typeof ResizeObserver === 'undefined') return () => fonts?.removeEventListener?.('loadingdone', fit);
    let last = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== last) {
        last = el.clientWidth;
        fit();
      }
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      fonts?.removeEventListener?.('loadingdone', fit);
    };
  }, [tex]);
  return <span ref={ref} className="math-block" dangerouslySetInnerHTML={{ __html: renderTex(tex, true) }} />;
}

/** Attributs SVG écrits avec un trait d'union, nommés autrement par React */
const SVG_PROPS: Record<string, string> = {
  'stroke-width': 'strokeWidth',
  'fill-opacity': 'fillOpacity',
  'stroke-opacity': 'strokeOpacity',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'font-size': 'fontSize',
  'font-weight': 'fontWeight',
  'text-anchor': 'textAnchor',
  'dominant-baseline': 'dominantBaseline',
};

function buildSvg(n: FigureNode, key: string, rootProps?: Record<string, unknown>): ReactElement {
  const props: Record<string, unknown> = { key };
  for (const [name, value] of n.attrs) {
    if (name === 'xmlns') continue;
    // Racine : dimensions et description fixées par l'application (viewBox seul fixe les proportions)
    if (rootProps && (name === 'width' || name === 'height' || name === 'role' || name === 'aria-label')) continue;
    props[SVG_PROPS[name] ?? name] = value;
  }
  if (rootProps) Object.assign(props, rootProps);
  const children = n.children.map((c, i) => (typeof c === 'string' ? c : buildSvg(c, `${key}.${i}`)));
  return createElement(n.tag, props, ...children);
}

/** Figure d'une carte ; « [figure illisible] » si elle ne passe pas la liste blanche */
function FigureView({ raw, alone }: { raw: string; alone: boolean }) {
  const fig = parseFigure(raw);
  if (!fig) return <span className="fig-bad">[figure illisible]</span>;
  const attr = (a: string) => fig.root.attrs.find(([k]) => k === a)?.[1];
  const w = Number(attr('width'));
  const h = Number(attr('height'));
  const viewBox = attr('viewBox') ?? (w > 0 && h > 0 ? `0 0 ${w} ${h}` : undefined);
  const cls = `fig${alone ? ' fig-alone' : ''}${fig.ratio >= 2 ? ' fig-wide' : ''}`;
  return (
    <span className={cls}>
      {buildSvg(fig.root, 'f', { viewBox, role: 'img', 'aria-label': fig.label || 'figure', focusable: 'false', style: { aspectRatio: String(fig.ratio) } })}
    </span>
  );
}

/** Une figure seule sur sa ligne (blancs autour admis) */
const aloneFigure = (line: readonly Inline[]) => {
  const solid = line.filter((n) => !(n.kind === 'text' && !n.text.trim()));
  return solid.length === 1 && solid[0]!.kind === 'figure';
};

function inlines(nodes: readonly Inline[], key: string): ReactNode[] {
  const alone = aloneFigure(nodes);
  return nodes.map((n, i) => {
    const k = `${key}.${i}`;
    switch (n.kind) {
      case 'text':
        return <span key={k}>{n.text}</span>;
      case 'figure':
        return <FigureView key={k} raw={n.raw} alone={alone} />;
      case 'math':
        if (n.display) return <MathBlock key={k} tex={n.tex} />;
        return <span key={k} className="math-inline" dangerouslySetInnerHTML={{ __html: renderTex(n.tex, n.display) }} />;
      case 'strong':
        return <strong key={k}>{inlines(n.children, k)}</strong>;
      case 'em':
        return <em key={k}>{inlines(n.children, k)}</em>;
      case 'u':
        return <u key={k}>{inlines(n.children, k)}</u>;
    }
  });
}

/** Lignes jointes par des retours à la ligne, comme avant (white-space: pre-wrap) */
function lineRun(lines: readonly Inline[][], key: string): ReactNode[] {
  const out: ReactNode[] = [];
  lines.forEach((l, i) => {
    if (i > 0) out.push('\n');
    out.push(...inlines(l, `${key}.${i}`));
  });
  return out;
}

function List({ list, k }: { list: ListBlock; k: string }) {
  const items = list.items.map((it, i) => (
    <li key={i} className="rich-li">
      <span className="rich-mark">{list.ordered ? it.marker : '•'}</span>
      <span className="rich-li-body">
        {inlines(it.content, `${k}.${i}`)}
        {it.sub && <List list={it.sub} k={`${k}.${i}.s`} />}
      </span>
    </li>
  ));
  return list.ordered ? <ol className="rich-list">{items}</ol> : <ul className="rich-list">{items}</ul>;
}

export const RichText = memo(function RichText({ text, className }: { text: string; className?: string }) {
  const blocks = parseRich(text);
  // Sans liste : un seul flux de texte, comme avant l'évolution
  if (!hasList(blocks)) {
    return <div className={`rich ${className ?? ''}`}>{blocks.flatMap((b, i) => (b.kind === 'lines' ? lineRun(b.lines, `b${i}`) : []))}</div>;
  }
  return (
    <div className={`rich has-list ${className ?? ''}`}>
      {blocks.map((b, i) => (b.kind === 'list' ? <List key={i} list={b} k={`b${i}`} /> : <Lines key={i} lines={b.lines} k={`b${i}`} />))}
    </div>
  );
});

/** Espacement d'autant de lignes vides */
function Gap({ n }: { n: number }) {
  if (n === 0) return null;
  return (
    <div className="rich-gap" aria-hidden="true">
      {Array.from({ length: n }, (_, j) => (
        <br key={j} />
      ))}
    </div>
  );
}

/** Lignes autour d'une liste : les lignes vides de début et de fin restent visibles comme espacement */
function Lines({ lines, k }: { lines: readonly Inline[][]; k: string }) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.length === 0) start++;
  while (end > start && lines[end - 1]!.length === 0) end--;
  return (
    <>
      <Gap n={start} />
      {end > start && <div className="rich-lines">{lineRun(lines.slice(start, end), k)}</div>}
      <Gap n={lines.length - end} />
    </>
  );
}
