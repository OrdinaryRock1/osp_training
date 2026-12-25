import { useEffect } from 'react';

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

const usable = (el: HTMLElement) =>
  el.isConnected &&
  !el.matches(':disabled') &&
  (el.checkVisibility?.({ visibilityProperty: true }) ?? true);

/**
 * Prvek s fokusem může zmizet nebo se vypnout (poslední úloha, smazaný pokus, odevzdání). Fokus by
 * spadl na stránku a klávesnice by začínala od začátku. Přesune se proto na nejbližší použitelný
 * ovládací prvek ve stejné části, jinak na nadpis stránky.
 */
export function useFocusRescue() {
  useEffect(() => {
    let last: HTMLElement | null = null;
    let ancestors: HTMLElement[] = [];
    const remember = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLElement)) return;
      last = event.target;
      ancestors = [];
      for (let el = last.parentElement; el && el.id !== 'obsah'; el = el.parentElement)
        ancestors.push(el);
    };
    const rescue = () => {
      const active = document.activeElement;
      if (!last || usable(last) || (active !== last && active !== document.body)) return;
      if (document.querySelector('dialog[open]')) return;
      // Jen blízké okolí; dál už by fokus skočil na nesouvisející ovládací prvek.
      let target = ancestors
        .slice(0, 3)
        .filter((a) => a.isConnected)
        .flatMap((a) => [...a.querySelectorAll<HTMLElement>(FOCUSABLE)])
        .find(usable);
      if (!target) {
        target = document.querySelector<HTMLElement>('main h1') ?? undefined;
        if (target) target.tabIndex = -1;
      }
      // Stránka se může teprve načítat: poslední prvek zůstane a zkusí se to po další změně.
      if (!target) return;
      last = null;
      target.focus();
    };
    const observer = new MutationObserver(rescue);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'class'],
    });
    document.addEventListener('focusin', remember);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', remember);
    };
  }, []);
}
