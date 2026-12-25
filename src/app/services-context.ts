import { createContext, useContext } from 'react';
import { createClock } from '../lib/clock';
import { loadAnswerKey } from '../data/catalog/loadAnswerKey';
import { createRepository } from '../data/db/repository';
import { downloadFile, type BackupServices } from '../services/backup';
import type { EvaluationServices } from '../services/evaluateFinished';
import type { ExamServices } from '../services/examSession';

export type AppServices = ExamServices & EvaluationServices & BackupServices;

// Jedny hodiny pro celou stránku: pokus i zámek klíče musí vidět stejný čas.
const clock = createClock();

/** Výchozí služby. Databáze se otevře až při prvním použití. */
export const defaultServices: AppServices = {
  repository: createRepository(),
  locks: typeof navigator === 'undefined' ? null : (navigator.locks ?? null),
  now: clock.now,
  clockShifted: clock.shifted,
  loadKey: (item) => loadAnswerKey(item),
  download: downloadFile,
};

/** Testy podstrčí vlastní databázi, zámky, hodiny a klíč. */
export const ServicesContext = createContext<AppServices>(defaultServices);
export const useServices = () => useContext(ServicesContext);
