import type { QuestionTypeId } from '../../../src/domain/questionTypes';
import type { Structure } from './structure';

/** Rozlišující úsek znění skupinové instrukce. Nic se neodhaduje z obsahu otázky. */
const RULES: ReadonlyArray<[QuestionTypeId, RegExp]> = [
  ['doplnovani', /prázdná místa, která značí, že ve větě bylo něco vynecháno/],
  ['vztahy-slov', /významový vztah mezi výrazy/],
  ['synonyma-antonyma', /\(synonymum\)/],
  ['nezapadajici-cast', /do něj svým vyzněním nezapadá/],
  ['informace-z-textu', /následující úlohy řešte pouze na základě informací uvedených v textu/],
  ['jeden-text', /Přečtěte si uvedený text/],
  ['dva-texty', /Přečtěte si oba texty/],
  ['porovnavani-hodnot', /porovnejte hodnoty výrazů/],
  ['dostatecnost-tvrzeni', /z otázky a dvou tvrzení/],
  ['slovni-ulohy', /Vyřešte následující slovní úlohy/],
  ['text-nebo-vyraz', /úlohy založené na textu nebo matematickém výrazu/],
  ['soubor-podminek', /na textu a na souboru podmínek/],
];

/** `null` = instrukce neodpovídá právě jednomu typu. */
export function typeOfInstruction(text: string): QuestionTypeId | null {
  const flat = text.replace(/\s+/g, ' ');
  const found = RULES.filter(([, rule]) => rule.test(flat));
  return found.length === 1 ? found[0]![0] : null;
}

/**
 * Typ každé otázky podle instrukce skupiny, do které patří. Instrukce celého oddílu typ neurčuje.
 * Otázka bez skupinové instrukce, s neznámou nebo s víc různými zůstane bez typu.
 */
export function typesByNumber(
  structure: Pick<Structure, 'questions' | 'contexts'>,
): Map<number, QuestionTypeId | null> {
  const groupTypes = new Map(
    structure.contexts
      .filter((c) => c.kind === 'instruction' && c.scope !== 'section')
      .map((c) => [
        c.id,
        typeOfInstruction(c.paragraphs.map((p) => p.map((i) => i.text).join('')).join(' ')),
      ]),
  );
  return new Map(
    structure.questions.map((q) => {
      const types = new Set(
        q.contextIds.filter((id) => groupTypes.has(id)).map((id) => groupTypes.get(id)!),
      );
      return [q.number, types.size === 1 ? [...types][0]! : null];
    }),
  );
}

/** Souvislé rozsahy čísel se stejným typem, např. „1–3“. */
export function typeRanges(
  types: ReadonlyMap<number, string | null>,
): Array<{ type: string | null; from: number; to: number }> {
  const out: Array<{ type: string | null; from: number; to: number }> = [];
  for (const [number, type] of [...types].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && last.type === type && last.to === number - 1) last.to = number;
    else out.push({ type, from: number, to: number });
  }
  return out;
}
