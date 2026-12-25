# Analýza skutečných SCIO PDF (Fáze 2b)

Stav: **návrh k ověření uživatelem**. Dokument neobsahuje žádná písmena správných odpovědí, jen počty a postup.

## Zdroj

V `docs/` je **9 PDF** (ne jedno): leden 2025, duben 2025 A, květen 2025 A/B, březen 2026 A/B, duben 2026 A/B, květen 2026 A. Všechna mají 20 stran A4, jsou textová (ne sken) a mají 66 úloh. Titulní strana každého souboru odpovídá názvu (měsíc, rok, varianta). Titulní strana obsahuje statistiky (počet účastníků, úspěšnost, „Max. možné skóre 66,0 / Min. možné skóre −22,0“). To je jen evidence z titulky, **ne doložené pravidlo bodování ani limit**. Květen 2026 A je znovu zpracované PDF (jiné fonty), parser ho zvládá. Leden 2025 má na s. 19 infografiku místo testu.

## Formát možností (rozhodnutí 2)

- 63 otázek v každém testu má jednu skupinu **A–D**.
- Otázky 7–9 mají **dvě skupiny: A–D a E–H** s nadpisy skupin (synonymum / antonymum) a v každé skupině se vybírá zvlášť. Totéž ve všech 9 PDF.
- Formát A–E se nevyskytuje. Návrh modelu: otázka má 1–2 skupiny možností, klíč má jednu odpověď na skupinu. Schválená schémata 2a (`src/domain`) jsem neměnil; změna schématu čeká na schválení.
- Sdílené bloky (instrukce, „TEXT K ÚLOHÁM n AŽ m“, grafy, tabulky) jsou samostatné kontextové bloky s rozsahem otázek.

## Označení správné odpovědi

- Tučné písmo u textu možnosti (font `…-BoldMT`; návěští „(A)“ je tučné vždy, nepočítá se).
- U matematických a grafických možností **rámeček** kolem možnosti (2–4 na test). Možnost o víc řádcích může mít rámeček na každém řádku; navazující rámečky různé šířky se spojí do jednoho označení (`frameMarks` ve `structure.ts`). Návěští smí ležet vně rámečku. Rámeček jen kolem části možnosti nebo přes víc možností nechá odpověď nejistou. Zlomkové čáry, tabulky v zadání a pruhy s čísly otázek označení nejsou.
- Tučné slovo a podtržení v zadání jsou **význam**, ne značka, a v čistém obsahu zůstávají.
- Žádné falešně tučné písmo ani barevný text nenalezeny. Žádná skupina nemá více než jednu značku.

## Postup

`npm run scio -- docs` → `tools/work/scio/<id>/` (gitignored): `clean.json` (čistá část, přísné schéma bez signálů), `answer-key.draft.json` (**spoiler**, oddělený), `analysis.json`, `review/content-review.html` (bez kandidátů), `review/key-review.html` (prozrazuje), šablony potvrzení (vše `TODO`), `questions/q-NN.png`. Nic se nekopíruje do `public/`. Stránky PDF se nikdy nevkládají do UI.

Otázka je `reconstructed` jen bez blokujícího důvodu, jinak `manual` s `content: null` (nic se nerekonstruuje napůl). Důvody: obrázek, graf, tabulka, matematika (symbol, kurzíva, posun základní linky), odsazení, sdílený graf/tabulka, kontrola úplnosti a pořadí textu, grafika či text mimo rozpoznané oblasti.

## Výsledky (po obecných opravách parseru)

| PDF | Stran (s otázkami) | Otázek | Rekonstruováno | Ruční kontrola | Draft: kandidáti/skupiny | Nejisté |
|---|---|---|---|---|---|---|
| 2025-01 leden | 20 (16) | 66 | 44 | 22 | 69/69 | 0 |
| 2025-04 duben A | 20 (17) | 66 | 42 | 24 | 69/69 | 0 |
| 2025-05 květen A | 20 (17) | 66 | 44 | 22 | 69/69 | 0 |
| 2025-05 květen B | 20 (17) | 66 | 44 | 22 | 69/69 | 0 |
| 2026-03 březen A | 20 (16) | 66 | 42 | 24 | 68/69 | 1 |
| 2026-03 březen B | 20 (16) | 66 | 43 | 23 | 69/69 | 0 |
| 2026-04 duben A | 20 (17) | 66 | 43 | 23 | 69/69 | 0 |
| 2026-04 duben B | 20 (17) | 66 | 44 | 22 | 69/69 | 0 |
| 2026-05 květen A | 20 (17) | 66 | 46 | 20 | 68/69 | 1 |
| **Celkem** | 180 | 594 | 392 | 202 | 619/621 | 2 |

