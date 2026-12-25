# Architektura aplikace

## 1. Architektonický přehled

Aplikace je klientská SPA postavená na Reactu, TypeScriptu a Vite. Veškerý obsah testů je součástí statických souborů aplikace. Uživatelský stav se ukládá do IndexedDB v prohlížeči.

```text
src/
  app/                 # bootstrap, router, globální providery
  components/          # sdílené UI komponenty
  features/
    dashboard/         # přehled a souhrnné statistiky
    catalog/           # katalog a detail testu
    exam/              # testovací engine, navigace, časovač
    review/            # vyhodnocení a rozbor
    practice/          # procvičovací režimy a výběr otázek
    history/           # výsledky a mazání
    backup/            # export a import zálohy
    settings/          # nastavení
  domain/              # doménové typy a čistá pravidla
  data/
    catalog/           # načtení a validace statických JSON definic
    db/                # IndexedDB: migrace a repository
  services/            # relace pokusu, vyhodnocení, historie, zálohy, zámky
  hooks/               # znovupoužitelné React hooks
  lib/                 # pomocné funkce bez doménové logiky
  styles/              # globální styly a design tokeny
public/
  tests/
    catalog.json
    <test-id>/
      test.json                 # veřejná metadata a čisté otázky
      questions/
        <question-id>.webp      # bez zvýraznění správných odpovědí
      answer-key.json           # oddělený klíč; nikdy se nevkládá do otázkových obrázků
      explanations.json         # volitelná vysvětlení, pokud jsou ve zdroji
tools/
  importer/                     # lokální importní nástroj (není součástí aplikace)
    scio/                       # layout, structure, crops (výřezy), redraw (přeslikování výrazů při tučné možnosti),
                                #   instructionText (instrukce oddílu bez nadpisu), bridge, verify/ (jen Poppler;
                                #   checky vč. section-instruction, redraw-*, figure-line, paragraph-start, choice-label, numbered-item, number-split a space-split)
  work/                         # pracovní data (PDF, drafty, sestavy); v .gitignore
dev-fixtures/                   # syntetická vývojová data; nikdy v produkčním buildu
docs/examples/                  # ukázkové strukturální JSON bez skutečného obsahu
```

Strukturu lze při implementaci mírně upravit, ale doménová logika, UI a persistenční vrstva musí zůstat oddělené.

## 2. Vrstvy a odpovědnosti

### UI vrstva

React stránky a komponenty zobrazují data a předávají uživatelské akce do aplikačních služeb/hooks. Komponenty nesmí samy počítat bodování, měnit IndexedDB ani odvozovat správné odpovědi.

### Aplikační vrstva

Koordinuje případy použití:
- načtení katalogu a detailu testu;
- vytvoření pokusu pro celý test, oddíl nebo procvičování;
- uložení odpovědi a označení otázky;
- obnovení rozpracovaného pokusu;
- ruční/automatické odevzdání;
- vyhodnocení při splnění podmínek;
- načtení historie a agregaci statistik;
- export a import zálohy.

### Doménová vrstva

Čisté TypeScript funkce bez závislosti na Reactu nebo IndexedDB:
- validace definice testu;
- sestavení seznamu otázek pro režim;
- výpočet zbývajícího času;
- pravidla přechodu pokusu mezi stavy;
- vyhodnocení odpovědí podle ověřeného klíče a pravidel bodování;
- výpočet agregovaných statistik.

Doménové funkce musí být deterministické a jednotkově testovatelné.

### Datová vrstva

- Statické JSON definice a obrázky jsou pouze pro čtení.
- IndexedDB obsahuje uživatelská data: pokusy, odpovědi, nastavení a metadata záloh/verzí.
- UI přistupuje k IndexedDB výhradně přes repository rozhraní.
- Import/export používá stejná doménová schémata a validátory jako běžné ukládání.

## 3. Načítání katalogu a testů

Katalog musí být rozšiřitelný bez zásahu do logiky. Kontrakt:

