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

Verzování schématu IndexedDB musí být explicitní. Každá změna struktury vyžaduje migrační funkci `oldVersion -> newVersion`. Migrace musí zachovat existující pokusy a být bezpečně opakovatelná v mezích IndexedDB upgrade transakcí. Při chybě migrace zobrazit uživateli srozumitelnou zprávu a neprovádět destruktivní reset.

Doporučené object stores:

| Store | Primární klíč | Účel | Indexy |
|---|---|---|---|
| `attempts` | `id` | Pokusy a jejich stav | `testId`, `status`, `startedAt`, `testId_status` |
| `responses` | složený klíč `[attemptId, questionId]` | Odpověď na otázku a příznak k návratu | `attemptId`, `questionId` |
| `settings` | `key` | Nastavení aplikace | žádné |

Při ukládání odpovědi lze použít samostatný store nebo mapu odpovědí uvnitř pokusu. Doporučen je samostatný `responses`, aby autosave jedné odpovědi nemusel zapisovat celý pokus. Všechny změny stavu pokusu a jeho odpovědí, které musí být atomické, provádět v jedné transakci.

## 3. Typy záznamů

Následující rozhraní jsou logický návrh. Implementace je může rozšířit, ale nesmí změnit význam polí.

### Attempt

```ts
 type AttemptStatus =
  | 'in_progress'
  | 'submitted'
  | 'auto_submitted'
  | 'abandoned';

type PracticeMode =
  | 'full_test'
  | 'section'
  | 'random_practice'
  | 'wrong_answers'
  | 'untimed_practice';

interface Attempt {
  id: string;
  schemaVersion: number;
  testId: string;
  mode: PracticeMode;
  sectionIds: string[];
  /** Neměnný seznam otázek zahrnutých do tohoto pokusu v pořadí. */
  questionRefs: Array<{
    sectionId: string;
    questionId: string;
  }>;
  status: AttemptStatus;
  startedAt: number;
  submittedAt: number | null;
  /** null znamená bez časového limitu. */
  deadlineAt: number | null;
  /** Snapshot verze definice testu pro audit kompatibility (= `contentVersion` z `test.json`). */
  testDefinitionVersion: string | null;
  /** Výsledek se uloží pouze pokud je možné korektní vyhodnocení. */
  evaluationStatus: 'available' | 'not_available' | 'not_evaluated';
  evaluationUnavailableReason: string | null;
  result: AttemptResult | null;
}
```

`questionRefs` je snapshot výběru otázek. Zajistí, že změna katalogu po zahájení pokusu nezmění jeho obsah. Při načtení starého pokusu, jehož obrázek nebo definice již nejsou dostupné, musí UI zobrazit chybu a zachovat odpovědi.

### Response

```ts
 type AnswerOption = 'A' | 'B' | 'C' | 'D' | 'E';

interface Response {
  attemptId: string;
  questionId: string;
  sectionId: string;
  selectedAnswer: AnswerOption | null;
  markedForReview: boolean;
  updatedAt: number;
  /** Volitelné měření; null, pokud nebylo spolehlivě zaznamenáno. */
  elapsedMs: number | null;
}
```

### AttemptResult

```ts
interface AttemptResult {
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  /** null, pokud bodování není definováno nebo dostupné. */
  score: number | null;
  /** null, pokud nelze korektně vypočítat. */
  accuracyPercent: number | null;
  sectionResults: Array<{
    sectionId: string;
    correctCount: number;
    incorrectCount: number;
    unansweredCount: number;
    score: number | null;
    accuracyPercent: number | null;
  }>;
  evaluatedAt: number;
  /** = `keyVersion` z `answer-key.json`, vůči kterému bylo vyhodnoceno. */
  answerKeyVersion: string | null;
}
```

Tyto počty se smějí vytvořit pouze při dostupném ověřeném klíči načteném z odděleného souboru. Při chybějícím klíči je `result: null` a `evaluationStatus: 'not_available'`.

### Settings