Kandidát není ověřená odpověď. Nic není označeno za ověřené. Každé PDF má právě 69 skupin možností: 63 otázek A–D a otázky 7–9 dvě skupiny (A–D a E–H). Dřívější počty nad 69 způsobovala velká mezera u pokračovacích řádků vzorců (zlomky), která se brala za nadpis skupiny; mezititulek skupiny se nyní uznává jen na úrovni návěští možností.

## Obecná pravidla parseru

Platí pro všech 9 PDF, žádná výjimka není vázána na id testu ani číslo otázky (regresní testy v `tools/importer/scio/scio.test.ts`).

1. **Rozsah instrukcí.** Instrukce s nadpisem „INSTRUKCE PRO … ODDÍL“ platí od výskytu do konce oddílu (je v každé otázce oddílu jako první). Instrukce skupiny platí do další instrukce skupiny, „TEXT K ÚLOHÁM n AŽ m“ přesně pro n–m. Pořadí v obrázku: oddíl, skupina, společný text, otázka. Instrukce analytického oddílu bez nadpisu (leden 2025, strana 12): rozhodnutí uživatele – shodný text na začátku analytického oddílu je instrukce oddílu i bez nadpisu. Znění je v `instructionText.ts` (`ANALYTIC_INSTRUCTION_BODY`, shodné s instrukcemi pod nadpisem v ostatních osmi PDF; hlídá to regresní test) a porovnává se bez mezer. Nadpis se nedoplňuje. Instrukce platí pro otázky 34–66 a důvod `instruction-scope-uncertain` u ní nevzniká (zůstává pro jinou instrukci bez nadpisu a bez shodného znění).
2. **Podtržení** se určuje podle polohy čáry a jednotlivých znaků (šířky písma Times, přebytek zarovnání do mezer, `charSpans.ts`); tečka za podtrženým slovem podtržená není.
3. **Kurzíva** a významové tučné písmo se v zadání, instrukcích a společných textech zachovávají. V možnostech se tučné písmo a rámeček odstraňují (jsou to označení odpovědi); kurzíva v textové možnosti (název, proměnná) se zachová jako kurzíva (serifová, jako ve zdroji). Možnost se vzorcem se nepřepisuje, ale vyřízne (viz „Výřezy“).
4. **Nadpisy „vlevo“ a „vpravo“** u porovnávacích úloh jsou kontext s rolí `column-headings` a zobrazují se u každé úlohy sloupce.
5. **Matematika, grafy, tabulky a obrázky se nepřepisují ručně**, ale převádějí se automatickými výřezy ze zdrojového PDF (viz „Výřezy“). Ruční přepis (`manual.json`, `make-manual.mjs`) byl odstraněn; změněné rozhodnutí je zapsáno v `docs/TASKS.md`.

## Výřezy (matematika, graf, tabulka, obrázek)

Pravidla jsou obecná (`tools/importer/scio/crops.ts`, `inkgrid.ts`), nezávisejí na čísle otázky ani na souřadnicích pro konkrétní test; vše se odvozuje z textových běhů, čar a vykreslených pixelů stránky.