- `public/tests/catalog.json` obsahuje seznam definic testů. Generuje se z adresářů `public/tests/*/test.json` (`npm run catalog`, automaticky před dev, test a build) a není v gitu. Seznam může být prázdný (čistý klon); aplikace pak zobrazí prázdný stav.
- Veškerý obsah se načítá za běhu přes `fetch` relativně k `BASE_URL`; nic z `public/` se nikdy neimportuje do bundlu.
- **Kořen obsahu (content root)** je nadřazený adresář adresáře s `catalog.json`. V produkci je to kořen aplikace. Cesta `definition` v katalogu se resolvuje vůči kořeni obsahu, nikoli vůči `catalog.json`, a musí mít tvar `./tests/<id>/test.json`, kde `<id>` je `id` záznamu.
- Obrázky a ostatní soubory testu se resolvují vůči URL jeho `test.json` a musí zůstat uvnitř adresáře testu. Cesta se kontroluje dvakrát: textově (bez `..`, absolutních cest, schémat, zpětných lomítek a procent) a po resolvování přes `new URL()` (výsledek musí začínat URL adresáře testu).
- Definice se načítají izolovaně (`Promise.allSettled`). Chybná definice (nedostupný soubor, neplatný JSON, neznámá verze schématu, nesoulad `id`, porušení schématu) nesmí shodit katalog; test je označen jako nedostupný a zobrazí se diagnostika.
- Katalog a detail testu **nikdy nenačítají** `answer-key.json` ani `explanations.json`. Stav klíče se zobrazuje podle záznamu `answerKey` v `test.json`.
- Existence obrázků se kontroluje při validaci obsahu (`npm run validate:content`) a v detailu testu na vyžádání, nikoli při každém načtení katalogu.
- Odvozený stav testu: `ready` (validní a obsahuje alespoň jednu otázku), `upcoming` (validní, ale bez otázek; není spustitelný) a `invalid`.

Příklad katalogu:

```json
{
  "schemaVersion": 1,
  "tests": [
    {
      "id": "<unikatni-test-id>",
      "definition": "./tests/<unikatni-test-id>/test.json"
    }
  ]
}
```

Jde o strukturální příklad, nikoli o skutečný test nebo oficiální metadata. Další příklady jsou v `docs/examples/`.

## 4. Datový kontrakt definice testu

Všechna schémata jsou ve vrstvě `src/domain` (Zod) a používají je aplikace, validátor obsahu i importní nástroj. Jsou **přísná**: neznámé klíče se odmítají (takže se do `test.json` nemůže dostat např. pole se správnou odpovědí) a neznámá `schemaVersion` se nikdy nezpracuje tiše.

### `test.json`

Definice testu obsahuje:
- `schemaVersion` a stabilní `id`;
- `contentVersion`: hash obsahu testu (16 hex znaků). Počítá ho jedna sdílená funkce `computeContentVersion` (`tools/content/contentVersion.ts`) z kanonického popisu oddílů a otázek (id, `order`, obrázek, možnosti; řazeno podle `order`, nezávisle na pořadí klíčů v JSON) a z bajtů obrázků. **Nezahrnuje** název, metadata, časové limity, témata, `answerKey` ani `explanations`, takže jejich pozdější doplnění nebo ověření neznehodnotí ověřený klíč. Publikace verzi zapisuje a `validate:content` ji **vynucuje**: ručně upravený `test.json` (přeházené otázky, jiné možnosti, jiný obrázek) s původní verzí je chyba, takže nemůže zdědit platný klíč. Klíč se k verzi váže polem `testContentVersion`;
- `title` a `metadata`: `source` (identifikace zdroje), `verified` (boolean) a volitelné `date` (ISO `YYYY-MM` nebo `YYYY-MM-DD`, jen pro řazení), `dateLabel` a `variant`. Datum, označení a varianta jsou volitelné; chybějící hodnoty se zobrazují jako „Neuvedeno“, nikdy se nedomýšlejí;
- pole `sections` v pořadí; oddíl má stabilní `id`, `title`, `order`, `timeLimitSeconds` a `questions`. **`timeLimitSeconds: null` znamená „limit není ověřen“**, nikoli „bez limitu“ ani 0. Režim bez limitu je uživatelská volba procvičování;
- otázka má stabilní `id`, `order`, `image` (cesta `questions/<soubor>.png|webp` uvnitř adresáře testu), `options` (neprázdný seznam unikátních označení možností; `A`–`H`; u SCIO testů `A`–`D` a u úloh 7–9 dvě skupiny `optionGroups` `A`–`D` a `E`–`H`; počet je parametr testu, ne konstanta aplikace) a `topicId` (`null`, pokud není ověřen);
- volitelné `answerKey`: `{ "file": "answer-key.json", "status": "unverified" | "verified" }`; pokud klíč neexistuje, pole se vynechá nebo je `null`;
- volitelné `explanations`: `{ "file": "explanations.json" }`;
- `scoring`: `null`/vynecháno = bodování není doložené a výsledek se nepočítá. Jinak `{ version, unit: "third", correct, wrong, unanswered, source, multiGroup }`; body jsou celé třetiny (3 = 1 bod). `multiGroup` (`rule: "all-or-wrong"`, `incomplete`, `note`) je povinné, když má test otázky se skupinami možností; `note` říká, odkud pravidlo je, a ukazuje se v aplikaci. `scoring` není součástí `contentVersion`. Při změně bodů se musí změnit `version`.

