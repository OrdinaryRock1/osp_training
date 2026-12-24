import { createContext, useContext } from 'react';
import { createRepository } from '../data/db/repository';
import type { ExamServices } from '../services/examSession';

/** Výchozí služby. Databáze se otevře až při prvním použití. */
export const defaultServices: ExamServices = {
  repository: createRepository(),
  locks: typeof navigator === 'undefined' ? null : (navigator.locks ?? null),
  now: () => Date.now(),
};

/** Testy podstrčí vlastní databázi, zámky a hodiny. */
export const ServicesContext = createContext<ExamServices>(defaultServices);
export const useServices = () => useContext(ServicesContext);