- Běžný text zůstává textem. Do výřezu jde jen odstavec se vzorcem, tabulka, graf nebo obrázek. Nejde-li zadání spolehlivě rozdělit (vzorec uprostřed věty), vyřízne se celé zadání bez čísla otázky a bez možností.
- Možnosti se vzorcem: každá možnost se vyřízne zvlášť, jen samotný výraz, bez návěští (A)–(D) a bez rámečku odpovědi. Hranice se určují z pixelů znaků a zlomkových čar; všechny možnosti otázky mají stejné měřítko, stejný okraj a společný levý okraj (`finalizeCrops`, `common: true`).
- Rámeček odpovědi je uzavřený obdélník z čar v oblasti možností (může být přes celý sloupec, těsně kolem výrazu i rozdělený na víc částí). Jeho hrany se ve výřezu zabílí (masky); zlomkové čáry a ohraničení tabulky v zadání se nemaskují.
- Obsah, který se dotýká hranice oblasti výřezu, je útržek: výřez se nepoužije a otázka zůstane REVIEW (`missing`). Totéž platí pro zbytek rámečku.
- **Svislá čára u výrazu** se v **možnosti** povolí jen tehdy, je-li v PDF znakem (např. „|x|“, znak `|` v textovém běhu), nebo patří ke grafu či obrázku; nakreslená svislá čára, která není součástí tabulky ani grafu, je REVIEW a výřez se nepoužije (stejně jedna čára i dvojice čar po stranách, tedy zbytek rámečku). V **zadání a kontextovém výřezu** je navíc povolená *dvojice nakreslených svislých čar* (absolutní hodnota), pokud mají stejnou výšku, polohu (shodný svislý rozsah) i tloušťku, uzavírají mezi sebou souvislý textový běh (matematický výraz) a nespojuje je vodorovná čára. Znak `|` omlouvá jen sám sebe: nakreslená čára vedle něj je pořád REVIEW. Další výjimky: svislé hrany tabulky (čára se dotýká vodorovné čáry), čára sousedící (do 3 b) s obrázkem, křivkou či šikmou čárou, svislá dělicí čára sloupců a okraj šedého podkladu instrukce. Žádné z devíti PDF absolutní hodnotu jako znak neobsahuje; **květen A i B 2025 č. 44** („x + |y| = 10“, „x − y ≥ 5“) mají čáry nakreslené, a proto jsou převedené výřezem a projdou kontrolou `figure-line`.
- **Kontrola nakreslených čar (`figure-line`)**: pdftotext nakreslené čáry nevidí, proto `scio:verify` čte rastr Poppleru a každou rovnou čáru zdroje (vodorovnou i svislou, min. délka ≈ 5,5 b, tloušťka ≤ 5 px), která je součástí výrazu (absolutní hodnota, zlomek, odmocnina, pruh nad výrazem), vyžaduje i ve výsledném obrázku (inkoust podél ≥ 85 % délky v pásu ±2 px). Chybějící čára je FAIL; test `verify.test.ts` jednu čáru absolutní hodnoty z obrázku odstraní a očekává FAIL.
- **Tučný výraz u některé možnosti** (označení odpovědi): výřez se nepoužije a výrazy **všech** možností otázky se vykreslí znovu z dat PDF (`redraw.ts`): stejné netučné patkové písmo, bez rámečku, se zachovanými znaky, kurzívou, indexy, exponenty, zlomky (čáry stejné tloušťky) a polohou. Každý běh textu se roztáhne na šířku z PDF, takže poloha znaků odpovídá zdroji; všechny možnosti mají společný počátek, stejný okraj a měřítko. Nejde-li to (graf v možnosti, nezobrazitelný znak, čára, která není zlomkovou čárou), zůstane REVIEW. Soupis znaků a čar je v manifestu (`redraw`).
- Společný graf nebo tabulka skupiny otázek je jeden kontextový výřez (`mergedInto`); tabulka rozdělená mezi sloupce nebo řádky se spojí na základě souvislého inkoustu (`InkGrid.linked`). Je-li stimul (nadpis, odstavec, tabulka) nedělitelný, je zálohou výřez celého kontextu; to je povolená, ale hrubší varianta.
- Proměnné, které zůstanou v textu, se vykreslují patkovou kurzívou.

## Velikost výřezů a vycentrované věty