Kontrolovaná omezení: `id` ve tvaru malých ASCII písmen, číslic a pomlček; unikátní `id` a `order` oddílů; unikátní `id` otázek v celém testu; kladná celá čísla pro `order` a `timeLimitSeconds`.

```json
{
  "schemaVersion": 1,
  "id": "<test-id>",
  "contentVersion": "<hash-nebo-verze-obsahu>",
  "title": "<ověřený název>",
  "metadata": {
    "source": "<identifikace zdroje>",
    "verified": false
  },
  "sections": [
    {
      "id": "<section-id>",
      "title": "<název oddílu>",
      "order": 1,
      "timeLimitSeconds": null,
      "questions": [
        {
          "id": "<question-id>",
          "order": 1,
          "image": "questions/<question-id>.webp",
          "options": ["A", "B", "C", "D"],
          "topicId": null
        }
      ]
    }
  ],
  "answerKey": { "file": "answer-key.json", "status": "unverified" }
}
```

Hodnoty v ostrých závorkách jsou zástupné; příklad není skutečný test.

### `answer-key.json`

```json
{
  "schemaVersion": 1,
  "testId": "<test-id>",
  "testContentVersion": "<contentVersion testu, vůči kterému byl klíč ověřen>",
  "keyVersion": "<verze klíče>",
  "status": "unverified",
  "verifiedAt": null,
  "answers": { "<question-id>": "A" }
}
```

- `status` je `unverified` nebo `verified`. `verified` vyžaduje `verifiedAt` (ISO čas); `unverified` ho mít nesmí.
- Klíč se nikdy nevkládá do `test.json` ani do obrázků.
- **Pravidlo použitelnosti klíče pro vyhodnocení** (`checkAnswerKey`): klíč je použitelný, pouze když (1) `test.json` i klíč mají stav `verified`, (2) `testId` a `testContentVersion` klíče odpovídají testu, (3) každá odpověď patří k existující otázce a je jednou z jejích `options` a (4) klíč pokrývá všechny otázky testu. Nesoulad stavů, verzí nebo pokrytí je diagnostika s důvodem a klíč se nepoužije. Platí konzervativní varianta: částečný klíč nikdy nevede k výsledku.

### `answer-key.draft.json` a potvrzení

Draft vzniká pouze v importním nástroji a **nikdy se nepublikuje**. Obsahuje u každé otázky kandidáta (`candidate`), stav `candidate` (právě jedna tučná možnost) nebo `uncertain` (žádná nebo více), rozpoznané tučné možnosti a signály, které detekci vyvolaly. Kandidát je pouze návrh.

