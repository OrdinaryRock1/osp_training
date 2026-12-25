import { typeOfInstruction, typeRanges, typesByNumber } from './questionTypes';
import type { Structure } from './structure';

// Jen krátké rozlišující úseky, ne celé texty ze zdroje.
it('typ určí jen jednoznačná skupinová instrukce', () => {
  expect(typeOfInstruction('porovnejte hodnoty\nvýrazů')).toBe('porovnavani-hodnot');
  expect(typeOfInstruction('Vyřešte následující slovní úlohy')).toBe('slovni-ulohy');
  expect(typeOfInstruction('Úlohy řešte v libovolném pořadí.')).toBeNull();
  expect(typeOfInstruction('Přečtěte si oba texty. Přečtěte si uvedený text.')).toBeNull();
});

it('instrukce oddílu typ nedává a rozsahy se slučují', () => {
  const context = (id: string, scope: 'section' | 'group', text: string) =>
    ({ id, kind: 'instruction', scope, paragraphs: [[{ text }]] }) as never;
  const structure = {
    contexts: [
      context('a', 'section', 'porovnejte hodnoty výrazů'),
      context('b', 'group', 'porovnejte hodnoty výrazů'),
    ],
    questions: [
      { number: 33, contextIds: ['a'] },
      { number: 34, contextIds: ['a'] },
      { number: 40, contextIds: ['a', 'b'] },
      { number: 41, contextIds: ['a', 'b'] },
    ],
  } as unknown as Structure;
  const types = typesByNumber(structure);
  expect(typeRanges(types)).toEqual([
    { type: null, from: 33, to: 33 },
    // Určil uživatel, ne instrukce.
    { type: 'grafy-a-tabulky', from: 34, to: 34 },
    { type: 'porovnavani-hodnot', from: 40, to: 41 },
  ]);
});