- Výřezy v zadání a možnostech se zobrazují tak, aby jejich písmo odpovídalo okolnímu textu (`cropSize.ts`): 18 px × 1,08 (poměr verzálek Arial/Times) / převažující velikost písma v oblasti otázky. Všechny možnosti jedné otázky mají jedno měřítko; kdyby se nejširší výřez nevešel, zmenší se celá sada a most to vypíše (v 9 PDF se to nestalo). Kontextové výřezy (instrukce, společné tabulky) se nezvětšují. `scio:verify` hlásí `crop-size`, je-li poměr mimo 1,75–2,2 px/b.
- Vycentrovaná věta zalomená na dva řádky se nedělí jen kvůli mezeře (`isCenteredContinuation` v `crops.ts`): horní řádek bez koncové interpunkce a dolní začíná slovem z malých písmen, za nímž je další slovo. Číslicí nebo závorkou smí pokračování začínat jen tehdy, když horní řádek končí slovem a dolní obsahuje aspoň dvě slova (podmínky „x > 0“ zůstávají zvlášť).
- Složené slovo rozdělené ve spojovníku („kulturně-“ / „-sociálním“) má ve větě jeden spojovník. Totéž dělá kontrola s textem z Poppleru.
- Síla tahů: `glyphWeight.ts` měří inkoust stejných znaků (číslice, znaménka, samostatná písmena) v hotových výřezech možností a porovnává nejsilnější výskyt v každé možnosti; poměr nad 1,3 je v `scio:verify` FAIL (`glyph-weight`). Most v takovém případě vykreslí všechny možnosti znovu jednotným netučným písmem. Duben 2026 A č. 57 a B č. 56 měly poměr 1,86 a 1,87, ostatní otázky všech testů nejvýš 1,20. Znak v PDF tučný nebyl: měl o něco větší písmo a hinting mu zaokrouhlil čáry na 2 px místo 1 px. Rozdíl znamének uvnitř výrazu, který mají všechny možnosti (květen 2026 A č. 57), nález nevyvolá.
- Každá otázka se vykresluje v nové stránce prohlížeče; bez toho se zmenšené výřezy lišily o 1 úroveň šedi podle toho, co se vykreslilo před nimi.

## Časové limity

Verbální oddíl 35 minut (2100 s), analytický 50 minut (3000 s). Zdroj: <https://www.scioexams.com/obecne-studijni-predpoklady> (staženo 24. 12. 2026). Bodování (správně +1, špatně −1/3, nezodpovězeno 0) zadal uživatel a odpovídá rozsahu −22 až 66; nastavené je u všech 9 testů. Pravidlo pro úlohy 7–9 je podle neoficiálního zdroje.

## Kontrola proti zdrojovému PDF (`npm run scio:verify`)

`npm run scio:verify -- docs/<soubor>.pdf` (nebo `-- docs`) po `scio:bridge` porovná to, co je skutečně v obrázcích, se zdrojem a zapíše `tools/work/<id>/review/verify-report.json` (hash PDF, soupisu, ir.json, HTML a PNG všech otázek) a `verify-report.html` (jen u FAIL/REVIEW; vlevo výřez zdroje **bez možností**, vpravo náš obrázek). Stav otázky: PASS jen když prošly všechny relevantní kontroly; nejistá nebo neprovedená kontrola je REVIEW s důvodem; jakýkoli rozdíl je FAIL.

Co se kontroluje: čísla 1–N bez mezer a duplicit; text zadání, možností, nadpisů skupin a návěští znak po znaku (normalizují se jen mezery, zalomení a kódování symbolového písma); text kontextů; přiřazení instrukcí a společných textů podle pořadí v textu zdroje; kurzíva, významové tučné písmo a podtržení po znacích; PNG musí být shodné s novým vykreslením uloženého HTML a každý vložený výřez shodný s novým výřezem téže oblasti; výřezy (uříznutý text či grafika, text sousední otázky, návěští možností); únik klíče (možnosti se nesmí lišit tučností, rámečkem, barvou ani velikostí; v možnostech nesmí zůstat značka tučného/rámečku); přetečení, překryv a nenačtené výřezy; počet vynechaných míst (řady podtržítek); chybějící glyfy (znak, který se v obrázku zobrazí jako čtvereček; sonda běží v prohlížeči se stejným písmem); shoda kontextů v obrázku se soupisem. Text otázek se porovnává přísně; jakýkoli rozdíl ve znacích nebo jejich pořadí je FAIL.

