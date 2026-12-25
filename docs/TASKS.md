# TASKS — vývojové fáze

Tento soubor je plán implementace. Fáze se mají dokončovat postupně; nezačínat další fázi, dokud nejsou splněna akceptační kritéria aktuální fáze. Samotné vytvoření této dokumentace není zahájením implementace aplikace.

## Fáze 1 — Základ projektu a design

### Úkoly
- [x] Inicializovat React + TypeScript + Vite projekt.
- [x] Nastavit Tailwind CSS a globální design tokeny.
- [x] Nastavit lint, formátování, TypeScript strict mode a testovací framework.
- [x] Vytvořit základní layout, navigaci a responzivní breakpointy.
- [x] Implementovat přepínání světlého/tmavého/systémového režimu; světlý je výchozí.
- [x] Připravit znovupoužitelné komponenty: Button, Card/Panel, Badge, Tabs, Dialog, EmptyState, ErrorState, LoadingState.
- [x] Vytvořit statické placeholder stránky Dashboard, Katalog, Test, Výsledky a Nastavení bez oficiálního obsahu.
- [x] Ověřit přístupnost klávesnicí a kontrast.

### Akceptační kritéria

Ověřeno 21. 12. 2026 (čistá kopie souborů určených pro Git: `npm ci`, `typecheck`, `lint`, `format:check`, `test`, `build`; ruční ověření v Edge).

- [x] Projekt lze spustit a sestavit podle README (postup ověřen v čisté kopii bez `node_modules` a `dist`).
- [x] Neobsahuje backend, přihlášení ani cloudové SDK (runtime závislosti: `react`, `react-dom`, `react-router-dom`; v `src` žádný síťový kód; produkční build provádí jen požadavky na vlastní soubory).
- [x] Layout funguje na desktopu i mobilu (1440 × 900 a 390 × 844, obě témata, bez horizontálního přetečení).
- [x] Vizuální styl respektuje screenshot (`docs/design.png`) a rozhodnutí o světlém výchozím režimu.
- [x] Placeholder data jsou jasně označená jako vývojová a nejsou zaměnitelná za oficiální test (štítek „Vývojový placeholder“, žádné počty, časy ani bodování).

## Fáze 2a — Katalog, datový model, importní infrastruktura a validace

Rozděleno z původní Fáze 2 (schváleno 21. 12. 2026). Pracuje se výhradně se syntetickými daty, nikoli se skutečnými SCIO podklady. Zpracování skutečného PDF patří do Fáze 2b.

### Úkoly

**Datový model a validace**
- [x] Definovat Zod schémata a TypeScript typy: katalog, definice testu (`test.json`), `answer-key.json`, `answer-key.draft.json`, potvrzení kontroly a `explanations.json`. Schémata jsou přísná (neznámé klíče se odmítají) a odmítají neznámé `schemaVersion`.
- [x] Definovat bezpečné cesty: obrázky a definice jsou omezeny na adresář daného testu (bez `..`, absolutních cest, schémat, zpětných lomítek).
- [x] Definovat pravidlo použitelnosti klíče (stav v `test.json` i v klíči `verified`, shodná verze obsahu testu, pokrytí otázek) a převod kandidátního klíče na ověřený pouze přes explicitní potvrzení každé otázky.

**Načítání a katalog v aplikaci**
- [x] Načítání `public/tests/catalog.json` a jednotlivých `test.json` za běhu (relativně k `BASE_URL`), izolovaně přes `Promise.allSettled`; chyba jednoho testu nesmí shodit ostatní.
- [x] Ošetřit chybné JSON, nedostupný soubor, neznámou verzi schématu, nesoulad `id` a únik z adresáře; zobrazit diagnostiku.
- [x] Katalog s filtrováním podle data, varianty a dostupnosti oddílů (včetně volby „Neuvedeno“) a detail testu s počty a limity načtenými výhradně z metadat. Katalog ani detail nikdy nenačítají `answer-key.json` ani `explanations.json`.
- [x] Kontrola existence obrázků v rámci validace obsahu (ne při každém načtení katalogu); v detailu testu volitelná kontrola na vyžádání.
- [x] Produkční `public/tests/catalog.json` s prázdným seznamem testů; syntetická vývojová data pouze mimo `public/` (`dev-fixtures/`), dostupná jen ve vývojovém režimu.