Kontrola je rozdělena na dva nezávislé kroky:
- **Kontrola obsahu** (`content-confirmations.json`): čistý obraz otázky vedle extrahovaného textu, bez jakékoli informace o klíči. Publikace obsahu vyžaduje potvrzení všech otázek.
- **Kontrola klíče** (`key-confirmations.json`): u každé otázky `confirmed` (odpověď se shoduje s kandidátem) nebo `corrected` (uživatel zadává správnou odpověď). Bez potvrzení **všech** otázek se `verified` klíč nevytvoří. Důvod rozdělení: kontrola klíče prozrazuje odpovědi, takže ji lze provést až po absolvování testu. U otázky se skupinami možností se potvrzuje každá skupina zvlášť (`groupId`). Chybové hlášky nikdy neobsahují písmeno odpovědi.

### `explanations.json`

```json
{
  "schemaVersion": 1,
  "testId": "<test-id>",
  "testContentVersion": "<contentVersion>",
  "items": { "<question-id>": { "text": "<vysvětlení ze zdroje>" } }
}
```

Texty se zobrazují výhradně jako prostý text (nikdy jako HTML).

## 5. Lokální importní pipeline PDF

Vstupem je jediné oficiální PDF, ve kterém jsou správné odpovědi označeny tučným písmem přímo v zadání. Importní nástroj (`tools/`, TypeScript spouštěný přes `tsx`) se spouští lokálně při přípravě obsahu; není součástí runtime statického webu a nevyžaduje backend ani cloud.

### Pracovní adresář

Veškerá pracovní data jsou v `tools/work/<test-id>/` (v `.gitignore`, nikdy v `public/`): zdrojové PDF, extrakce, čistá reprezentace, `answer-key.draft.json`, kontrolní sestavy a potvrzení. Publikace do `public/tests/<test-id>/` je jediný krok, který zapisuje do servírovaných souborů.

### Fáze

1. **Extrakce** PDF do mezivýstupu: text s pozicí, fontem a signály tučného písma. Pokud textová extrakce nestačí, použije se OCR a vizuální kontrola (Fáze 2b).
2. **Rekonstrukce** do čisté reprezentace otázek (zadání, možnosti) **bez jakéhokoli zvýraznění** a draftu klíče. Tučné písmo je pouze kandidátní indikace. Právě jedna tučná možnost → kandidát, žádná nebo více → `uncertain`; automaticky se nerozhoduje. Nástroj nikdy tiše nedoplňuje chybějící text ani odpovědi a hlásí nejistoty.
3. **Vykreslení** čistých PNG/WebP z čisté reprezentace **jednotným stylem** (všechny možnosti stejné písmo, váha a barva). Celé stránky ani celé otázky se z originálu nikdy nevkládají; z originálu se vyřezávají jen vzorce, grafy, tabulky a obrázky (obecná pravidla, bez rámečku odpovědi a bez návěští možností, viz `docs/PDF_ANALYSIS.md`), ostatní je text. Názvy souborů nenesou žádnou informaci o odpovědi.
4. **Kontrolní sestavy**: sestava obsahu (bez klíče) a samostatná sestava klíče (kandidáti a nejistoty).
5. **Publikace obsahu**: po potvrzení všech otázek v kontrole obsahu vytvoří `test.json` (včetně `contentVersion`), zkopíruje obrázky a přidá záznam do katalogu. Klíč zůstane neověřený a v `test.json` se neuvede.
6. **Publikace klíče**: po potvrzení všech otázek v kontrole klíče vytvoří `answer-key.json` (`verified`, vázaný na `contentVersion`) a nastaví `answerKey` v `test.json`. Je to samostatný příkaz, takže ho lze spustit i později.

Publikace povoluje pouze seznam souborů (`test.json`, `questions/*`, `answer-key.json`, `explanations.json`) a výstup validuje stejnými schématy jako aplikace. Bez potvrzení zůstává klíč neověřený a aplikace jej nesmí použít k hodnocení.

### Opravy chyb zdroje

`tools/importer/scio/sourceCorrections.ts` obsahuje výjimky pro chyby v samotných PDF: test, SHA-256 souboru, otázka, otázka se stejným společným textem a důvod. Obecné pravidlo rozsahů se nemění a do obrázků se nic nepřepisuje.

- **Leden 2025, č. 39:** nadpis uvádí „TEXT K ÚLOHÁM 37 AŽ 38“, ale č. 39 se ptá na stejné lodě a bez tabulky ji nelze vyřešit. Obrázek č. 39 má text i tabulku, nadpis zůstal beze změny.