Nezávislost zdroje a její meze (poctivě):
- Kontrola používá **výhradně Poppler** (nikdy pdf.js ani `cropFigures`): `pdftotext -bbox-layout` (text a pozice slov), `pdftohtml -xml` (fonty, tučné písmo, kurzíva) a `pdftoppm` (vykreslení stránek, 216 dpi). Nástroje se hledají v `POPPLER_BIN`, v instalaci přes winget a v PATH; binárka, jejíž `-v` neobsahuje „Poppler“ (Xpdf), se odmítne, a nenajde-li se Poppler, kontrola se zastaví (`ZASTAVENO`, kód 2). Ve zprávě je jen verze nástroje (zde 26.09.0). Podtržení se ověřuje z vykreslené stránky (Poppler čáry nevypisuje).
- Vzorce: `pdftotext` čte čitatele, jmenovatele a indexy v jiném pořadí, než jsou napsané. Text ve výřezu se proto nesrovnává se zdrojem po znacích: každý znak zadání a možností musí být právě jednou v textu, nebo ve výřezu (počítá se podle pozic slov z `-bbox-layout`) a obsah výřezu se porovnává po pixelech s vykreslením z `pdftoppm`. Struktura zlomků a exponentů se jinak než touto shodou pixelů neověřuje.
- Obsah se neověřuje OCR. Výřezy se porovnávají s vykreslením stránky z Poppleru po pixelech (shoda obsahu, útržky, měřítko, okraje, tloušťka tahů), ne „významově“.
- Ochrana proti zbytku rámečku (`InkGrid.edgeLines` a svislé čáry z vektorů stránky) hledá souvislou přímku podél kraje obsahu výřezu možnosti; svislá čára projde jen jako součást tabulky či grafu (dotýká se vodorovné čáry, nebo sousedí s obrázkem, křivkou či šikmou čárou). Znak `|` v textu je text, ne čára: nakreslenou čáru vedle něj neomlouvá, takže i s ním zůstává nakreslená svislá čára důvodem k REVIEW. Nadtržítko přes celý výraz se hlásí jako zbytek rámečku (REVIEW, ne tichá chyba).
- Přeslikované výrazy se ověřují proti Poppleru: obrázek proti novému vykreslení soupisu (pixel po pixelu), znaky, jejich pořadí a rozložení proti slovům z `-bbox-layout` (střed každého znaku leží ve slově a slovo má shodné znaky), kurzíva proti `pdftohtml -xml`, zlomkové a cizí čáry proti `pdftoppm`. Rozdíl je FAIL. Věrnost tvarů písma (Times New Roman v prohlížeči proti písmu v PDF) a mezer uvnitř jednoho běhu se neověřuje.
- Poppler dává slova, ne jednotlivé znaky: poloha znaků vychází z šířek písma; tolerance porovnání je ~2 px; podtržení jednoho písmene se nemusí rozpoznat; měření tloušťky tahů je heuristika; masky rámečku se ověřují nepřímo (žádné zbytky rámečku ve výřezu).

Brána: `publish-content` odmítne test (s `render/manifest.json`) s FAIL, s nevyřešeným REVIEW nebo se zastaralou zprávou (jiný hash PDF, soupisu, ir.json, HTML či PNG). REVIEW smí uzavřít jen uživatel samostatným souborem `review/verify-resolutions.json` (šablona `verify-resolutions.template.json` má vše ve stavu `TODO`; nástroje ji nikdy nepřepisují na `accepted`), vázaným na hash zprávy.

Zdrojový výřez v `verify-report.html` je vykreslení stránky z `pdftoppm` od horní hrany oblasti otázky po poslední řádek zadání, bez možností; zasahuje-li do něj cokoli z možností (běh nebo rámeček), nezobrazí se. Dřívější věta „u zadání s tabulkou může být výřez useknutý“ se týkala jen tohoto zobrazení a **kontextových výřezů** společné tabulky (např. leden 37–38, duben 2025 A 37–39, březen A/B 34–39), které se tvořily po částech. Nově je společná tabulka jeden výřez a kontrola jakékoli useknutí hlásí jako FAIL.

Sonda glyfů našla skutečnou chybu: odrážka ze symbolového písma (U+F0B7) v úlohách 60–66 všech osmi PDF by se v obrázku zobrazila jako čtvereček; `layout.ts` nyní znaky symbolového písma převádí na Unicode.

Kontrola výřezů (`verify/cropCheck.ts`): shoda obsahu s vykreslením stránky, žádný znak, čára ani bod grafu se nedotýká okraje a není useknutý (FAIL), každý znak zadání a možností je právě jednou v textu nebo ve výřezu, výřez neobsahuje číslo otázky, návěští (A)–(D) ani označení odpovědi, možnosti se neliší tučností, rámečkem, měřítkem ani okraji.

Skupinová instrukce nikdy nepřechází přes hranici oddílu (`structure.ts` ji na začátku nového oddílu ruší) a `scio:verify` očekává u otázky jen skupinovou instrukci téhož oddílu. Dřívější verze nechala instrukci slovních úloh („Přečtěte si oba texty …“) viset v obrázcích otázek 34–39 u šesti PDF (leden 2025, duben A 2025, květen A/B 2025, březen A/B 2026) a kontrola i první prohlídka to přehlédly; opraveno a pokryto testem (instrukce z jiného oddílu u otázky 34 je FAIL).

