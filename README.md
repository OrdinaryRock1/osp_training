# SCIO OSP Practice

Soukromá aplikace pro procvičování SCIO OSP testů. Běží jen na tomto počítači, bez backendu, přihlášení a cloudu.

> ## ⚠️ Složku `dist/` nikdy nenahrávejte na web
>
> Obsahuje **klíče správných odpovědí** i **celé testy**. Kdokoli by si je mohl stáhnout. Totéž platí pro `public/tests/`, `tools/work/`, PDF v `docs/` a ZIP archivy. S testy se má spouštět jen u vás přes `npm start`. Workflow `pages.yml` nasazuje na GitHub Pages pouze aplikaci s prázdným katalogem.

## Jak aplikaci používat

Potřebujete Node.js 22.12 nebo novější.

```bash
npm install   # jen poprvé a po stažení nové verze
npm start     # sestaví aplikaci a spustí ji
```

Potom otevřete **http://localhost:5173**. Ukončíte ji `Ctrl+C`.

- **Vždy stejná adresa.** Pokusy jsou uložené v prohlížeči pro adresu `http://localhost:5173`. V jiném prohlížeči, profilu nebo na jiné adrese je neuvidíte. Když je port obsazený (běží druhé `npm start` nebo `npm run dev`), příkaz skončí hláškou a jiný port nepoužije.
- **Spuštění testu:** Katalog → test → „Spustit celý test“, jeden oddíl, nebo procvičování bez limitu. Čas běží i po zavření stránky. Uspání počítače se do času počítá.
- **Klávesy při řešení:** `A`–`H` vybere nebo zruší možnost, `←`/`→` přechází mezi úlohami, `M` označí k návratu.
- **Po odevzdání** uvidíte hrubé skóre a rozbor. Na stránce „Procvičit“ jsou chybné otázky a náhodný výběr.
- **Zálohujte.** Vymazání dat prohlížeče pokusy smaže. Zálohu stáhnete a obnovíte v Nastavení; aplikace ji po každých 5 dokončených pokusech připomene.
- **Hodiny počítače.** Posun zpět čas pokusu nepřidá, dokud je stránka otevřená; po obnovení stránky ho vrátí. Posun dopředu se počítá jako uplynulý čas a může oddíl ukončit; aplikace ho od uspání záměrně neodlišuje. Posun během otevřené stránky aplikace ohlásí, po obnovení stránky jen tehdy, když jsou hodiny před začátkem oddílu.

## Jak přidat další test

Obsah testů není v gitu. Správné odpovědi jsou ve zdrojovém PDF vyznačené tučně, proto některé kroky prozrazují klíč.

`<id>` je název pracovního adresáře, který vypíše druhý krok.

1. Ulož PDF do `docs/` pod názvem `OSP_RRRR-MM_mesic[_A|B].pdf`.
2. `npm run scio -- docs/<soubor>.pdf` rozebere PDF (ukládá i návrh klíče, **spoiler**).
3. `npm run scio:bridge -- docs/<soubor>.pdf` připraví `tools/work/<id>/` s obrázky otázek; nic nepublikuje.
4. `npm run scio:verify -- docs/<soubor>.pdf` porovná obrázky se zdrojem (vyžaduje Poppler). Otázky FAIL nebo REVIEW musí být vyřešené.
5. `npm run importer -- reports <id>`, zkontroluj obsah, potvrď otázky v `content-confirmations.json` a spusť `npm run importer -- publish-content <id>`.
6. Až test absolvuješ, klíč (**prozrazuje odpovědi**): `npm run importer -- key-draft <id>`, potom buď `key-check` a `key-confirm` (potřebují otisky `klic-otisky.json`), nebo `key-reports` a ruční `key-confirmations.json`; nakonec `publish-key`.
7. Bodování doplň do `meta.json` (jen doložené) a zapiš `publish-scoring`; typy úloh `publish-types`.
8. `npm run validate:content` a zkontroluj test v aplikaci.

Při výměně už publikovaného testu (`--replace`) doplň do `src/domain/contentRevisions.ts`, které otázky se změnily, jinak se starší pokusy nebudou počítat do statistik.

Přidání testu nevyžaduje úpravu aplikace. Podrobnosti a ruční varianta: [`docs/IMPORT.md`](docs/IMPORT.md).

## Dokumentace

- [`docs/IMPORT.md`](docs/IMPORT.md): import testů, kontroly, formát adresářů.
- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md): příkazy, testy, technická rozhodnutí.
- [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md): účel, rozsah a pravidla.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): vrstvy, datové kontrakty, časovač, vyhodnocení.
- [`docs/DATABASE.md`](docs/DATABASE.md): IndexedDB, migrace, zálohy.
- [`docs/TASKS.md`](docs/TASKS.md): fáze a jejich stav.
- [`docs/PDF_ANALYSIS.md`](docs/PDF_ANALYSIS.md): rozbor zdrojových PDF.
