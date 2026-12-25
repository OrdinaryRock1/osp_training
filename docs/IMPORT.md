# Import testů

Podrobnosti k postupu z [README](../README.md#jak-přidat-další-test).

## Zásady obsahu

Zdrojové PDF obsahuje otázky i řešení v jednom dokumentu; správné možnosti jsou vyznačeny tučně. Proto se nesmí zobrazovat přímé screenshoty původních stránek ani otázek; z originálu se smí vyříznout jen vzorec, tabulka, graf nebo obrázek bez návěští možností a bez rámečku odpovědi (viz `PDF_ANALYSIS.md`). Lokální importní nástroj rekonstruuje čisté znění otázek a možností do samostatných obrázků a kandidátní klíč ukládá do jiného souboru. Počty otázek, časové limity, oddíly a bodování se načítají z metadat konkrétního testu. Správné odpovědi se vyhodnocují pouze tehdy, pokud je k dispozici ověřený klíč a explicitní pravidla. Chybějící informace se nesmí nahrazovat odhadem.

## Formát adresářů

```text
public/
  tests/
    catalog.json                 # seznam testů; generovaný z <test-id>/test.json, není v gitu
    <test-id>/
      test.json                  # metadata a čisté otázky (bez klíče)
      questions/
        <question-id>.png|webp   # čisté obrázky otázek
      answer-key.json            # oddělený klíč (volitelný, jen ověřený)
      explanations.json          # volitelná vysvětlení
tools/
  importer/                      # lokální importní nástroj (není součástí aplikace)
  work/<test-id>/                # pracovní data importu (v .gitignore, nikdy v public/)
dev-fixtures/                    # SYNTETICKÁ vývojová data (jen vývojový režim)
docs/examples/                   # ukázkové strukturální JSON bez skutečného obsahu
```

`<test-id>` a `<question-id>` jsou zástupné názvy, nikoli konkrétní testy. Přesné kontrakty (včetně pravidla použitelnosti klíče) jsou v `docs/ARCHITECTURE.md`, sekce 3–5; tvar souborů ukazují `docs/examples/`.

Poznámka k ochraně klíče: protože jde o statickou aplikaci bez backendu, každý soubor nasazený na hosting může technicky stáhnout návštěvník. Oddělený klíč brání jeho náhodnému zobrazení v UI a v obrázcích, ale nezajišťuje kryptografické utajení. Aplikace soubor klíče při procházení katalogu nikdy nenačítá.

## Postup krok za krokem

Importní nástroj je lokální vývojářská utilita a spouští se příkazem `npm run importer -- <příkaz> <test-id>`. Postup má dvě nezávislé větve, aby šlo klíč ověřit až po absolvování testu:

1. Ulož zdrojové PDF (správné odpovědi tučně) jako `tools/work/<test-id>/source.pdf` a vytvoř `meta.json` (viz `docs/examples/meta.example.json`) pouze z ověřených údajů. Co není doloženo, vynech: limit oddílu bez uvedení znamená „neověřen“.
2. `extract` → `reconstruct` → `render` → `reports`. Vznikne čistá reprezentace (`ir.json`) bez jakéhokoli zvýraznění, kandidátní klíč (`answer-key.draft.json`, odděleně), jednotně vykreslené obrázky a **kontrola obsahu** s šablonou potvrzení. Sestava klíče se záměrně nevytváří: má vlastní příkaz `key-reports` (krok 5). Výpis ani `warnings.json` neobsahují nic o klíči.
3. **Kontrola obsahu** (`review/content-review.html`, bez klíče). Upřímně: tato sestava ověřuje jen to, že **vykreslený obraz odpovídá rekonstruovanému textu** (chyby vykreslení). Neověřuje věrnost extrakce vůči zdrojovému PDF. Ke kontrole proti zdroji je nutné otevřít původní PDF, ve kterém jsou správné odpovědi tučně, a takové porovnání tedy **prozradí klíč**. Porovnání se zdrojem bez prozrazení klíče (maskování tučného písma) v sestavě není; u SCIO testů obrázky se zdrojem strojově porovnává `scio:verify`. Až si obsah zkontroluješ způsobem, který ti vyhovuje, zkopíruj `review/content-confirmations.template.json` do `content-confirmations.json` a u každé otázky změň `TODO` na `confirmed`.
4. `publish-content`: po potvrzení všech otázek zapíše `public/tests/<id>/test.json` a obrázky a přidá test do katalogu. Klíč se zatím nepublikuje. Už publikovaný test vymění jen s přepínačem `--replace`: nová verze se nejdřív celá připraví a ověří mimo `public/`, při jakékoli chybě zůstane původní. Zapisuje se po souborech (ne přejmenováním složek), takže výměna funguje i při běžícím `npm run dev`; při chybě se vrátí celá původní verze a přerušenou výměnu vrátí další spuštění.
5. **Kontrola klíče**: příkaz `key-reports` vytvoří `review/key-review.html`, který **prozrazuje odpovědi**, proto ho spouštěj až po absolvování testu: kandidát je jen návrh z tučného písma. Zkopíruj `review/key-confirmations.template.json` do `key-confirmations.json` a u každé otázky zvol `confirmed` (odpověď shodná s kandidátem) nebo `corrected` (a doplň `answer`). Nejisté otázky (`uncertain`) lze jen opravit.
6. `publish-key`: teprve po potvrzení **všech** otázek vznikne `answer-key.json` se stavem `verified` a `test.json` se doplní o odkaz. Bez potvrzení zůstává klíč neověřený a aplikace jej nepoužije. U úloh se dvěma výběry se potvrzuje každý výběr zvlášť. U SCIO testů draft převezme `key-draft`; `key-check` ho porovná s otisky nezávisle přečteného klíče (vypíše jen počet shod a čísla otázek) a `key-confirm` potvrdí odpovědi jen při úplné shodě.
7. `publish-scoring`: zapíše bodování z `meta.json` do publikovaného testu, i když už má klíč. Verze obsahu, obrázky ani klíč se nemění.
8. Případná vysvětlení ulož do `explanations.json` (viz `docs/examples/`) a ověř `npm run validate:content`. Zkontroluj všechny otázky v aplikaci.

Publikační příkazy zapisují do `public/` jen povolené soubory, výstup validují stejnými schématy jako aplikace a při chybě vrátí změny zpět. Přidání testu nevyžaduje úpravu komponent ani aplikační logiky.

Typy úloh doplní po publikaci `npm run importer -- publish-types <test-id>`. `publish-content` typy vynuluje, takže po `publish-content --replace` je potřeba příkaz spustit znovu.

Při výměně už publikovaného testu doplňte do `src/domain/contentRevisions.ts`, které otázky se změnily, jinak se starší pokusy nebudou počítat do statistik.

## Analýza skutečných SCIO PDF (Fáze 2b)

`npm run scio -- docs` (nebo cesta k jednomu PDF; `--no-render` vynechá PNG) rozebere PDF v `docs/` a zapíše do `tools/work/scio/<id>/` (gitignored): `clean.json` (čistá část bez označení odpovědí), `answer-key.draft.json` (**spoiler**, jen kandidáti), `analysis.json`, `review/content-review.html` (bez kandidátů), `review/key-review.html` (**prozrazuje odpovědi**), šablony potvrzení a `questions/q-NN.png`. Nic se nepublikuje do `public/`. Otázky s maticí, grafem, tabulkou nebo vzorcem mají v analýze stav `manual`; v mostu se z nich dělají automatické výřezy. Výsledky a návrh datového modelu: `docs/PDF_ANALYSIS.md`.

`npm run scio:bridge -- docs/<soubor>.pdf` z analýzy a automatických výřezů sestaví pracovní adresář pro stávající importér (`tools/work/<id>/`: `ir.json`, `meta.json`, `questions/*.png`). Nic nepublikuje a `verified` je vždy `false`. Obrázky otázek obsahují sdílené instrukce a společné texty; běžný text je text, vzorce, grafy, tabulky a obrázky jsou obecnými pravidly vyříznuté části zdrojové stránky (bez návěští (A)–(D) a bez rámečku odpovědi; nic se nepřepisuje ručně). Nelze-li výřez spolehlivě určit, otázka zůstane REVIEW bez obrázku. Obsahuje-li výraz některé možnosti tučné písmo, přeslikují se výrazy **všech** možností dané otázky z dat PDF netučně a bez rámečku (`redraw.ts`; znaky, kurzíva, indexy, exponenty, zlomky a pozice se ověřují proti Poppleru, co ověřit nejde, je REVIEW). Svislá čára u výrazu je povolená jen jako znak v PDF (např. absolutní hodnota); nakreslená čára mimo tabulku či graf znamená REVIEW a výřez se nepoužije (platí pro možnosti, zadání i kontexty). Skupinová instrukce nepřechází přes hranici oddílu. Shodný text na začátku analytického oddílu je instrukce oddílu i bez nadpisu (`instructionText.ts`), nadpis se nedoplňuje a `scio:verify` hlásí FAIL, chybí-li u některé otázky 34–66 (`section-instruction`).

`npm run scio:verify -- docs/<soubor>.pdf` (nebo `-- docs`) po mostu porovná obsah všech obrázků se zdrojovým PDF (text, pozice a fonty nezávisle přes **Poppler** — `pdftotext -bbox-layout`, `pdftohtml -xml`, `pdftoppm`; formátování, kontexty, výřezy, únik klíče) a zapíše `tools/work/<id>/review/verify-report.json` a pro FAIL/REVIEW `verify-report.html`. Stav otázky je PASS, FAIL nebo REVIEW. `publish-content` odmítne test s FAIL, nevyřešeným REVIEW nebo zastaralou zprávou; REVIEW smí uzavřít jen uživatel souborem `review/verify-resolutions.json`. Otázky, u kterých výřez nelze spolehlivě vytvořit, zůstanou REVIEW (bez obrázku). Kontrola vyžaduje Poppler (`POPPLER_BIN`, winget `oschwartz10612.Poppler`, nebo PATH); Xpdf odmítne a kontrola se zastaví. Podrobnosti a meze kontroly: `docs/PDF_ANALYSIS.md`.

> Obecný rekonstruktor `reconstructSimple` rozumí jen jednoduchému **syntetickému** rozvržení; skutečná SCIO PDF zpracovávají `npm run scio` a `npm run scio:bridge` (viz výše).