**Importní infrastruktura (lokální nástroj, `tools/`)**
- [x] Validátor obsahu `npm run validate:content` se stejnými schématy jako aplikace; kontroluje existenci souborů, cesty, konzistenci klíče, zakázané soubory ve `public/` (PDF, `*.draft.json`, kontrolní sestavy) a je součástí `npm run build`.
- [x] Pracovní adresář `tools/work/<test-id>/` mimo servírované soubory (v `.gitignore`).
- [x] Fáze pipeline s oddělenými odpovědnostmi: extrakce PDF → rekonstrukce do čisté reprezentace + kandidátní klíč → vykreslení čistých obrázků jednotným stylem → kontrolní sestavy → publikace do `public/`.
- [x] Detekce tučného písma zaznamenává, který signál ji vyvolal; právě jedna tučná možnost je kandidát, nula nebo více je „nejisté“ a nikdy se nerozhoduje automaticky.
- [x] Kontrolní sestavy rozdělené na **kontrolu obsahu** (čistý obraz vedle extrahovaného textu, bez klíče) a **kontrolu klíče** (kandidáti a nejistoty), aby šel klíč ověřit odděleně a později.
- [x] Publikace je jediný krok, který zapisuje do `public/`; povoluje jen seznam souborů (`test.json`, `questions/*`, `answer-key.json`, `explanations.json`), odmítne neúplné potvrzení a výstup validuje sdílenými schématy. Publikace obsahu a publikace klíče jsou samostatné příkazy.
- [x] Ověřit celý řetězec na syntetickém PDF vytvořeném lokálně z jasně smyšleného obsahu (nestahovat žádná PDF ze scio.cz).
- [x] Ukázkové strukturální JSON soubory bez skutečných otázek a bez falešných klíčů (`docs/examples/`).
- [x] Dokumentace formátu dat a postupu přidání testu.

### Akceptační kritéria

Ověřeno 21. 12. 2026 (unit a integrační testy, `npm run build` včetně `validate:content` a `verify:dist`, ruční ověření v Edge nad syntetickými daty i produkčním buildem v podadresáři). Čeká na schválení.

- [x] Přidání nové definice do katalogu nevyžaduje změnu aplikační logiky (katalog i detail jsou řízené daty; ověřeno na skutečných souborech v `dev-fixtures/`).
- [x] Aplikace nezobrazuje vymyšlené počty, časy ani bodování; chybějící hodnoty jsou „Neuvedeno“, „Časový limit není ověřen“, „Není definováno“.
- [x] Nevalidní test je izolovaně označen jako nedostupný s diagnostikou; ostatní katalog funguje (chybný JSON, neznámá verze schématu, nesoulad id, únik z adresáře, 404, síťová chyba).
- [x] Obrázky a definice se načítají relativně a fungují i při nasazení do podadresáře (produkční build ověřen pod `/osp/sub/`).
- [x] V `test.json`, katalogu ani v `public/` není klíč odpovědí ani pracovní soubor importu; porušení odhalí přísná schémata a validátor (testy zakázaných souborů a vloženého klíče).
- [x] `contentVersion` se počítá jednou sdílenou funkcí a `validate:content` ji vynucuje (přeházené otázky, jiné možnosti nebo obrázek bez nové verze = chyba; změna názvu, metadat či limitů verzi nemění).
- [x] Kontrola obsahu neprozrazuje klíč (varování, výpis ani sestava neobsahují nic o kandidátech); sestava klíče je samostatný příkaz `key-reports`.
- [x] Kandidátní klíč nelze převést na ověřený bez potvrzení každé otázky (`buildVerifiedKey` a `publishKey`, kryto testy).
- [x] Produkční build neobsahuje syntetická data (`verify:dist`, režim `fixtures` nelze použít pro build).

## Fáze 2b — Zpracování skutečných SCIO PDF

Stav: analytická pipeline hotová a schválená (`npm run scio -- docs`, výsledky v `docs/PDF_ANALYSIS.md`). Schválen model 1–2 skupin možností: doména (`optionGroups`, písmena A–H, klíč po skupinách) je implementována; klíč se potvrzuje po skupinách. **Změněné rozhodnutí o otázkách s matematikou, grafem, tabulkou a obrázkem:** dřívější rozhodnutí (ruční přepis do čisté podoby, žádné výřezy) je zrušeno. Tyto části se převádějí **automatickými výřezy ze zdrojového PDF** obecnými pravidly (bez souřadnic pro konkrétní test, viz `docs/PDF_ANALYSIS.md`); běžný text zůstává text; ze zdrojové stránky se nikdy nezobrazí celá stránka ani označení odpovědi (rámeček se zabílí, tučné písmo ve výřezu možnosti = REVIEW a výřez se nepoužije). Varianta B (re-render originálu) se nepoužívá. Ruční přepis a `manual.json` se neprovádí. Kontrola čte Poppler, ne pdf.js. Interní náhled neověřených testů je hotový ve Fázi 3.

