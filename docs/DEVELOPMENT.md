# Vývoj

## Lokální spuštění

Požadavky: Node.js 22.12+ (požadavek Vitest 5; testováno na Node 24) a npm. Příkazy se spouštějí v kořeni repozitáře.

```bash
npm install
npm run catalog          # vygeneruje public/tests/catalog.json (běží sám před dev, test a build)
npm run dev              # vývojový server (http://localhost:5173), lokální produkční katalog
npm run dev:fixtures     # totéž se SYNTETICKÝMI daty z dev-fixtures/ (jen vývoj)
npm run test             # unit a integrační testy (Vitest)
npm run test:e2e         # E2E testy v Edge a Firefoxu (Playwright)
npm run lint             # ESLint (včetně jsx-a11y)
npm run typecheck        # TypeScript strict
npm run format           # Prettier (format:check jen kontroluje)
npm run validate:content # validace public/tests stejnými schématy jako aplikace
npm run build            # validate:content + typecheck + produkční build + verify:dist
npm run verify:dist      # kontrola dist/: žádná syntetická data, PDF ani drafty
npm run preview          # náhled produkčního buildu (jiný port, tedy prázdná databáze)
npm start                # sestaví a spustí na http://localhost:5173
npm run importer -- ...  # lokální importní nástroj (viz výše)
npm run fixtures:generate # znovu vygeneruje dev-fixtures/ (vyžaduje Edge nebo Chrome)
```

Ve vývojovém režimu je navíc dostupná stránka `#/dev/komponenty` (galerie komponent). Do produkčního buildu se nezahrnuje.

### Syntetická vývojová data

`dev-fixtures/` obsahuje **zjevně smyšlená** data (id i názvy začínají `synthetic-`/„SYNTETICKÝ“) vytvořená samotnou importní pipeline ze syntetického PDF a několik záměrně chybných testů, které ukazují izolaci chyb v katalogu. Nejsou oficiálním obsahem a nikdy se nedostanou do produkčního buildu: režim `fixtures` nelze použít pro `build`, `validate:content` odmítá syntetická data v `public/` a `verify:dist` kontroluje výstup.

## Technická rozhodnutí

- **Routing:** `HashRouter` (`#/katalog`, …). Funguje na statickém hostingu v kořeni i v podadresáři bez serverových rewrite pravidel.
- **Verze nástrojů:** Vite 8, React 19, Tailwind CSS 4, Vitest 5, ESLint 9 (`eslint-plugin-jsx-a11y` zatím nepodporuje ESLint 10) a TypeScript 6 (`typescript-eslint` zatím nepodporuje TypeScript 7).
- **Řešení testu:** v detailu testu jde spustit celý test, jeden oddíl s limitem nebo procvičování oddílu bez limitu. Klávesy: `A`–`H` vybere nebo zruší možnost, `←`/`→` přechází mezi úlohami, `M` označí k návratu. Pokusy jsou jen v tomto prohlížeči. Pokus jde otevřít jen v jedné záložce (Web Locks), proto aplikace potřebuje HTTPS nebo `localhost`.
- **Interní náhled:** neověřený test nejde spustit. Ve vývojovém režimu ho ukáže `#/dev/nahled/<test-id>`, bez časomíry a ukládání; v produkčním buildu tato stránka není.
- **Téma:** světlý režim je výchozí. Volba (světlý / tmavý / systémový) se ukládá do IndexedDB store `settings` a zrcadlí do `localStorage` (klíč `scio-osp-practice:theme`). Inline skript v `index.html` nastaví téma před vykreslením, aby nic neproblikávalo.
- **Design tokeny:** CSS proměnné v `src/styles/index.css`. Kontrast dvojic text/pozadí v obou režimech hlídá test `src/styles/contrast.test.ts` (WCAG AA).
- **Písmo:** systémový font stack, žádné externí fonty ani trackery.
- **Validace dat:** Zod schémata v `src/domain` (přísná, odmítají neznámé klíče a neznámé `schemaVersion`) sdílí aplikace, validátor obsahu i importní nástroj.
- **Kořen obsahu:** nadřazený adresář adresáře s `catalog.json`; cesty v katalogu se resolvují vůči němu, obrázky vůči adresáři testu. Díky tomu funguje nasazení do podadresáře.
- **Importní nástroj:** TypeScript spouštěný přes `tsx`; PDF čte `pdfjs-dist`, obrázky vykresluje Edge/Chrome přes `playwright-core` (prohlížeč se nestahuje).

## E2E testy

```bash
npx playwright install firefox   # jednou; Edge se použije nainstalovaný v systému
npm run test:e2e
```

Testy (`e2e/`) si samy sestaví produkční verzi bez `public/` do `e2e/.dist`, vyrobí **syntetický** obsah do dočasného adresáře a spustí ho na náhodném portu, nikdy na 5173. Prohlížeč má vždy nový dočasný profil. Skutečných testů ani uložených pokusů se nedotknou. Do testovacího sestavení se přidá jeden záznam o vydání pro syntetický test, aby šel vyzkoušet rozbor starší verze. Výstupy (snímky, trasy) jsou v `e2e/.results`.

Firefox je sestavení dodávané s Playwrightem, ne ten nainstalovaný v systému.

## Vývojový postup

Vývoj prováděj podle pořadí v [`TASKS.md`](TASKS.md). Před každou fází přečti projektové dokumenty a zkontroluj stav repozitáře. Dokončení fáze potvrď až po splnění jejích akceptačních kritérií.

## Design reference

Referenční návrh [`design.png`](design.png) slouží pro rozvržení testovací obrazovky, časový panel, zelené akcenty, záznamový arch a vyhodnocení. Výchozí je světlý režim; tmavý se blíží snímku.