`scio:verify` dává REVIEW (`shared-text`) každé úloze 24–39 a 60–66, která v obrázku nemá žádný společný text.

### Validátor obsahu

`npm run validate:content` (součást `npm run build`) ověří `public/tests` stejnými schématy: platnost katalogu a definic, existenci a bezpečnost cest, konzistenci klíče a definice, přítomnost obrázků a **absenci zakázaných souborů** (PDF, `*.draft.json`, kontrolní sestavy, potvrzení, cokoli mimo seznam). Selhání zastaví build.

### Rozdělení Fáze 2a / 2b

Fáze 2a staví a testuje mechaniku pipeline na syntetickém PDF vytvořeném lokálně z jasně smyšleného obsahu. Ladění na skutečném SCIO PDF (layout, tabulky, matematika, falešně tučné písmo, OCR) je Fáze 2b.

**Důležitá hranice statické aplikace:** oddělený soubor není bezpečnostní ochrana. Pokud `answer-key.json` je součástí statického webu, technicky jej lze stáhnout nebo prohlédnout. Proto se `dist/` nesmí nahrát na web. Oddělení zajišťuje, že klíč není viditelný v testovacím UI ani v otázkových obrázcích, nikoli že jej lze utajit před technicky zdatným uživatelem. Skutečné utajení klíče by vyžadovalo serverové vyhodnocování, které je mimo rozsah projektu.

## 6. Testovací engine

### Stavy pokusu

- `in_progress` — pokus probíhá (běží oddíl, nebo je pauza mezi oddíly);
- `submitted` — uživatel jej odevzdal ukončením posledního oddílu;
- `auto_submitted` — poslednímu oddílu vypršel limit;
- `abandoned` — uživatel jej zahodil.

Dokončený pokus se nesmí znovu otevřít pro úpravy. Pro opakování se vytvoří nový pokus. Prohlížení po odevzdání je read-only.

### Časovač

Každý oddíl má vlastní `startedAt` a absolutní `deadlineAt` (epoch ms), které vzniknou při jeho spuštění. Zbývající čas je vždy `max(0, deadlineAt - now)`; interval v UI jen překresluje displej. Termín se kontroluje v intervalu a při návratu na záložku, probuzení a načtení stránky.

Pravidla oddílů (rozhodnutí uživatele, 24. 12. 2026):
- oddíly mají pevné pořadí a každý vlastní limit;
- další oddíl se spustí až po potvrzení uživatele, pauza není omezená a přežije restart;
- oddíl lze ukončit dřív, čas se nepřevádí a vrátit se nelze;
- po termínu se oddíl jednou automaticky uzavře k času termínu, i po obnovení stránky; další se sám nespustí.

Uložený konec oddílu (`deadlineAt`) se porovnává s časem aplikace (`src/lib/clock.ts`), jeden pro celou stránku, takže ho stejně vidí pokus i zámek klíče. Čas aplikace = větší z (minulá hodnota + uplynulý monotónní čas) a systémového času:

- posun hodin zpět během otevřené stránky nepřidá žádný čas;
- uspání se započítá, i když monotónní hodiny během spánku stojí;
- **vědomé omezení:** posun hodin dopředu se počítá jako uplynulý čas a může oddíl ukončit. Odlišit ho od uspání by šlo jen tam, kde monotónní hodiny během spánku běží. MDN to pro prohlížeče na Windows uvádí jen opatrně („it appears“, o Edge nic) a na skutečném uspání to vyzkoušené není, proto aplikace na monotónní hodiny samotné nespoléhá;
- rozdíl nad 30 s ukáže u pokusu upozornění;
- po obnovení stránky monotónní kotva chybí (nic se navíc neukládá): posun zpět provedený mezitím čas vrátí, ohlásí se jen, když jsou hodiny před začátkem oddílu.

### Relace pokusu

