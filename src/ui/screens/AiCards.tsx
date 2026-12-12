// 12 décembre 2026 (demande d'Al) : Plus › Créer des cartes avec une IA.
// Trois étapes, un texte prêt à copier pour l'IA (src/guide/aiPrompt.ts) et l'accès direct à l'import.
import { useRef, useState } from 'react';
import { AI_PROMPT } from '../../guide/aiPrompt';
import { Disclosure } from '../components/common';
import { href } from '../router';

/** Copie dans le presse-papiers ; repli sur l'ancienne commande de copie ; false si les deux échouent. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* repli ci-dessous */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

const STEPS = [
  { title: 'Copiez le texte', text: "Il explique à l'IA comment préparer les cartes pour l'application." },
  { title: "Collez-le dans l'IA de votre choix", text: 'Complétez la fin du texte : matière, sujets, nombre de cartes. Vous pouvez joindre vos cours ou un livre.' },
  { title: 'Importez le fichier obtenu', text: "Enregistrez le fichier CSV donné par l'IA, puis importez-le." },
];

export function AiCards() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const textRef = useRef<HTMLPreElement>(null);

  const copy = async () => {
    if (await copyText(AI_PROMPT)) {
      setStatus('Texte copié.');
      return;
    }
    // Copie refusée : le texte est affiché et sélectionné, pour une copie à la main
    setOpen(true);
    setStatus('Copie impossible : le texte est sélectionné, copiez-le.');
    requestAnimationFrame(() => {
      const el = textRef.current;
      if (!el) return;
      el.scrollIntoView({ block: 'nearest' });
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    });
  };

  return (
    <>
      <section className="panel">
        <h2 className="panel-title">En trois étapes</h2>
        <ol className="guide-steps ai-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="guide-step-n" aria-hidden="true">
                {i + 1}
              </span>
              <span>
                <strong>{s.title}</strong>
                <span>{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
        <div className="button-stack ai-actions">
          <button type="button" className="btn primary block" onClick={() => void copy()}>
            Copier le texte
          </button>
          <a className="btn secondary block" href={href('import')}>
            Importer le fichier
          </a>
        </div>
        <p className="help" role="status">
          {status ?? 'Pour compléter ou corriger un jeu de cartes, joignez aussi son fichier.'}
        </p>
      </section>
      <section className="panel ai-text">
        <button type="button" className="disclosure-head" aria-expanded={open} aria-controls="ai-prompt" onClick={() => setOpen((o) => !o)}>
          <span>
            <span className="disclosure-title">Le texte pour l'IA</span>
            <span className="disclosure-sub">Format des cartes, mise en forme et exemple</span>
          </span>
          <Disclosure open={open} />
        </button>
        <pre id="ai-prompt" ref={textRef} className="ai-prompt" tabIndex={0} hidden={!open}>
          {AI_PROMPT}
        </pre>
      </section>
    </>
  );
}
