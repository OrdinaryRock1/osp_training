# Ukázkové strukturální soubory

Soubory v tomto adresáři ukazují **pouze tvar** dat. Všechny hodnoty v ostrých závorkách jsou zástupné, nejde o skutečné testy, otázky, klíče ani oficiální metadata SCIO. Nejsou platné vůči schématům aplikace (záměrně: zástupné hodnoty neprojdou validací), takže je nelze omylem publikovat.

| Soubor | Kde se používá |
|---|---|
| `catalog.example.json` | `public/tests/catalog.json` |
| `test.example.json` | `public/tests/<id>/test.json` |
| `answer-key.example.json` | `public/tests/<id>/answer-key.json` |
| `explanations.example.json` | `public/tests/<id>/explanations.json` |
| `meta.example.json` | `tools/work/<id>/meta.json` (vstup importu, jen lokálně) |
| `answer-key.draft.example.json` | `tools/work/<id>/answer-key.draft.json` (jen lokálně, nepublikuje se) |
| `content-confirmations.example.json`, `key-confirmations.example.json` | `tools/work/<id>/` (jen lokálně) |

Podrobný popis kontraktů je v `docs/ARCHITECTURE.md` (sekce 3–5).