```ts
interface AppSettings {
  key: 'app';
  schemaVersion: number;
  theme: 'light' | 'dark' | 'system';
  defaultPracticeMode: PracticeMode;
  updatedAt: number;
}
```

Výchozí hodnoty mají být definované v aplikaci, ne zapisované do databáze dříve, než uživatel nastavení změní.

## 4. Identifikátory

- ID testu, oddílu a otázky musí být stabilní, unikátní a nezávislé na zobrazovaném názvu.
- Doporučený formát je malými písmeny, ASCII, oddělený pomlčkami; datum/varianta lze zahrnout, pokud je ověřená.
- ID otázky musí být unikátní alespoň v rámci testu. V IndexedDB se proto odpověď identifikuje kombinací `attemptId + questionId`; pokud je potřeba globální unikátnost, použít složené `testId/sectionId/questionId`.
- ID pokusu generovat lokálně pomocí `crypto.randomUUID()` s bezpečným fallbackem pouze pokud bude nutný pro podporované prohlížeče.

## 5. Životní cyklus pokusu

1. Vytvořit záznam `Attempt` se stavem `in_progress`.
2. Uložit neměnný `questionRefs` a případný `deadlineAt`.
3. Při změně odpovědi upsertovat `Response`.
4. Při označení otázky aktualizovat `markedForReview`.
5. Při odevzdání v jedné transakci změnit stav a čas odevzdání.
6. Pokud existuje ověřený klíč a bodovací pravidla, vypočítat a uložit `AttemptResult`; jinak ponechat výsledek `null` a uložit důvod nedostupnosti.
7. Po odevzdání jsou záznamy odpovědí neměnné z pohledu testovacího UI.

Automatické odevzdání musí být idempotentní: opakované spuštění při více otevřených tabech nebo po obnovení stránky nesmí vytvořit dvojí výsledek ani přepsat již odevzdaný pokus.

## 6. Mazání historie

Akce „Vymazat historii“ musí:
- jasně vysvětlit, že maže lokální pokusy a odpovědi;
- vyžadovat potvrzení;
- neodstraňovat statické definice testů a obrázky;
- zachovat nastavení, pokud uživatel výslovně nezvolí úplný reset.

Při mazání všech pokusů nejprve odstranit odpovídající záznamy `responses` a poté `attempts`, ideálně v jedné transakci.

## 7. Formát zálohy

```json
{
  "backupSchemaVersion": 1,
  "exportedAt": "<ISO-8601 timestamp>",
  "app": "scio-osp-practice",
  "settings": {},
  "attempts": [],
  "responses": []
}
```

Prázdné objekty a pole jsou zde pouze ilustrativní. Export musí obsahovat skutečná data; import musí validovat každou položku. Záloha neobsahuje obrázky ani statické testové definice.

## 8. Validace a ochrana dat

- Validovat všechna data při čtení z IndexedDB i při importu.
- Odmítnout neznámou major verzi schématu, neplatné odpovědi mimo A–E/null, záporné časy a nekonzistentní stavy.
- Omezit velikost importního souboru a počet záznamů rozumným limitem implementace; limit zdokumentovat.
- Importovat atomicky, aby chyba nezanechala částečně přepsanou databázi.
- Nikdy nevkládat obsah JSON do HTML jako důvěryhodný markup.
- Chyby IndexedDB logovat pro diagnostiku bez citlivého obsahu odpovědí.

## 9. Statistiky — odvozování

Statistiky se mají počítat z dokončených pokusů s `evaluationStatus === 'available'` a neprázdným `result`. Uživatel může mít více pokusů stejného testu; dashboard má jasně definovat, zda průměr počítá všechny pokusy, nebo poslední pokus každého testu. Doporučení: výchozí průměr přes všechny vyhodnotitelné pokusy a samostatně zobrazit poslední pokusy.

Průměrný čas na otázku počítat jen z pokusů, kde lze spolehlivě určit dobu; neodvozovat ho z celkového času, pokud uživatel přerušil stránku nebo chybí časové záznamy. Témata agregovat jen při přítomnosti `topicId` v ověřených metadatech.
