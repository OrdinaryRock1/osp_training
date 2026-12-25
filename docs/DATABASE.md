# Datový model a IndexedDB

## 1. Rozdělení dat

### Statická data (součást aplikace)

- Katalog testů a JSON definice jednotlivých testů.
- Čisté obrázky otázek PNG/WebP, vytvořené z rekonstruovaného obsahu bez vyznačení správných odpovědí.
- Samostatný `answer-key.json` pro kandidátní/ověřený klíč; nikdy neukládat klíč do obrázků ani do veřejného textu otázky.
- Volitelný `explanations.json` pro vysvětlení řešení.
- Pravidla bodování pouze jako ověřená metadata konkrétního testu.

Statická data jsou verzována společně se zdrojovým kódem a uživatel je nemění přes UI.

### Uživatelská data (IndexedDB)

- Rozpracované a dokončené pokusy.
- Odpovědi a označení otázek.
- Uživatelská nastavení.
- Metadata importů/exportů, pokud jsou potřeba.

Žádná uživatelská data se neposílají mimo prohlížeč.

## 2. Databáze

Název databáze: `scio-osp-practice`.

Implementace: `src/data/db/database.ts` (otevření, migrace, transakce) a `src/data/db/repository.ts`. Migrace jsou seznam `MIGRATIONS`; verze databáze je jeho délka. Hotová migrace se nemění, jen se přidávají další. Novější databáze, zablokovaná aktualizace a nedostupné úložiště mají vlastní hlášení.

Verzování schématu IndexedDB musí být explicitní. Každá změna struktury vyžaduje migrační funkci `oldVersion -> newVersion`. Migrace musí zachovat existující pokusy a být bezpečně opakovatelná v mezích IndexedDB upgrade transakcí. Při chybě migrace zobrazit uživateli srozumitelnou zprávu a neprovádět destruktivní reset.

Doporučené object stores:

| Store | Primární klíč | Účel | Indexy |
|---|---|---|---|
| `attempts` | `id` | Pokusy a jejich stav včetně oddílů | `testId`, `status` |
| `responses` | složený klíč `[attemptId, questionId]` | Odpovědi po skupinách a příznak k návratu | `attemptId` |
| `results` | `attemptId` | Souhrn vyhodnocení s verzí klíče a bodování | `testId` |
| `timings` | složený klíč `[attemptId, questionId]` | Naměřený čas na otázku v ms | `attemptId` |
| `settings` | `key` | Nastavení (`app`) a záznam o poslední záloze (`backup`) | žádné |

Verze 3 (Fáze 5) jen přidala store `timings`; existující záznamy se nepřepisují. Pokusy z dřívějších verzí nemají `measured: true` a čas se u nich neměří ani nedopočítává.

Odpovědi mají samostatný store, takže autosave jedné odpovědi nezapisuje celý pokus. Zápis se hlásí jako uložený až po dokončení transakce (`complete`). Všechny změny stavu pokusu a jeho odpovědí, které musí být atomické, provádět v jedné transakci.

## 3. Typy záznamů

Schémata (Zod) a čisté přechody jsou v `src/domain/attempt.ts`; každý záznam se jimi validuje při čtení i zápisu.

### Attempt

```ts
type AttemptMode =
  'full_test' | 'section' | 'untimed_practice' | 'random_practice' | 'wrong_answers';

interface Attempt {
  /** 2 od Fáze 5; záznamy verze 1 se čtou beze změny. */
  schemaVersion: 1 | 2;
  measured?: true;
  id: string;
  /** U výběru otázek `procvicovani`; zdroj každé otázky je v `source`. */
  testId: string;
  /** `contentVersion` testu při zahájení. */
  testContentVersion: string;
  testTitle: string;
  mode: AttemptMode;
  status: 'in_progress' | 'submitted' | 'auto_submitted' | 'abandoned';
  startedAt: number;
  finishedAt: number | null;
  /** Neměnný snímek oddílů a otázek v pevném pořadí. */
  sections: AttemptSection[];
}

interface AttemptSection {
  sectionId: string;
  title: string;
  /** null jen u procvičování bez limitu. */
  timeLimitSeconds: number | null;
  status: 'pending' | 'active' | 'closed';
  startedAt: number | null;
  /** Absolutní termín = startedAt + limit; vznikne až při spuštění oddílu. */
  deadlineAt: number | null;
  closedAt: number | null;
  closedBy: 'user' | 'timeout' | null;
  questions: Array<{
    questionId: string;
    /** Číslo úlohy v testu (1–33, 34–66). */
    number: number;
    /** Samostatně vybírané skupiny; běžná otázka má jednu (`g1`). */
    groups: Array<{ id: string; options: OptionLabel[] }>;
  }>;
}
```