`ExamSession` (`src/services/examSession.ts`) je třída bez Reactu: jedna fronta zápisů (ukončení oddílu nepředběhne odpověď), stav ukládání, opakování po chybě a kontrola termínu. Hodiny, databáze a zámky dostává zvenku (`ServicesContext`). Pokus drží zámek Web Locks; druhá záložka čeká a po uvolnění ho sama převezme. Bez Web Locks (stránka mimo HTTPS a localhost) se pokus neotevře.

### Odpovědi a navigace

Odpověď se ukládá po skupinách možností (`answers[groupId]`, viz `docs/DATABASE.md`). Výběr se ukáže hned, stav „uloženo“ až po dokončení transakce. Když zápis selže, odpověď zůstane na obrazovce jako neuložená a zápis se opakuje.

Označení k návratu je samostatný boolean. Stav otázky v navigačním archu se odvozuje z odpovědi a příznaku označení; nemá se ukládat jako redundantní textový status.

### Obrazovky

- `/katalog/:testId` spouští pokusy, `/pokus/:attemptId` je řešení, pauza i závěr, `/test` ukazuje rozpracované a `/vysledky` dokončené pokusy. Závěr ukazuje výsledek a rozbor, pokud je ověřený klíč; kdy se `answer-key.json` načte, popisuje sekce 7.
- `QuestionView` (úloha, odpovědi, přehled) nezná čas ani úložiště. Používá ho pokus i vývojový náhled `/dev/nahled/:testId`, který nic neukládá; `verify:dist` hlídá, že náhled není v produkčním buildu.
- Seznamy ukazují prošlý pokus jako uzavřený, ale nezapisují. Uzavření zapíše až otevření pokusu pod zámkem, vždy k času termínu.
- Když se `contentVersion` testu od zahájení změní, pokus nejde řešit; odpovědi zůstanou uložené a pokus jde zahodit.

### Režimy

- `full_test`: všechny oddíly v definovaném pořadí, každý se svým limitem;
- `section`: jeden vybraný oddíl s limitem;
- `untimed_practice`: jeden vybraný oddíl bez limitu;
- `random_practice` a `wrong_answers`: výběr otázek z jednoho i více testů bez limitu a bez bodů (stránka Procvičování, v nabídce „Procvičit“). Otázka se ukazuje celým obrázkem, takže má společný text i obě skupiny možností.

Časované režimy vyžadují ověřený limit (`timeLimitSeconds` není `null`). Test s `metadata.verified: false` nelze spustit v žádném režimu.

U náhodného výběru uložit skutečně vybraný seznam ID otázek do pokusu, aby šlo pokus obnovit a auditovat. Počet náhodně vybraných otázek je uživatelská volba nebo konfigurovaná hodnota; nesmí být vydáván za oficiální parametr testu.

## 7. Vyhodnocení

`evaluateAttempt` (`src/domain/evaluation.ts`) je čistá funkce: dostane pokus, odpovědi, definici testu a klíč. Vrátí výsledek, nebo `not_available` a důvody; nikdy nulu ani odhad. Důvody: pokus není odevzdaný, test není dostupný, změnila se verze obsahu, klíč chybí, není ověřený nebo nesedí k testu, chybí bodování.

Stav úlohy je `correct`, `wrong`, `unanswered` nebo `incomplete`. Úloha s více skupinami možností je jedna úloha: všechny skupiny správně = správně, všechny vyplněné a aspoň jedna špatně = špatně, jen část vyplněná = neúplná. U květnových testů je pravidlo pro úlohy 7–9 **podle neoficiálního zdroje**. Skóre se sčítá v celých třetinách a zaokrouhluje se až při zobrazení.

**Kdy se klíč načte** (`src/services/evaluateFinished.ts`): jen u odevzdaného pokusu, po kontrole všeho, co jde zjistit bez klíče, a jen když neběží ani není v pauze jiný pokus s otázkou z téhož testu; stav se ověřuje těsně před každým načtením. Během testu, v pauze mezi oddíly ani v katalogu se klíč nestahuje. Dashboard, Výsledky a Procvičování (`src/services/history.ts`) načítají klíče jen pro dokončené pokusy a jen u testů, z nichž neběží ani není v pauze žádná otázka.

