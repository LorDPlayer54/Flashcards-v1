// 12 décembre 2026 : le texte pour l'IA décrit le format réellement lu par l'import ; son exemple s'importe sans anomalie.
import { describe, expect, it } from 'vitest';
import { parseRich, plainText } from '../domain/richFormat';
import { buildCards } from '../imports/buildCards';
import { autoDetectMapping, validateMapping } from '../imports/columnMapping';
import { parseCsvBytes } from '../imports/csvParse';
import { AI_PROMPT, AI_PROMPT_EXAMPLE, AI_PROMPT_HEADER } from './aiPrompt';

const imported = () => {
  const parsed = parseCsvBytes(new TextEncoder().encode(AI_PROMPT_EXAMPLE));
  const mapping = autoDetectMapping(parsed.headers);
  return { parsed, mapping, built: buildCards(parsed.rows, mapping, {}, { rowNumbers: parsed.rowNumbers }) };
};

describe('texte pour créer des cartes avec une IA', () => {
  it('reprend l’en-tête et l’exemple, et se termine par la demande à compléter', () => {
    expect(AI_PROMPT).toContain(`Première ligne, exactement :\n${AI_PROMPT_HEADER}\n`);
    expect(AI_PROMPT).toContain(AI_PROMPT_EXAMPLE);
    expect(AI_PROMPT.trimEnd().endsWith('Documents joints :')).toBe(true);
    expect(AI_PROMPT).not.toMatch(/<[a-z]/i);
  });

  it('l’en-tête recommandé est reconnu automatiquement, colonne par colonne', () => {
    const { parsed, mapping } = imported();
    expect(parsed.encoding).toBe('utf-8');
    expect(parsed.headers).toHaveLength(11);
    expect(mapping).toEqual({
      externalId: 0,
      matiere: 1,
      theme: 2,
      lecon: 3,
      notion: 4,
      typePedagogique: 5,
      difficulte: 6,
      question: 7,
      reponse: 8,
      explication: 9,
      astucePiege: 10,
    });
    expect(validateMapping(mapping, {})).toEqual([]);
  });

  it('l’exemple s’importe sans anomalie : une question ouverte et un QCM corrigé automatiquement', () => {
    const { parsed, built } = imported();
    expect(parsed.rejected).toEqual([]);
    expect(parsed.warnings).toEqual([]);
    expect(built.issues).toEqual([]);
    expect(built.drafts).toHaveLength(2);
    const [open, mcq] = built.drafts;
    expect(open).toMatchObject({ externalId: 'GEO-0001', formatQuestion: 'open', matiere: 'Géographie', lecon: 'Côte d’Ivoire', difficulte: 'Facile' });
    expect(mcq).toMatchObject({ externalId: 'CALC-0001', formatQuestion: 'mcq', correctOptionId: 'B', typePedagogique: 'Application' });
    expect(mcq!.lecon).toBeUndefined();
    expect(mcq!.question).toBe('Combien font 15 % de 80 ?');
    expect(mcq!.options!.map((o) => `${o.id}) ${o.text}`)).toEqual(['A) 8', 'B) 12', 'C) 15', 'D) 68']);
  });

  it('la mise en forme de l’exemple est celle que l’application affiche', () => {
    const { built } = imported();
    const expl = built.drafts[1]!.explication!;
    const blocks = parseRich(expl);
    const lists = blocks.filter((b) => b.kind === 'list');
    expect(lists.map((l) => (l.kind === 'list' ? [l.ordered, l.items.length] : null))).toEqual([
      [true, 3],
      [false, 1],
      [false, 1],
      [false, 1],
    ]);
    expect(JSON.stringify(blocks)).toContain('"kind":"strong"');
    expect(plainText(expl)).not.toContain('**');
    expect(plainText(built.drafts[0]!.explication!)).toContain('Règle : Yamoussoukro');
  });
});