Termín má každý oddíl zvlášť, pokus jako celek žádný nemá. Aktivní je nejvýš jeden oddíl a pořadí je pevné. Pokus bez aktivního oddílu, ve kterém ještě některý čeká, je v pauze: tento stav je uložený, takže přežije restart. Schéma odmítne termín, který neodpovídá začátku a limitu, i odevzdaný pokus s neukončeným oddílem.

`sections[].questions` je snímek. Změna katalogu po zahájení pokusu nezmění jeho obsah. Má-li test mezitím jinou `contentVersion`, UI zobrazí chybu a odpovědi zachová.

Režimy náhodného výběru a opakování chyb se přidají novou verzí schématu, až budou potřeba (Fáze 5). Výsledek vyhodnocení má vlastní store `results`.

### Response

```ts
type OptionLabel = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';

interface QuestionResponse {
  attemptId: string;
  questionId: string;
  sectionId: string;
  /** Odpověď za každou skupinu možností; chybějící klíč = skupina bez odpovědi. */
  answers: Record<GroupId, OptionLabel>;
  markedForReview: boolean;
  /** Čas kliknutí; rozhoduje, zda odpověď stihla termín. */
  updatedAt: number;
}
```

Odpověď se ukládá po skupinách možností: úlohy 7–9 mají skupiny `g1` (A–D) a `g2` (E–H). Písmeno musí patřit do své skupiny. Stav otázky se neukládá, odvozuje se: `empty` (žádná skupina), `partial` (jen některé skupiny), `answered` (všechny). Neúplná odpověď má v přehledu i v souhrnu vlastní stav a nepočítá se jako zodpovězená.

### AttemptResult

Store `results` (migrace 2). Pokusy ani odpovědi se kvůli výsledku nemění, takže starší pokusy fungují dál.

```ts
interface Tally {
  total: number; // = correct + wrong + unanswered + incomplete
  correct: number;
  wrong: number;
  unanswered: number;
  incomplete: number; // vyplněná jen část výběrů
  thirds: number; // hrubé skóre v celých třetinách bodu
}
interface AttemptResult {
  schemaVersion: 1;
  attemptId: string;
  testId: string;
  testContentVersion: string;
  keyVersion: string; // z `answer-key.json`
  scoringVersion: string; // `scoring.version` z `test.json`
  evaluatedAt: number;
  total: Tally;
  sections: Array<{ sectionId: string; tally: Tally }>;
  /** Od Fáze 5: stav po otázkách, bez písmen odpovědí. */
  outcomes?: Array<{
    questionId: string;
    outcome: 'correct' | 'wrong' | 'unanswered' | 'incomplete';
  }>;
}
```

Výsledek vznikne při otevření odevzdaného pokusu, i dodatečně, když klíč nebo bodování přibyly později. Zápis v jedné transakci ověří, že je pokus odevzdaný a verze obsahu sedí. Výsledek se stejnou verzí klíče i bodování zůstane původní (dvojí odevzdání, dvě záložky); po změně verze se přepočítá. Výsledek s méně stavy po otázkách úplnější nikdy nepřepíše. Správné odpovědi se do databáze neukládají, rozbor je bere z klíče při každém otevření. Procento se neukládá, dopočítává se.

### Settings

```ts
interface AppSettings {
  key: 'app';
  schemaVersion: number;
  theme: 'light' | 'dark' | 'system';
  updatedAt: number;
}
```

Zdrojem pravdy o tématu je `settings`. `localStorage` (`scio-osp-practice:theme`) je zrcadlo pro inline skript v `index.html`, který ho potřebuje před vykreslením. Dřívější volba uložená jen v `localStorage` se při prvním spuštění přesune.

Výchozí hodnoty mají být definované v aplikaci, ne zapisované do databáze dříve, než uživatel nastavení změní.

## 4. Identifikátory

- ID testu, oddílu a otázky musí být stabilní, unikátní a nezávislé na zobrazovaném názvu.
- Doporučený formát je malými písmeny, ASCII, oddělený pomlčkami; datum/varianta lze zahrnout, pokud je ověřená.
- ID otázky musí být unikátní alespoň v rámci testu. V IndexedDB se proto odpověď identifikuje kombinací `attemptId + questionId`; pokud je potřeba globální unikátnost, použít složené `testId/sectionId/questionId`.
- ID pokusu generovat lokálně pomocí `crypto.randomUUID()` s bezpečným fallbackem pouze pokud bude nutný pro podporované prohlížeče.

## 5. Životní cyklus pokusu