UI ukazuje správné, špatné, nezodpovězené a neúplné úlohy, podíl správných (ze všech úloh pokusu) a **hrubé skóre**, celkem i po oddílech. Hrubé skóre není oficiální výsledek; percentil ani šance na přijetí se nepočítají. Rozbor pokus jen čte; opakování testu nebo oddílu založí nový pokus.

## 8. Statistiky

Pravidla jsou v `docs/DATABASE.md`, oddíl 9. Typ úlohy (`topicId`) vzniká příkazem `npm run importer -- publish-types <test-id>` z instrukce skupiny v PDF (`tools/importer/scio/questionTypes.ts`), ne z obsahu úlohy, a nemění `contentVersion`.

**Výjimka:** typ „grafy a tabulky“ (`grafy-a-tabulky`) u úloh 34–39 **neurčuje instrukce v PDF, ale rozhodnutí uživatele** (25. 12. 2026). Nad těmito úlohami je jen pokyn oddílu. Pravidlo je v `USER_ASSIGNED_TYPES` a použije se jen tam, kde žádná skupinová instrukce typ neurčila.

Čas na otázku se přičítá jen, když je otázka zobrazená a dokument viditelný; mezera delší než 2 s (uspání) se nepočítá. Zapisuje se každých 5 s a při ukončení oddílu.

Grafy kreslí Recharts, načítaný až s grafem na Dashboardu; totéž ukazuje textový seznam pod nimi a samotné grafy jsou pro čtečky skryté. Percentil se nepočítá.

## 9. Import a export

Exportovat verzovaný JSON balíček obsahující:
- `backupSchemaVersion`;
- čas vytvoření;
- uživatelská nastavení;
- pokusy a odpovědi;
- případná uživatelská metadata.

Definice testů a obrázky nejsou součástí uživatelské zálohy, protože jsou statickými soubory aplikace. Při importu validovat strukturu, verzi, typy, limity velikosti a vazby na známá ID testů/otázek. Pokusy testů, které katalog nemá, se uloží, ale nepůjdou vyhodnotit; souhrn před importem na to upozorní.

Import nesmí bez potvrzení přepsat existující data. Nabídnout bezpečnou strategii: sloučit bez duplicit podle ID nebo nahradit všechna uživatelská data. Před nahrazením vytvořit export stávajících dat, pokud je to technicky možné.

## 10. Chybové a prázdné stavy

- Katalog nelze načíst: vysvětlit problém s datovým souborem.
- Definice testu neprojde validací: označit test jako nedostupný a uvést konkrétní diagnostiku.
- Obrázek otázky chybí: zobrazit identifikaci otázky, cestu a „Zkusit znovu“. Odevzdání to neblokuje.
- IndexedDB není dostupná nebo zápis selže: jasně varovat před rizikem ztráty dat; nehlásit úspěšné uložení.
- Klíč chybí: umožnit absolvování, ale deaktivovat hodnocení správnosti.
- Statistiky nemají dost dat: zobrazit prázdný stav.

## 11. Přístupnost a responzivita

- Všechny odpovědi a ovládací prvky musí být ovladatelné klávesnicí.
- Zřetelné focus stavy, sémantické popisky a dostatečný kontrast.
- Klávesové zkratky nesmí kolidovat s psaním do formulářů.
- Na mobilu zachovat snadno dosažitelnou navigaci a čitelnou velikost obrázku; umožnit jeho zvětšení bez ztráty vybrané odpovědi.
- Respektovat `prefers-reduced-motion` a nepoužívat animace, které nejsou funkčně potřebné.
- Když prvek s fokusem zmizí nebo se vypne, `useFocusRescue` přesune fokus na blízký ovládací prvek nebo na nadpis stránky.
- Obrázek otázky má popis s číslem úlohy a testem (ne s přepisem zadání).

## 12. Testování architektury

Unit testy: validace metadat, časovač, přechody stavů, výběr otázek, bodování, agregace statistik a import/export.

Integrační testy: repository nad IndexedDB (např. s testovacím shimem), obnovení pokusu, autosave, odevzdání a obnova zálohy.

E2E testy: katalog → spuštění → odpovědi → odevzdání → rozbor; obnovení rozpracovaného pokusu; vypršení času; chybějící klíč.
