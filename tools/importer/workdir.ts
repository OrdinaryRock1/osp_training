import { join, resolve } from 'node:path';

/** Pracovní adresář importu. Leží mimo `public/` a je v `.gitignore`. */
export const DEFAULT_WORK_ROOT = resolve('tools', 'work');

export function workPaths(workRoot: string, testId: string) {
  const dir = join(workRoot, testId);
  return {
    dir,
    pdf: join(dir, 'source.pdf'),
    extraction: join(dir, 'extraction.json'),
    ir: join(dir, 'ir.json'),
    draft: join(dir, 'answer-key.draft.json'),
    warnings: join(dir, 'warnings.json'),
    meta: join(dir, 'meta.json'),
    questionsDir: join(dir, 'questions'),
    reviewDir: join(dir, 'review'),
    contentConfirmations: join(dir, 'content-confirmations.json'),
    keyConfirmations: join(dir, 'key-confirmations.json'),
  };
}
export type WorkPaths = ReturnType<typeof workPaths>;
