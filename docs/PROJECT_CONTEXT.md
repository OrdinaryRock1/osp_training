# SCIO OSP Practice — Project Context

## 1. Účel projektu

SCIO OSP Practice je soukromá webová aplikace pro procvičování oficiálních testů Obecných studijních předpokladů (OSP). Aplikace je určena jednomu uživateli a běží jako statický web v prohlížeči. Nemá backend, účty, přihlašování, cloudovou databázi ani serverovou logiku.

Hlavním vstupem je jedno oficiální PDF testu, ve kterém jsou správné možnosti vyznačeny tučně přímo u otázek. Proto se původní stránky PDF nesmějí zobrazovat uživateli jako otázkové obrázky. Lokální importní nástroj musí obsah testu věrně převést do oddělených dat: čisté znění otázek a možností bez zvýraznění správné odpovědi, samostatný klíč odpovědí a případná vysvětlení. Uživatelské rozhraní zobrazuje pouze čisté otázky; klíč používá jen vyhodnocovací logika.

## 2. Zásadní pravidla a omezení

1. **Nevymýšlet obsah.** Nevytvářet vlastní otázky, texty zadání, možnosti odpovědí, klíče, bodování, časové limity ani počty otázek vydávané za oficiální.
2. **Přesnost podle zdroje.** Počty otázek, časové limity, pořadí, oddíly a pravidla vyhodnocení se načítají z metadat konkrétního testu. Metadata se vyplní pouze z ověřeného PDF nebo jiného důvěryhodného podkladu.
3. **Klíč může chybět.** Pokud není k dispozici ověřený klíč odpovědí, test lze absolvovat a uložit, ale nelze zobrazit vypočtenou úspěšnost ani označit odpovědi za správné či chybné. UI musí jasně uvést „Klíč odpovědí není k dispozici“.
4. **Lokální data.** Výsledky, rozpracované pokusy a nastavení zůstávají v IndexedDB daného prohlížeče. JSON a obrázky testů jsou statické soubory aplikace.
5. **Bez backendu.** Nepřidávat API server, autentizaci, cloudové úložiště, analytické trackery ani externí databázi.
6. **Statický web jen lokálně.** Sestavení obsahuje klíče a testy, proto se nesmí nahrát na web; spouští se přes `npm start`. Cesty k assetům a katalogu přesto fungují i v podadresáři. Konfigurace Vite musí respektovat relativní/konfigurovatelný `base`.
7. **Oddělit otázky a řešení.** Uživateli se nikdy nesmí zobrazit tučné zvýraznění správné odpovědi převzaté z původního PDF. Otázkový obsah a klíč odpovědí musí být ve dvou samostatných souborech a ve výsledném UI nesmí být klíč vykreslován během testu.
8. **Oddělit obsah a logiku.** Přidání dalšího testu má vyžadovat přidání jeho adresáře, obrázků a JSON metadat, nikoli změnu komponent nebo aplikační logiky.

## 3. Rozsah funkcí

### Dashboard
- Počet dostupných testů a dokončených pokusů.
- Průměrná úspěšnost pouze z vyhodnotitelných pokusů s ověřeným klíčem a definovaným bodováním.
- Poslední pokusy, trend výsledků a slabší oblasti, pokud jsou pro dané otázky k dispozici ověřená tematická metadata.
- Chybějící data se nezobrazují jako nula. Použít stav „Nedostatek dat“.

### Katalog
- Seznam testů podle data, varianty a dostupnosti oddílů.
- Detail testu s metadaty načtenými z JSON.
- Spuštění celého testu nebo samostatného oddílu.
- Neúplný/nezveřejněný test může být skrytý nebo označený jako připravovaný; nesmí být spustitelný, dokud nemá potřebné podklady.

### Testovací prostředí
- Obrázek otázky jako hlavní obsah; možnosti jako samostatné ovládací prvky (A–D, u úloh 7–9 dvě skupiny A–D a E–H).
- Navigace vpřed/vzad a přímý přechod na otázku.
- Přehled otázek se stavy: nezodpovězená, zodpovězená, označená k návratu; kombinace stavů musí být vizuálně rozlišitelná.
- Automatické ukládání odpovědí a obnovitelnost rozpracovaného pokusu.
- Časovač založený na absolutním čase konce, ne pouze na odpočítávání v paměti, aby správně fungoval po obnovení stránky.
- Potvrzení před ručním odevzdáním; automatické odevzdání po vypršení limitu.
- Režim bez limitu nesmí spouštět automatické odevzdání podle času.

### Vyhodnocení a procvičování
- Vyhodnocení pouze podle přítomného a validního klíče a explicitních pravidel bodování.
- Rozlišení správných, chybných a nezodpovězených odpovědí.
- Rozbor jednotlivých otázek a filtry podle výsledku.
- Opakování celého testu, oddílu, náhodného výběru a dříve chybných otázek.
- Procvičovací režimy bez časového limitu.
- Při procvičování chybných otázek zahrnout jen otázky, u nichž je správnost prokazatelně známá.

### Historie, statistiky a nastavení
- Historie pokusů a statistiky podle oddílu.
- Průměrný čas na otázku pouze tam, kde jsou dostupné smysluplné časové údaje.
- Export/import lokálních dat jako verzovaná záloha.
- Nastavení vzhledu, záloha dat a vymazání všech dat; historie se maže na stránce Výsledky.

