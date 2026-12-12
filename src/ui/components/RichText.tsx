// Affichage sûr d'un texte de carte : jamais de HTML exécuté.
// Formules : seules les délimitations LaTeX explicites \( … \), \[ … \] et $$ … $$ sont rendues par KaTeX
// (le « $ » simple est ignoré pour ne pas confondre avec des montants en dollars).
// Mise en forme (12 décembre 2026, lot 1) : **gras**, *italique*, ++souligné++ et listes, analysés par
// src/domain/richFormat.ts et construits en éléments React ; le texte reste échappé par React.
import katex from 'katex';
import { memo, type ReactNode } from 'react';
import { hasList, parseRich, type Inline, type ListBlock } from '../../domain/richFormat';

export { splitMath, type Segment } from '../../domain/richFormat';

function renderTex(tex: string, display: boolean): string {
  // trust:false interdit \href, \url, \htmlClass… ; KaTeX échappe le texte : aucune injection HTML possible.
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, strict: 'ignore', maxExpand: 500 });
}

function inlines(nodes: readonly Inline[], key: string): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`;
    switch (n.kind) {
      case 'text':
        return <span key={k}>{n.text}</span>;
      case 'math':
        return <span key={k} className={n.display ? 'math-block' : 'math-inline'} dangerouslySetInnerHTML={{ __html: renderTex(n.tex, n.display) }} />;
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