1. Vytvořit `Attempt` se snímkem oddílů; první oddíl je `active` s termínem. Běží-li už stejný pokus (test, verze, režim, oddíly), vrátí se ten.
2. Při změně odpovědi nebo označení upsertovat `QuestionResponse`. Táž transakce ověří, že oddíl běží a kliknutí přišlo před termínem.
3. Při ukončení oddílu v jedné transakci uložit dosud nezapsané odpovědi a oddíl uzavřít. Po termínu je `closedBy: 'timeout'` a `closedAt = deadlineAt`, i když se na to přijde později.
4. Další oddíl spustí až uživatel; tehdy vznikne jeho termín. Nevyužitý čas se nepřevádí a do ukončeného oddílu se nelze vrátit.
5. Uzavření posledního oddílu pokus odevzdá (`submitted`, po termínu `auto_submitted`).
6. Rozpracovaný pokus lze zahodit (`abandoned`); záznamy zůstanou.
7. Po odevzdání jsou odpovědi neměnné.

Automatické odevzdání musí být idempotentní: opakované spuštění při více otevřených tabech nebo po obnovení stránky nesmí vytvořit dvojí výsledek ani přepsat již odevzdaný pokus.

### Výběr otázek

Náhodný výběr a chybné otázky jsou pokus s jedním oddílem `vyber` bez limitu. Otázky mají id `p-1`, `p-2`… (id se mezi testy opakují) a `source` s testem, jeho `contentVersion`, oddílem, původním id a číslem.

## 6. Mazání

- **Jeden pokus** (Výsledky): pokus, odpovědi, časy a výsledek v jedné transakci.
- **Celá historie** (Výsledky): všechny dokončené a zahozené pokusy včetně vypršelých, které nikdo neotevřel. Rozpracované a nastavení zůstanou; poškozené záznamy se nemažou.
- **Úplný reset** (Nastavení): všechna uživatelská data včetně nastavení.

Každá akce se potvrzuje a neprovede se, když je dotčený pokus otevřený v jiné záložce.

## 7. Formát zálohy

```json
{
  "backupSchemaVersion": 2,
  "exportedAt": "<ISO-8601>",
  "app": "scio-osp-practice",
  "settings": null,
  "attempts": [],
  "responses": [],
  "timings": [],
  "results": []
}
```

Od verze 2 obsahuje `results`: uložené součty celých testů a oddílů **bez stavů po otázkách** (`outcomes` se neexportují a soubor s nimi se odmítne). U pokusu ze starší verze obsahu je nejde spočítat znovu. Součty výběrů otázek se neexportují, dopočítají se. Import nikdy nepřepíše uložený výsledek. Soubor verze 1 (bez `results`) se importuje dál. Záloha neobsahuje správné odpovědi ani obsah testů. Import soubor nejdřív celý ověří (nejvýš 20 MB, novější verzi odmítne), ukáže souhrn a nabídne sloučení bez duplicit nebo nahrazení. Před nahrazením se stáhne záloha současných dat. Zápis je jedna transakce.

## 8. Validace a ochrana dat

- Validovat všechna data při čtení z IndexedDB i při importu.
- Odmítnout neznámou major verzi schématu, odpovědi mimo možnosti své skupiny, záporné časy a nekonzistentní stavy.
- Poškozený záznam se nemaže ani nepřepisuje: v seznamu se oznámí počet, při otevření se zobrazí chyba.
- Omezit velikost importního souboru a počet záznamů rozumným limitem implementace; limit zdokumentovat.
- Importovat atomicky, aby chyba nezanechala částečně přepsanou databázi.
- Nikdy nevkládat obsah JSON do HTML jako důvěryhodný markup.
- Chyby IndexedDB logovat pro diagnostiku bez citlivého obsahu odpovědí.

## 9. Statistiky — odvozování

Počítají se při zobrazení (`src/services/history.ts`, `src/domain/statistics.ts`) z dokončených pokusů. Klíč testu se nenačte, dokud běží jakýkoli pokus s otázkou z něj; platí pak dřív uložené stavy po otázkách v `results`. Částečný výsledek nikdy nepřepíše úplnější.

- Hlavní trend: jen `full_test`. „Opakovaný“ = o stejný test už byl dřívější pokus (celý test nebo oddíl, i zahozený).
- Oddíly a typy: všechny dokončené pokusy kromě `wrong_answers`. „Jen první pokusy“ = první setkání s každou otázkou.
- Typ s méně než 10 odpověďmi má „málo dat“ a nepatří mezi nejslabší. Chybějící hodnota je „–“ nebo „neměřeno“, nikdy nula.
- Pokus ze starší verze obsahu zůstává v historii s uloženým součtem a v rozboru je označený. Změněné otázky se z něj nepočítají do chybných otázek, oddílů ani typů; nezměněné ano. Co se mezi verzemi změnilo, říká `src/domain/contentRevisions.ts`; bez záznamu se z takového pokusu nepočítá nic a klíč se kvůli němu nenačítá. Uložený výsledek se nikdy nepřepisuje.
- Chybné otázky: poslední známý výsledek (správně/špatně) je špatně. Volitelně i nikdy nezodpovězené.