## 4. Doménové pojmy

- **Test (test definition):** statická definice konkrétního oficiálního testu/varianty.
- **Oddíl (section):** například verbální nebo analytický; konkrétní identifikátory a pořadí definuje JSON.
- **Otázka (question):** položka oddílu s identifikátorem, pořadím a cestou k obrázku; text otázky se ručně nepřepisuje.
- **Klíč (answer key):** ověřené správné odpovědi, volitelná součást dat.
- **Pokus (attempt):** lokální uživatelská instance testu nebo procvičování.
- **Odpověď (response):** vybraná možnost za každou skupinu možností (A–H podle otázky) nebo prázdná hodnota.
- **Výsledek (result):** odvozené vyhodnocení pokusu, které lze vytvořit jen při dostupném klíči a pravidlech bodování.

## 5. Designový směr

Referenční screenshot [`design.png`](design.png) (původně `design (2).webp`) slouží jako vizuální reference zejména pro testovací prostředí:
- výrazný horní pás s názvem testu a časovačem;
- zelený akcentní blok pro stav oddílu a zbývající čas;
- hlavní pracovní plocha s velkým panelem obsahu a samostatným záznamovým archem/navigací otázek;
- jasně oddělená oblast vyhodnocení a historie;
- kompaktní ovládací prvky a minimální dekorace.

Zadání současně požaduje převážně světlé pozadí. Proto je **světlý režim výchozí** a přebírá rozvržení, hierarchii a zelené akcenty ze screenshotu. **Tmavý režim** má být blízký screenshotu: velmi tmavé zelenočerné plochy, sytá zelená jako hlavní akcent, světlý text a jemné okraje panelů. Nepoužívat gradienty, glassmorphism, přehnané stíny ani výrazné animace.

Testovací obrazovka musí být vizuálně klidná a soustředit pozornost na screenshot otázky. Responzivní chování: na desktopu lze zobrazit otázku a navigační arch vedle sebe; na úzkém displeji se navigace přesune pod otázku nebo do snadno dostupného sbalitelného panelu.

## 6. Technologický stack

- React + TypeScript.
- Vite jako build/development nástroj.
- Tailwind CSS pro styly a design tokeny.
- IndexedDB pro lokální uživatelská data; doporučená tenká datová vrstva nebo knihovna, ale její volba nesmí změnit požadovaný offline/lokální charakter.
- JSON pro katalog a definice testů.
- PNG/WebP pro čisté obrázky otázek vytvořené z rekonstruovaného obsahu; původní PDF se v testovacím UI nezobrazuje.
- Samostatný JSON soubor pro klíč odpovědí a případná vysvětlení.
- Recharts pro grafy; grafy musí korektně zacházet s chybějícími daty.

Konkrétní verze balíčků se zvolí při inicializaci projektu podle aktuální kompatibility. Závislosti mají být střídmé.

## 7. Ne-cíle

- Veřejná platforma pro více uživatelů.
- Sdílení výsledků mezi zařízeními.
- Synchronizace do cloudu.
- Automatické stahování nebo parsování PDF přímo v aplikaci.
- OCR, ořezávání v aplikaci nebo generování otázek (automatické výřezy dělá jen lokální importní nástroj).
- Oficiální predikce percentile, skóre nebo přijímacích šancí bez doloženého výpočtu a vstupních dat.
- Vkládání neověřených správných odpovědí.

## 8. Pokyny pro Claude Code

Před každou fází:
1. Přečti `docs/PROJECT_CONTEXT.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE.md`, `docs/TASKS.md` a kořenový `README.md`.
2. Ověř aktuální stav repozitáře a existující implementaci; nepřepisuj bezdůvodně hotové části.
3. Pracuj pouze v rozsahu schválené fáze a zachovej kompatibilitu datových kontraktů.
4. Importní nástroj je lokální vývojářská utilita, nikoli součást veřejného testovacího UI. Zpracovává jedno PDF, v němž jsou řešení vyznačena tučně.
5. Nevytvářej ukázkové oficiální testy ani klíče. Pro vývoj použij explicitně označená syntetická testovací data, která nikdy nesmí být součástí produkčního katalogu.
6. Po dokončení spusť dostupné kontroly, oprav chyby a shrň změny, testy a otevřené body.
7. Pokud je nutné rozhodnutí o neověřených pravidlech SCIO, zastav se a vyžádej si podklad; nevymýšlej je.

## 9. Kritéria hotového projektu

- Katalog se načítá z dat bez úprav aplikační logiky při přidání dalšího testu.
- Aplikace funguje jako statický web a nevyžaduje síťové API.
- Rozpracované pokusy a historie přežijí obnovení stránky.
- Časový limit a automatické odevzdání fungují i po obnovení stránky.
- Chybějící klíč nikdy nevede k falešnému výsledku.
- Export/import je verzovaný, validovaný a bezpečně obnovitelný.
- UI je responzivní a odpovídá definovanému designovému směru.
- Projekt má automatizované testy klíčové logiky a dokumentaci pro přidávání testů.