Stav kontroly (poslední běh na všech 9 PDF): PASS 594, FAIL 0, REVIEW 0 z 594 otázek (všech devět PDF je 66/0/0). Testy `tools/importer/scio/verify/verify.test.ts` ověřují, že kontrola najde záměrné chyby: změněné písmeno, chybějící slovo, prohozené možnosti, změněné znaménko, chybějící kurzíva, podtržená tečka, chybějící instrukce (u otázek 34–66 i `section-instruction`), tučná možnost a rámeček v možnosti, přeslikovaný výraz s jinou kurzívou/čárou/polohou/znakem (`redraw-*`), nakreslená svislá čára u výrazu (v možnosti i v zadání), chybějící čára absolutní hodnoty v obrázku (`figure-line`), slité odstavce (`paragraph-start`) a u výřezů useknutý zlomek, zbytek rámečku, výřez s písmenem možnosti, jiné měřítko jedné možnosti, chybějící exponent, chybějící řádek tabulky a výřez z jiné otázky.

## Omezení a otevřené body

- Porovnání se zdrojovým PDF by prozradilo klíč; `scio:verify` proto porovnává text automaticky a zdroj v sestavě zobrazuje bez možností.
- Matematika, grafy, tabulky a obrázky jsou automatické výřezy ze zdrojové stránky bez rámečku odpovědi. Nelze-li výřez nebo přeslikování spolehlivě vytvořit, otázka zůstane REVIEW bez obrázku a nepřepisuje se ručně; po poslední změně žádná otázka bez obrázku nezůstává. Důvody blokace a nálezy o stylu a výřezech nikdy nejmenují písmeno možnosti (prozradilo by označení).
- Rekonstruované otázky jsou přísně omezené: kontroly pořadí textu, odsazení a grafiky mimo rozpoznané oblasti jsou záměrně konzervativní a ruční kontrola je levnější než tichá chyba. Kontext s nespolehlivou rekonstrukcí (stimul, instrukce) znemožní rekonstrukci i otázek, které se na něj vztahují (ověřeno: 0 výjimek). Zastaralé PNG se při každém běhu mažou.
- Heuristika `text-order` a `indentation` je konzervativní a může označit i otázky, které jsou v pořádku.
- Pravidla bodování, časové limity a počty podle oddílů nejsou v PDF doloženy (limity viz „Časové limity“).
- Interní náhled neověřených testů (Fáze 3) musí být jasně odlišen od běžného testování.


## Odstavce a stabilita snímku

