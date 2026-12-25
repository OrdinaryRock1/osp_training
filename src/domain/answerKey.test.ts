import { makeSyntheticKey, makeSyntheticTest } from '../test/fixtures';
import {
  buildVerifiedKey,
  checkAnswerKey,
  parseAnswerKey,
  parseDraft,
  parseKeyConfirmations,
  unconfirmedContent,
  type AnswerKeyDraft,
  type KeyConfirmations,
} from './answerKey';

const verifiedTest = () =>
  makeSyntheticTest({ answerKey: { file: 'answer-key.json', status: 'verified' } });

describe('parseAnswerKey', () => {
  it('přijme platný klíč', () => {
    expect(parseAnswerKey(makeSyntheticKey()).ok).toBe(true);
  });
  it('ověřený klíč vyžaduje verifiedAt, neověřený ho nesmí mít', () => {
    expect(parseAnswerKey(makeSyntheticKey({ verifiedAt: null })).ok).toBe(false);
    expect(parseAnswerKey(makeSyntheticKey({ status: 'unverified' })).ok).toBe(false);
    expect(parseAnswerKey(makeSyntheticKey({ status: 'unverified', verifiedAt: null })).ok).toBe(
      true,
    );
  });
  it('odmítne odpověď mimo A–E, neznámá pole a neznámou verzi', () => {
    expect(parseAnswerKey({ ...makeSyntheticKey(), answers: { 'sq-1': 'Z' } }).ok).toBe(false);
    expect(parseAnswerKey({ ...makeSyntheticKey(), extra: true }).ok).toBe(false);
    expect(parseAnswerKey({ ...makeSyntheticKey(), schemaVersion: 2 }).ok).toBe(false);
  });
});

describe('checkAnswerKey', () => {
  it('použitelný klíč: oba stavy verified, verze shodná, plné pokrytí', () => {
    const r = checkAnswerKey(verifiedTest(), makeSyntheticKey());
    expect(r.usable).toBe(true);
    expect(r.reasons).toEqual([]);
    expect(r.coverage).toMatchObject({ total: 3, covered: 3, missing: [], unknown: [] });
  });

  it('test bez odkazu na klíč → „Klíč odpovědí není k dispozici“', () => {
    const r = checkAnswerKey(makeSyntheticTest(), makeSyntheticKey());
    expect(r.usable).toBe(false);
    expect(r.reasons).toEqual(['Klíč odpovědí není k dispozici.']);
  });

  it('klíč nenačtený (null) není použitelný', () => {
    expect(checkAnswerKey(verifiedTest(), null).usable).toBe(false);
  });

  it('nesoulad stavů: test unverified, klíč verified → nepoužitelný', () => {
    const t = makeSyntheticTest({ answerKey: { file: 'answer-key.json', status: 'unverified' } });
    expect(checkAnswerKey(t, makeSyntheticKey()).usable).toBe(false);
  });

  it('nesoulad stavů: test verified, klíč unverified → nepoužitelný', () => {
    const key = makeSyntheticKey({ status: 'unverified', verifiedAt: null });
    expect(checkAnswerKey(verifiedTest(), key).usable).toBe(false);
  });

  it('jiná verze obsahu nebo jiný test → nepoužitelný', () => {
    expect(
      checkAnswerKey(verifiedTest(), makeSyntheticKey({ testContentVersion: 'v0' })).usable,
    ).toBe(false);
    expect(checkAnswerKey(verifiedTest(), makeSyntheticKey({ testId: 'jiny' })).usable).toBe(false);
  });

  it('částečný klíč je nepoužitelný a hlásí pokrytí', () => {
    const r = checkAnswerKey(verifiedTest(), makeSyntheticKey({ answers: { 'sq-1': 'A' } }));
    expect(r.usable).toBe(false);
    expect(r.coverage).toMatchObject({ total: 3, covered: 1, missing: ['sq-2', 'sq-3'] });
  });

  it('neznámá otázka v klíči a odpověď mimo možnosti otázky → nepoužitelný', () => {
    const extra = checkAnswerKey(
      verifiedTest(),
      makeSyntheticKey({ answers: { 'sq-1': 'A', 'sq-2': 'B', 'sq-3': 'C', 'sq-9': 'A' } }),
    );
    expect(extra.usable).toBe(false);
    expect(extra.coverage?.unknown).toEqual(['sq-9']);
    // sq-1 má jen A–C, odpověď D není platná
    const outside = checkAnswerKey(
      verifiedTest(),
      makeSyntheticKey({ answers: { 'sq-1': 'D', 'sq-2': 'B', 'sq-3': 'C' } }),
    );
    expect(outside.usable).toBe(false);
  });
});

