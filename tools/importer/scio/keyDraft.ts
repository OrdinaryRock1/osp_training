import {
  parseDraft,
  type AnswerKeyDraft,
  type KeyConfirmations,
} from '../../../src/domain/answerKey';
import type { CleanDocument } from '../ir';
import { compareWithFingerprints, type Fingerprints } from '../keyFingerprints';
import type { ScioDraft } from './outputs';

/**
 * Draft klíče ze SCIO analýzy → draft importéru (po skupinách). Musí sedět zdrojové PDF, otázky,
 * skupiny i písmena možností; jinak chyba bez jediného písmene odpovědi.
 */
export function toImporterDraft(
  draft: ScioDraft,
  doc: CleanDocument,
  pdfSha256: string,
): AnswerKeyDraft {
  const errors: string[] = [];
  if (draft.testId !== doc.testId) errors.push('Draft a obsah patří k různým testům.');
  if (draft.source.sha256 !== pdfSha256) errors.push('Draft vznikl z jiného PDF.');
  const byId = new Map(draft.questions.map((q) => [q.id, q]));
  if (byId.size !== doc.questions.length) errors.push('Počet otázek draftu a obsahu se liší.');
  const candidates = doc.questions.flatMap((question) => {
    const source = byId.get(question.id);
    const groups = question.groups ?? [{ id: 'g1', options: question.options.map((o) => o.label) }];
    const same =
      source?.groups.length === groups.length &&
      groups.every((g, i) => {
        const s = source.groups[i]!;
        return s.id === g.id && s.labels.join() === g.options.join();
      });
    if (!source || !same) {
      errors.push(`Skupiny možností otázky ${question.id} v draftu neodpovídají obsahu.`);
      return [];
    }
    return source.groups.map((g) => ({
      questionId: question.id,
      ...(question.groups ? { groupId: g.id } : {}),
      state: g.state,
      candidate: g.candidate,
      boldOptions: g.marks.map((m) => m.label),
      signals: [...new Set(g.marks.flatMap((m) => m.signals))],
      note: g.note,
    }));
  });
  if (errors.length) throw new Error(errors.join(' '));
  const parsed = parseDraft({
    schemaVersion: 1,
    testId: draft.testId,
    generatedAt: draft.generatedAt,
    candidates,
  });
  if (!parsed.ok) throw new Error('Převedený draft neprošel schématem.');
  return parsed.data;
}

/**
 * Potvrzení celého klíče na základě ÚPLNÉ shody s nezávisle přečteným klíčem. Při jediné neshodě
 * nebo nejisté odpovědi nevznikne nic.
 */
export function confirmByFingerprints(
  source: ScioDraft,
  draft: AnswerKeyDraft,
  fingerprints: Fingerprints,
): KeyConfirmations {
  const result = compareWithFingerprints(source, fingerprints);
  if (!result.ok || draft.candidates.length !== result.total)
    throw new Error(
      `Shoda s otisky není úplná: ${result.matched} z ${result.total}; otázky ${result.problems.join(', ') || '–'}.`,
    );
  return {
    schemaVersion: 1,
    testId: draft.testId,
    items: draft.candidates.map((c) => ({
      questionId: c.questionId,
      ...(c.groupId ? { groupId: c.groupId } : {}),
      decision: 'confirmed',
      answer: c.candidate!,
    })),
  };
}