- **Začátky odstavců z PDF.** Nový odstavec začíná (a) větší mezerou mezi řádky (mezera za odstavcem je v PDF o ≈2,5 b větší než řádkování: ≈14,5 b proti ≈12 b; práh je 1,17× typická mezera a aspoň o 1,5 b více), (b) odrážkou (`•`, `·`, `▪` …), „Tvrzení (n)“, „(n)“ nebo „n) “ na začátku řádku, (c) po zkrácené řádce, na kterou by se první slovo dalšího řádku vešlo (zbývá ≥ 4,5 velikosti písma a šířka slova + 0,25 velikosti + 1,5 b); vycentrované řádky se porovnávají s nejširším řádkem. Řádek se značkou odstavce (odrážka, „Tvrzení (n)“, „n)“) je vždy odsazená položka zarovnaná vlevo, nikdy se nevycentruje. Běžné zalomení řádku uvnitř odstavce (poslední řádek je zkrácený, ale poslední; slovo se nevešlo) nový odstavec netvoří. Nejistý případ se nedělí. Týká se např. ledna 2025 č. 49 a 60–66, března B 2026 č. 21, dubna A 2026 č. 42 a 48 a května A 2026 č. 49.
- **Kontrola `paragraph-start`** (`verify/paragraphCheck.ts`, `paragraphs.ts`): z Poppleru (slova s polohou) se pro oblast zadání a textové kontexty odvodí řádky, které mají v PDF začínat odstavec (stejná pravidla jako výše), a každý z nich musí být začátkem některého `<p>` ve vykreslené otázce. Jinak FAIL. Opačný směr (zbytečné rozdělení) se nekontroluje.
- **Čísla s mezerou mezi tisíci** („1 100“) se vykreslují s nezlomitelnou mezerou (`keepThousands`), text v `ir.json` se nemění. Kontrola `number-split` měří, zda číslo v obrázku neleží na dvou řádcích.
- **„synonymum“ a „antonymum“** na vlastním řádku PDF jsou vždy vlastní odstavec. U jednořádkové věty se to nedalo poznat z mezery, protože nebylo s čím ji porovnat. Kontrola `choice-label`.
- **Číslované tvrzení** („1. Text“ s předsazeným číslem) pokračuje odsazeným řádkem v témže odstavci. Kontrola `numbered-item`.
- **Rámeček odpovědi a částečně tučná možnost:** úplný rámeček kolem jediné možnosti rozhoduje, i když je táž možnost jen zčásti tučná (březen 2026 A č. 59). Tučné písmo u jiné možnosti nebo částečně tučná možnost bez rámečku zůstává nejistá.
- **Mezera uvnitř slova („Něk teré“).** pdf.js doplňuje do textu mezeru všude, kde je mezi dvěma úseky textu odstup, ačkoli v obsahu PDF žádný znak mezery není. V květnu 2026 A (strana 15, instrukce k č. 46–49) je „Některé“ složené z úseků „Něk“ a „teré“ s odstupem jen ≈0,14 velikosti písma (běžná mezera ≈0,25). `layout.ts` proto přiřadí znaky textu znak po znaku k operátorům vykreslení textu v obsahu PDF (`fakeSpaceItems`) a položku, která je jen mezerou doplněnou pdf.js, vynechá a zapíše do `LayoutPage.spaceBreaks` (jen pro kontrolu). Mezeru pak vloží až `needsSpace`, když je odstup zřetelně větší než sazební vyrovnání (> 0,18 velikosti písma); znak mezery z PDF se ponechává vždy. Nelze-li znaky stránky přiřadit (`spaceAlignment: 'failed'`), nic se neodebírá (test to hlídá, v 9 PDF jsou všechny stránky přiřazené). Slov rozdělených takto písmeno|písmeno s odstupem pod 0,18 je v 9 PDF **jedno** (Něk|teré); ostatní místa bez znaku mezery jsou vzorce, proměnné s velkým odstupem a návěští možností (např. „(B)“ + text). Mezery doplněné pdf.js *uvnitř* řetězce (např. „10 000“, „0, 25“, „( )“, „v s“; celkem 40 v 9 PDF; osm z nich je mezi dvěma jednotlivými písmeny vzorce, žádná není uvnitř slova) se ponechávají.
- **Kontrola `space-split`** (`verify/spaceCheck.ts`, `spaces.ts`): `pdftotext` čte „Něk“ a „teré“ jako dvě slova stejně jako obrázek, a porovnání textu bez mezer proto mezeru nepozná. Kontrola proto z Poppleru vezme sousední slova na řádku, mezi nimiž je odstup menší než 0,16 velikosti písma (písmeno|písmeno, aspoň jedno slovo delší než 1 znak; jednotlivá písmena ve vzorcích se nehlásí). Poppler znak mezery od odstupu nerozliší, proto práh leží pod nejmenší naměřenou mezerou: z ≈30 000 dvojic slov v 9 PDF má mezera stlačená zarovnáním do bloku nejméně ≈0,18, jediný menší odstup (≈0,14) je „Něk“ + „teré“. První verze s prahem 0,18 hlásila stlačené mezery (0,18–0,20) jako chybu, proto je práh 0,16, a v textu obrázku (zadání, kontexty i možnosti) nesmí mezi nimi být mezera. Jinak FAIL. Opačný směr (chybějící mezera) se nekontroluje.
- **Stabilní snímek.** Před snímkem se čeká na písma, načtení a dekódování všech obrázků a dva snímky okna; snímek se pořizuje opakovaně, dokud dva po sobě jdoucí nejsou shodné bajt po bajtu (nejvýš 6×, jinak chyba). Jednorázový FAIL u dubna A 2025 č. 21 byl rozdíl 13 pixelů o 1 úroveň šedi uvnitř zmenšeného výřezu. Nejpravděpodobnější příčina je nedeterministické přeškálování výřezu při rastrování (rastr běží přes GPU); **nereprodukováno** ani v ~1 100 opakováních, takže jde o domněnku, ne o prokázanou příčinu. Zmírnění: stabilní snímek (viz výše). Dvě po sobě jdoucí generace všech devíti testů dávají shodné hashe všech 594 obrázků.