describe('parseDraft', () => {
  const base = { schemaVersion: 1, testId: 'synthetic-test', generatedAt: '2026-01-01T00:00:00Z' };
  it('kandidát musí odpovídat právě jedné tučné možnosti', () => {
    const ok = {
      questionId: 'sq-1',
      state: 'candidate',
      candidate: 'B',
      boldOptions: ['B'],
      signals: ['font-name'],
    };
    expect(parseDraft({ ...base, candidates: [ok] }).ok).toBe(true);
    expect(parseDraft({ ...base, candidates: [{ ...ok, boldOptions: ['A', 'B'] }] }).ok).toBe(
      false,
    );
    expect(parseDraft({ ...base, candidates: [{ ...ok, candidate: null }] }).ok).toBe(false);
  });
  it('nejistá otázka nesmí mít kandidáta', () => {
    const u = {
      questionId: 'sq-1',
      state: 'uncertain',
      candidate: null,
      boldOptions: [],
      signals: [],
    };
    expect(parseDraft({ ...base, candidates: [u] }).ok).toBe(true);
    expect(parseDraft({ ...base, candidates: [{ ...u, candidate: 'A' }] }).ok).toBe(false);
  });
});

describe('buildVerifiedKey (kandidát → ověřený klíč)', () => {
  const test = makeSyntheticTest();
  const draft: AnswerKeyDraft = {
    schemaVersion: 1,
    testId: 'synthetic-test',
    generatedAt: '2026-01-01T00:00:00.000Z',
    candidates: [
      {
        questionId: 'sq-1',
        state: 'candidate',
        candidate: 'A',
        boldOptions: ['A'],
        signals: ['font-name'],
        note: null,
      },
      {
        questionId: 'sq-2',
        state: 'candidate',
        candidate: 'B',
        boldOptions: ['B'],
        signals: ['font-name'],
        note: null,
      },
      {
        questionId: 'sq-3',
        state: 'uncertain',
        candidate: null,
        boldOptions: [],
        signals: [],
        note: null,
      },
    ],
  };
  const confirmations = (items: KeyConfirmations['items']): KeyConfirmations => ({
    schemaVersion: 1,
    testId: 'synthetic-test',
    items,
  });
  const build = (items: KeyConfirmations['items'], d = draft) =>
    buildVerifiedKey({
      test,
      draft: d,
      confirmations: confirmations(items),
      keyVersion: 'k1',
      now: new Date('2026-02-02T10:00:00Z'),
    });

  it('bez potvrzení se klíč nevytvoří (kandidáti se nepřebírají automaticky)', () => {
    const r = build([]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/Nepotvrzené otázky \(3\)/);
  });

  it('částečné potvrzení nestačí', () => {
    const r = build([
      { questionId: 'sq-1', decision: 'confirmed', answer: 'A' },
      { questionId: 'sq-2', decision: 'confirmed', answer: 'B' },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/sq-3/);
  });

  it('úplné potvrzení vytvoří ověřený klíč z potvrzených odpovědí', () => {
    const r = build([
      { questionId: 'sq-1', decision: 'confirmed', answer: 'A' },
      { questionId: 'sq-2', decision: 'corrected', answer: 'C' },
      { questionId: 'sq-3', decision: 'corrected', answer: 'D' },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.key.status).toBe('verified');
    expect(r.key.verifiedAt).toBe('2026-02-02T10:00:00.000Z');
    expect(r.key.testContentVersion).toBe('v1');
    expect(r.key.answers).toEqual({ 'sq-1': 'A', 'sq-2': 'C', 'sq-3': 'D' });
    // výsledek je použitelný podle pravidla použitelnosti
    const published = {
      ...test,
      answerKey: { file: 'answer-key.json' as const, status: 'verified' as const },
    };
    expect(checkAnswerKey(published, r.key).usable).toBe(true);
  });

  it('„confirmed“ u nejisté otázky nebo s jinou odpovědí než kandidát je chyba', () => {
    const r1 = build([
      { questionId: 'sq-1', decision: 'confirmed', answer: 'A' },
      { questionId: 'sq-2', decision: 'confirmed', answer: 'B' },
      { questionId: 'sq-3', decision: 'confirmed', answer: 'C' },
    ]);
    expect(r1.ok).toBe(false);
    const r2 = build([
      { questionId: 'sq-1', decision: 'confirmed', answer: 'B' },
      { questionId: 'sq-2', decision: 'confirmed', answer: 'B' },
      { questionId: 'sq-3', decision: 'corrected', answer: 'C' },
    ]);
    expect(r2.ok).toBe(false);
  });

  it('odmítne odpověď mimo možnosti otázky, neznámou otázku a cizí test', () => {
    expect(
      build([
        { questionId: 'sq-1', decision: 'corrected', answer: 'D' }, // sq-1 má jen A–C
        { questionId: 'sq-2', decision: 'corrected', answer: 'B' },
        { questionId: 'sq-3', decision: 'corrected', answer: 'C' },
      ]).ok,
    ).toBe(false);
    expect(
      build([
        { questionId: 'sq-1', decision: 'corrected', answer: 'A' },
        { questionId: 'sq-2', decision: 'corrected', answer: 'B' },
        { questionId: 'sq-3', decision: 'corrected', answer: 'C' },
        { questionId: 'sq-9', decision: 'corrected', answer: 'A' },
      ]).ok,
    ).toBe(false);
    expect(build([], { ...draft, testId: 'jiny' }).ok).toBe(false);
  });
});

describe('potvrzení', () => {
  it('parseKeyConfirmations odmítne duplicitní otázku', () => {
    const item = { questionId: 'sq-1', decision: 'corrected', answer: 'A' };
    expect(parseKeyConfirmations({ schemaVersion: 1, testId: 't', items: [item, item] }).ok).toBe(
      false,
    );
  });
  it('unconfirmedContent vrací nepotvrzené a „needs_fix“', () => {
    const missing = unconfirmedContent(['a', 'b', 'c'], {
      schemaVersion: 1,
      testId: 't',
      items: [
        { questionId: 'a', decision: 'confirmed' },
        { questionId: 'b', decision: 'needs_fix' },
      ],
    });
    expect(missing).toEqual(['b', 'c']);
  });
});

describe('otázky se skupinami možností (A–D + E–H)', () => {
  const grouped = () => {
    const t = verifiedTest();
    const q = t.sections[0]!.questions[0]!;
    q.options = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    q.optionGroups = [
      { id: 'g1', options: ['A', 'B', 'C', 'D'] },
      { id: 'g2', options: ['E', 'F', 'G', 'H'] },
    ];
    return { t, id: q.id };
  };
  const key = (id: string, answer: unknown) =>
    makeSyntheticKey({ answers: { ...makeSyntheticKey().answers, [id]: answer } as never });

  it('klíč s odpovědí za každou skupinu je použitelný', () => {
    const { t, id } = grouped();
    expect(checkAnswerKey(t, key(id, { g1: 'B', g2: 'G' })).usable).toBe(true);
  });

  it('jedna odpověď u otázky se skupinami, chybějící nebo cizí skupina i písmeno mimo skupinu nejsou použitelné', () => {
    const { t, id } = grouped();
    for (const answer of ['B', { g1: 'B' }, { g1: 'B', g2: 'A' }, { g1: 'B', g2: 'G', g3: 'A' }]) {
      expect(checkAnswerKey(t, key(id, answer)).usable, JSON.stringify(answer)).toBe(false);
    }
  });

  describe('potvrzení po skupinách', () => {
    interface Slot {
      questionId: string;
      answer: string;
      groupId?: string;
    }
    const slot = (questionId: string, answer: string, groupId?: string): Slot => ({
      questionId,
      ...(groupId ? { groupId } : {}),
      answer,
    });
    const slots = (id: string) => [
      slot(id, 'B', 'g1'),
      slot(id, 'G', 'g2'),
      ...['sq-1', 'sq-2', 'sq-3'].filter((q) => q !== id).map((q) => slot(q, 'B')),
    ];
    const buildWith = (edit: (items: Slot[], id: string) => Slot[]) => {
      const { t, id } = grouped();
      const draft = parseDraft({
        schemaVersion: 1,
        testId: t.id,
        generatedAt: '2026-01-01T00:00:00Z',
        candidates: slots(id).map(({ answer, ...rest }) => ({
          ...rest,
          state: 'candidate',
          candidate: answer,
          boldOptions: [answer],
          signals: [],
        })),
      });
      const confirmations = parseKeyConfirmations({
        schemaVersion: 1,
        testId: t.id,
        items: edit(slots(id), id).map((x) => ({ decision: 'confirmed', ...x })),
      });
      if (!draft.ok || !confirmations.ok) throw new Error('neplatná syntetická data');
      const result = buildVerifiedKey({
        test: t,
        draft: draft.data,
        confirmations: confirmations.data,
        keyVersion: 'k1',
        now: new Date('2026-01-01'),
      });
      return { result, t, id };
    };

    it('každá skupina potvrzená → použitelný klíč s odpovědí za skupinu', () => {
      const { result, t, id } = buildWith((items) => items);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.key.answers[id]).toEqual({ g1: 'B', g2: 'G' });
      expect(checkAnswerKey(t, result.key).usable).toBe(true);
    });

    it('část skupin, cizí skupina, písmeno z jiné skupiny ani odpověď bez skupiny neprojdou', () => {
      const edits: Array<(items: Slot[], id: string) => Slot[]> = [
        (items) => items.slice(1),
        (items, id) => [...items, slot(id, 'A', 'g3')],
        (items, id) => [slot(id, 'G', 'g1'), ...items.slice(1)],
        (items, id) => [slot(id, 'B'), ...items.slice(2)],
        (items) => items.map((x) => (x.groupId === 'g2' ? { ...x, answer: 'H' } : x)),
      ];
      for (const edit of edits) expect(buildWith(edit).result.ok).toBe(false);
    });

    it('chyby nikdy neprozradí písmeno odpovědi', () => {
      const { result } = buildWith((items) => items.map((x) => ({ ...x, answer: 'H' })));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.join(' ')).not.toMatch(/\b[A-H]\b/);
      const { t, id } = grouped();
      for (const bad of ['B', { g1: 'H', g2: 'A' }])
        expect(checkAnswerKey(t, key(id, bad)).reasons.join(' ')).not.toMatch(/\b[A-H]\b/);
      expect(checkAnswerKey(verifiedTest(), key('sq-1', 'H')).reasons.join(' ')).not.toMatch(
        /\b[A-H]\b/,
      );
    });
  });

  it('odpovědi po skupinách u otázky bez skupin nejsou použitelné', () => {
    expect(checkAnswerKey(verifiedTest(), key('sq-1', { g1: 'A' })).usable).toBe(false);
  });
});