### Úkoly
- [x] Matematika, grafy, tabulky a sdílené kontexty: automatické výřezy (`crops.ts`, `inkgrid.ts`), sloučené kontexty a kontrola výřezů proti vykreslení z Poppleru; viz poslední běh `scio:verify`.
- [x] Ověřit rozpoznání tučného písma na skutečném PDF: značka je tučný font u textu možnosti, u matematických/grafických možností rámeček; falešně tučné písmo ani barevný text nenalezeny (všechny texty render mode 0).
- [x] Rekonstruovat každou otázku a možnosti do čisté reprezentace a vykreslit čisté PNG bez zvýraznění odpovědi: hotovo pro všech 9 PDF (594 obrázků); kontrola `leak-style` a ostatní kontroly `scio:verify` neprozrazují klíč.
- [x] Kontrola obsahu a publikace **obsahu bez klíče** pro dva testy: květen 2026 A (`osp-2026-05-kveten-a`) a květen 2025 A (`osp-2025-05-kveten-a`). Uživatel potvrdil všech 66 otázek obou testů; před potvrzením se ověřilo, že obrázky ve `tools/work/<id>/questions` jsou podle SHA-256 shodné s archivy `kveten-2026-A.zip` a `kveten-2025-A.zip`. Od 24. 12. 2026 je publikovaná verze se zvětšenými výřezy a časovými limity (viz níže), bodování není doloženo (`null`). Obsah je v `public/tests/osp-*` (v `.gitignore`); `public/tests/catalog.json` se z něj generuje a v gitu není.
- [x] Klíč obou květnových testů A: draft se shoduje s nezávisle přečteným klíčem (69 z 69 výběrů), uživatel odpovědi potvrdil a klíč je publikovaný lokálně (v `.gitignore`). 25. 12. 2026 se stejně potvrdily a publikovaly i klíče zbylých 7 testů.
- [x] Most `npm run scio:bridge -- docs/<soubor>.pdf` (`tools/importer/scio/bridge.ts`): `clean.json` + automatické výřezy → `tools/work/<id>/{ir.json, meta.json, questions/*.png, render/}`; `meta.verified` vždy `false`. Hotové pro všech 9 PDF.
- [x] Obecné opravy parseru (rozsah instrukcí, podtržení po znacích, kurzíva, nadpisy vlevo/vpravo, počet skupin možností = 69 u všech PDF) s regresními testy; viz `docs/PDF_ANALYSIS.md`.
- [x] `npm run scio:verify` (kontrola obrázků proti zdrojovému PDF, PASS/FAIL/REVIEW, `verify-report.json/html`), brána v `publish-content` a testy se záměrnými chybami. Poslední běh na všech 9 PDF: viz závěrečný report (po rozhodnutí o instrukci v lednu 2025 a přeslikování tučných výrazů nezůstává REVIEW).
- [x] Zbylých 8 PDF: automatické výřezy a kontrola (viz výše), bez ručního přepisu.
- [x] Leden 2025: instrukce na straně 12 je instrukce analytického oddílu (rozhodnutí uživatele); obecné pravidlo „shodný text na začátku analytického oddílu“ (`instructionText.ts`).
- [x] Svislá čára u výrazu platí i pro zadání a kontextové výřezy (REVIEW, výřez se nepoužije, pokud není znakem v PDF, hranou tabulky nebo částí grafu); skupinová instrukce nepřechází přes hranici oddílu (oprava úniku instrukce slovních úloh do otázek 34–39) s testy.
- [x] Absolutní hodnota v zadání a kontextu: dvojice stejných nakreslených čar uzavírajících výraz je povolená (v možnostech zůstává přísné pravidlo); květen A i B 2025 č. 44 jsou převedené výřezem. Nová kontrola `figure-line` (každá nakreslená čára výrazu musí být i v obrázku) a test s odstraněnou čárou.
- [x] Začátky odstavců z PDF (odrážky, „Tvrzení (1)/(2)“, očíslované položky) a kontrola `paragraph-start` v `scio:verify`; stabilní snímek (čekání na písma a obrázky, opakovaný snímek do shody) a shodné hashe dvou generací všech 9 testů.
- [x] „Něk teré“ (květen 2026 A, č. 46–49): mezera doplněná pdf.js bez znaku mezery v PDF se nevkládá, pokud je odstup menší než 0,18 velikosti písma (kontrola `space-split` hlásí odstup pod 0,16) (`fakeSpaceItems` v `layout.ts`); nová kontrola `space-split` v `scio:verify` hlásí takové rozdělení, i když ho Poppler čte stejně; syntetické `answer-key.json` z fixtures a ukázky v `docs/examples` jsou v gitu, skutečné klíče a drafty ne.
- [x] Tři otázky s tučným výrazem v možnosti (březen A 2026, duben A 2026, duben B 2026) se vykreslují znovu z dat PDF a ověřují proti Poppleru.
- [x] Potvrzení obsahu (`content-confirmations.json`) pro květen 2026 A a květen 2025 A (66/66 `confirmed`) a `publish-content` pro oba. Ostatních 7 testů (leden 2025, duben A 2025, květen B 2025, březen A a B 2026, duben A a B 2026) byla potvrzena a publikována později (viz níže).
- [x] Zbylých 7 testů publikováno 25. 12. 2026 (obsah i klíč): 66 PASS, proti kontrolním ZIPům se změnilo jen 8 opravených otázek, klíč 69 z 69; limity 2100 a 3000 s a stejné bodování jako květnové testy.
- [x] Potvrzení klíče po skupinách (otázky 7–9) a převod draftu klíče ze SCIO analýzy.
- [x] Metadata květen 2026 A a květen 2025 A doložena z titulní strany PDF (OSP, varianta A, období, 66 úloh, verbální oddíl 1–33, analytický 34–66).
- [x] Časové limity doloženy (verbální 2100 s, analytický 3000 s; <https://www.scioexams.com/obecne-studijni-predpoklady>) a zapsány do `meta.json` všech 9 testů; most je zapisuje sám.
- [x] Bodování všech 9 testů zadal uživatel; pravidlo pro úlohy 7–9 je podle neoficiálního zdroje.
- [x] Duben 2026 A č. 57 a duben 2026 B č. 56 (nepublikováno): znak byl v jedné možnosti výrazně silnější. Ve zdroji tučný není; zesílil ho hinting kvůli o něco většímu písmu. Všechny možnosti se teď kreslí znovu jednotným písmem a `scio:verify` má kontrolu `glyph-weight`.
- [x] Věta rozdělená do dvou odstavců (leden 2025 č. 44, duben 2025 A č. 44, březen 2026 B č. 42) a dvojitý spojovník na konci řádku (leden 2025 č. 22).
- [x] Obsah květnových testů po zvětšení výřezů potvrzen uživatelem 24. 12. 2026 (`kveten-2025-A-v2.zip`, `kveten-2026-A-v2.zip`, shoda SHA-256) a publikován znovu s limity 2100 a 3000 s (`publish-content --replace`).
- [x] Počet a označení možností analyzováno: A–D (63 otázek), A–D a E–H u úloh 7–9; A–E se nevyskytuje. Model 1–2 skupin je schválený a implementovaný (`docs/PDF_ANALYSIS.md`).
- [ ] Doplnit do kontrolní sestavy porovnání se zdrojovou stránkou PDF **bez prozrazení klíče** (původní stránka má správné možnosti tučně; navrženo maskování tučného písma nebo porovnání jen textu). Dnes sestava obsahu ukazuje čistý obraz vedle extrahovaného textu.
- [x] Falešně tučné písmo: nenalezeno v žádném z 9 PDF (kontrola render mode a fontů).
- [ ] Případná vysvětlení do `explanations.json`.

### Akceptační kritéria
- Skutečný test se zobrazí v katalogu bez zásahu do aplikační logiky.
- Žádný obrázek ani veřejný soubor neprozrazuje tučné označení správné možnosti.
- Klíč je `verified` jen po ručním potvrzení; jinak zůstává neověřený a aplikace jej nepoužije.

## Fáze 3 — Testovací engine

### Úkoly
- [x] Interní vývojářský náhled neověřených testů (`metadata.verified: false`) musí být jasně odlišený od běžného testování; v běžném režimu se neověřený test nespustí.
- [x] Implementovat IndexedDB repository (`attempts`, `responses`, `settings`) s explicitními migracemi, validací při čtení a atomickými transakcemi (přesunuto z Fáze 5, schváleno 21. 12. 2026).
- [x] Implementovat ukládání pokusů, odpovědí a nastavení; přesunout volbu tématu z `localStorage` do `settings` (zrcadlo v `localStorage` pro inline skript v `index.html`).
- [x] Implementovat vytvoření pokusu pro celý test a vybraný oddíl. Oddíly celého testu mají vlastní termíny a druhý se spouští ručně.
- [x] Implementovat zobrazení screenshotu otázky a výběr podle skupin možností (A–D, u otázek 7–9 A–D a E–H).
- [x] Implementovat navigaci vpřed/vzad a přímý výběr otázky.
- [x] Implementovat navigační arch a vizuální stavy otázky.
- [x] Implementovat označení otázky k návratu.
- [x] Implementovat časovač s absolutním `deadlineAt`.
- [x] Implementovat automatické odevzdání po vypršení času.
- [x] Implementovat potvrzení ručního odevzdání.
- [x] Implementovat obnovení rozpracovaného pokusu.
- [x] Ošetřit selhání ukládání a souběžné otevření více tabů.
- [x] Implementovat režim bez limitu (procvičování jednoho oddílu).

### Akceptační kritéria
- Odpovědi se neztratí při přechodu mezi otázkami ani po obnovení stránky ani po restartu prohlížeče.
- Selhání zápisu do IndexedDB je viditelné a nikdy se nehlásí jako úspěšné uložení.
- Časovač po obnovení odpovídá skutečnému času do termínu.
- Po vypršení času dojde k jedinému automatickému odevzdání.
- Uživatel před ručním odevzdáním vidí potvrzení a souhrn nezodpovězených otázek.
- Testovací obrazovka je použitelná na mobilu i desktopu.

## Fáze 4 — Vyhodnocování a rozbor

### Úkoly
- [x] Klíč po skupinách možností: draft, potvrzení, kontrolní sestava a publikace; příkazy `key-draft`, `key-check`, `key-confirm`.
- [x] Schéma bodování v celých třetinách a příkaz `publish-scoring`; nastavené u obou květnových testů A, `contentVersion` beze změny.
- [x] Čistá funkce vyhodnocení, načtení klíče až po odevzdání celého pokusu, dodatečné vyhodnocení a uložení výsledku s verzí klíče a bodování.
- [x] Výsledek: správné, špatné, nezodpovězené, neúplné, podíl správných a hrubé skóre, celkem i po oddílech.
- [x] Rozbor úloh s mojí a správnou odpovědí po skupinách, filtry a opakování testu nebo oddílu jako nový pokus.
- [x] Stav bez klíče, bez bodování a při jiné verzi obsahu: důvod místo výsledku.

### Akceptační kritéria
- Chybějící/nevalidní/neověřený klíč nikdy nevede k odhadnutému výsledku.
- Žádný obrázek otázky ani obrazovka během testu neprozrazuje tučné zvýraznění správné možnosti ze zdrojového PDF.
- Výsledek je reprodukovatelný a krytý unit testy.
- UI rozlišuje počet správných odpovědí, procenta a případné bodové skóre.
- Odevzdaný pokus nelze omylem změnit.

## Fáze 5 — Statistiky, historie a zálohy

### Úkoly
- [x] Migrace databáze na verzi 3 (jen přidává store `timings`), ověřená na datech z Fáze 4.
- [x] Export a import verzované zálohy: ověření celého souboru, souhrn, sloučení nebo nahrazení, atomický zápis, připomenutí po 5 dokončených pokusech.
- [x] Historie pokusů s filtry, rozborem, smazáním pokusu a celé historie; úplný reset v Nastavení.
- [x] Typy úloh z instrukcí skupin (`publish-types`), `contentVersion` beze změny. Úlohy 34–39 mají typ „grafy a tabulky“, který určil uživatel (v PDF je nad nimi jen pokyn oddílu).
- [x] Dashboard a grafy (Recharts), oddíly, typy úloh, nejslabší typy, „jen první pokusy“.
- [x] Měření času na otázku; starší pokusy jsou „neměřeno“.
- [x] Procvičování chybných otázek a náhodný výběr z více testů.
- [x] Oprava zdroje: leden 2025 č. 39 dostal společný text s tabulkou (nová `contentVersion`), starší pokusy zůstávají v historii.
- [x] `scio:verify` hlásí REVIEW u úloh 24–39 a 60–66 bez společného textu.

### Akceptační kritéria

Ověřeno unit, integračními a E2E testy (Edge, Firefox) nad syntetickými daty.

- Historie pokusů a statistiky se po reloadu a restartu prohlížeče zobrazí ze stejných dat (repository je z Fáze 3).
- Import/export zachová data a odmítne nekompatibilní či poškozené soubory.
- Statistiky nezobrazují chybějící data jako nulu.
- Opakování chybných otázek používá pouze otázky s ověřeným vyhodnocením.

## Fáze 6 — Testování, optimalizace a dokončení

### Úkoly
- [x] Doplnit unit testy doménových pravidel (hodiny, statický server).
- [x] Integrační testy IndexedDB a import/exportu.
- [x] E2E testy hlavních scénářů v Edge a Firefoxu (`e2e/`).
- [ ] Časovač po reloadu, uspání a změně systémového času: reload a posun hodin ověřené E2E; **skutečné uspání počítače vyzkoušené není**.
- [x] Nasazení do kořenové cesty i podadresáře.
- [x] Načítání obrázků: další se načítá předem, grafy až na Dashboardu. Formát obrázků se rozhodnutím uživatele nemění.
- [ ] Přístupnost: axe v obou režimech, kontrast a klávesnice ověřené; **čtečka obrazovky vyzkoušená není**.
- [x] Produkční build neobsahuje syntetické záznamy (`verify:dist`).
- [x] README a postup přidávání testů.
- [x] `npm start` na pevné adrese `http://localhost:5173`.

### Akceptační kritéria
- [x] Automatizované testy a produkční build procházejí.
- [x] Aplikace funguje bez backendu a bez síťových API.
- [x] Neexistují známé cesty, které by zobrazily neověřené odpovědi jako správné.
- [x] Nový test se přidá jen statickými soubory a katalogovým záznamem.

## Otevřené technické úkoly (neblokující)

### Zbylé z Fáze 1

- [x] **Fáze 3:** přesunout volbu tématu z `localStorage` do IndexedDB store `settings`. IndexedDB je asynchronní, takže inline skript v `index.html` ji před vykreslením nepřečte. Zachovat zrcadlo hodnoty v `localStorage` pro tento skript a udržovat obě místa synchronní.
- [ ] Rozdělit `tsconfig` na část pro aplikaci (bez typů `node` a `vitest/globals`) a část pro konfigurační soubory a testy. Dnes projdou typy `node` i v prohlížečovém kódu.
- [ ] Po podpoře v pluginech přejít na ESLint 10 (`eslint-plugin-jsx-a11y`) a TypeScript 7 (`typescript-eslint`). Dnes: ESLint 9.39 (vydání již neudržované) a TypeScript 6.0.
- [x] **Fáze 6:** převést ruční ověřování v prohlížeči na Playwright E2E v repozitáři: přepínání tématu a režim „Systém“, nasazení do podadresáře, klávesnice, focus trap dialogu, absence externích požadavků. Dosud běželo jen z jednorázového skriptu mimo projekt.
- [ ] **Fáze 6:** ruční kontrola se čtečkou obrazovky (dosud ověřeno jen automaticky a klávesnicí).
- [ ] Volitelné: vlastní (self-hosted) písmo blíže referenčnímu návrhu; dnes systémový font stack.
- [ ] Volitelné: zlepšit vzhled neaktivních tlačítek na zeleném pásu (`opacity: 0.5` snižuje kontrast; neaktivní prvky jsou podle WCAG vyjmuty, ale čitelnost je horší).

### Zbylé z Fáze 2a

- [ ] Volitelné: zmenšit hlavní balík (~539 kB, ~163 kB gzip; Recharts je zvlášť ~412 kB); zvážit modulární import nebo `zod/mini`.
- [x] Obrázky otázek zůstávají PNG (rozhodnutí uživatele ve Fázi 6).
- [ ] Rekonstruktor `reconstructSimple` rozumí jen syntetickému rozvržení; skutečný rekonstruktor patří do Fáze 2b (rozhraní `Reconstructor` je připravené).
- [ ] Importní nástroj zatím nemá rozhraní pro zadávání potvrzení: potvrzení se vyplňují ručně v JSON souborech (šablony mají nevalidní hodnotu `TODO`, aby šlo nevyplněné potvrzení poznat). Případné interaktivní rozhraní zvážit ve Fázi 2b.
- [ ] Obrázek otázky nyní obsahuje zadání i znění možností (viz otevřená otázka níže); tlačítka možností ve Fázi 3 jsou jen ovládací prvky.
- [ ] Vysvětlení (`explanations.json`) mají schéma a validaci, ale žádný nástroj je zatím nevytváří (Fáze 2b, jen pokud jsou ve zdroji).

### Změny plánu schválené 21. 12. 2026 (provedeno v tomto dokumentu)

- [x] IndexedDB repository (`attempts`, `responses`, `settings`, migrace) přesunuto z Fáze 5 do Fáze 3.
- [x] Schéma `answer-key.json` se definuje už ve Fázi 2a; Fáze 4 řeší vyhodnocení.
- [x] Fáze 2 rozdělena na 2a (katalog, datový model, importní infrastruktura, validace) a 2b (skutečná SCIO PDF).

### Dosud nerozhodnuto (otevřené otázky)
- [x] Test s `metadata.verified: false` je „Připravuje se“ a nespustí se v běžném režimu (rozhodnuto uživatelem, implementováno). Interní náhled je úkol Fáze 3.
- [ ] Kontrola obsahu proti zdrojovému PDF prozrazuje klíč (odpovědi jsou tučně). Bez maskování ve Fázi 2b ověřuje jen shodu obrazu s IR textem.
- [x] Rozhodnuto (každý oddíl má vlastní termín). Původní otázka: model časových limitů po oddílech (dnes jeden `deadlineAt` na pokus) a pravidla přechodu mezi oddíly. Nutné doložit z podkladů.
- [x] Pokus odevzdaný bez klíče se vyhodnotí dodatečně při dalším otevření; odpovědi se nemění.
- [x] Počet možností (schváleno a implementováno): analýza skutečných PDF ukázala A–D a u úloh 7–9 dvě skupiny A–D/E–H (ne A–E). Čeká na schválení návrhu modelu a případné změny schématu klíče (odpověď na skupinu). Do rozhodnutí `test.json` uvádí možnosti explicitně u každé otázky.
- [ ] Rozhodnout postup, když uživatel klíč kontroluje i test absolvuje: kontrola klíče prozrazuje odpovědi. Kontrola obsahu a kontrola klíče jsou proto oddělené kroky a klíč lze ověřit až po pokusu (viz Fáze 2a).
- [x] Rozhodnuto ve Fázi 6: popis s číslem úlohy a testem. Původní otázka: textovou alternativu k obrázkům otázek (přístupnost). Čistá reprezentace obsahuje text zadání i možností, takže by šlo použít jako `alt` (do veřejného `test.json` zatím nepatří).
- [x] Souběh více tabů je vyřešený ( Web Locks a kontrola stavu v transakci).
- [x] Opraveno číslování v dokumentech (`ARCHITECTURE.md` sekce 6 a 7 a dál, `PROJECT_CONTEXT.md` sekce 8).
- [ ] Doplnit chybějící úkoly pro režimy `random_practice` a `untimed_practice` a číselník témat (`topicId`).

## Průřezové požadavky pro všechny fáze

- [ ] Zachovat TypeScript strict mode a typovou bezpečnost.
- [ ] Neprovádět nevyžádané refaktory mimo rozsah fáze.
- [ ] Každou doménovou změnu pokrýt testy.
- [ ] Udržovat dokumentaci synchronizovanou s implementací.
- [ ] Nepřidávat backend, login, cloud ani telemetrii.
- [ ] Nezavádět neověřená SCIO pravidla nebo obsah.
- [ ] Na konci fáze uvést změněné soubory, provedené testy, výsledek a otevřené otázky.

## Rozhodnutí, která vyžadují podklady

- Přesné časové limity a pravidla přechodu mezi oddíly.
- Přesné počty otázek a struktura konkrétní varianty.
- Bodování, penalizace, případné váhy a způsob výpočtu výsledku.
- Existence a důvěryhodnost klíče odpovědí.
- Případná tématická kategorizace otázek.

Tyto hodnoty se nesmějí domýšlet. Musí být doloženy pro každý konkrétní test.
