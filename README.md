# Asztalfoglaló

Éttermi asztalfoglaló mini alkalmazás teljes CI/CD pipeline-nal, folyamatos telepítéssel (Continuous Deployment). DevOps projektfeladat (GDE, 2026/2027).

Éles példány: https://asztalfoglalo-latest.onrender.com (állapot: `/health`).

Az üzleti logika szándékosan kicsi: a hangsúly azon van, hogy egy `git push` után a kód emberi beavatkozás nélkül jut el a futó, ellenőrzött alkalmazásig.

## Mit tud az alkalmazás

- Foglalás névre, napra, kezdési időpontra és létszámra.
- A rendszer maga osztja ki a legkisebb megfelelő szabad asztalt.
- Ugyanarra az asztalra nem lehet átfedő foglalás; ha nincs szabad asztal, a kérés elutasításra kerül.
- Nyitvatartás 11:00–22:00, egy foglalás 2 órás, kezdés 30 perces lépésekben, legkésőbb 20:00-kor.
- Foglalás lemondása, napi foglalási lista.
- Webes felület a gyökér útvonalon, REST API az `/api` alatt.

Az adatok a memóriában élnek, újraindításkor elvesznek. Ez a mini alkalmazás tudatos egyszerűsítése.

## Felépítés

| Útvonal | Tartalom |
|---|---|
| `src/reservations.js` | Üzleti logika: ellenőrzések, asztalkiosztás, ütközésvizsgálat |
| `src/app.js` | HTTP réteg (Express): útvonalak, hibakezelés |
| `src/server.js` | Indítás, graceful shutdown `SIGTERM` jelre |
| `public/index.html` | Webes felület |
| `test/` | Unit tesztek és integrációs (API-) tesztek (`node:test`) |
| `scripts/smoke-test.sh` | Smoke teszt: a várt build fut-e, működik-e a foglalás |
| `Dockerfile` | Többszakaszos (multi-stage) konténerkép-build |
| `.github/workflows/ci-cd.yml` | A pipeline definíciója (pipeline as code) |

## Futtatás helyben

Node.js 22 kell hozzá.

```
npm ci
npm start
```

Az alkalmazás a http://localhost:3000 címen érhető el. A port a `PORT` környezeti változóval állítható.

Ellenőrzések:

```
npm run lint
npm test
```

Konténerben:

```
docker build -t asztalfoglalo .
docker run --rm -p 3000:3000 asztalfoglalo
```

## API

| Metódus | Útvonal | Leírás | Válasz |
|---|---|---|---|
| GET | `/health` | Állapot, verzió, a telepített commit azonosítója | 200 |
| GET | `/api/info` | Nyitvatartás, foglalási szabályok | 200 |
| GET | `/api/tables` | Asztalok és férőhelyek | 200 |
| GET | `/api/reservations?date=ÉÉÉÉ-HH-NN` | Foglalások, napra szűrhető | 200, 422 |
| POST | `/api/reservations` | Új foglalás | 201, 400, 409, 422 |
| DELETE | `/api/reservations/{id}` | Lemondás | 204, 404 |

Kérés új foglaláshoz:

```json
{ "name": "Kovács Anna", "date": "2026-12-05", "time": "18:00", "partySize": 4 }
```

Hiba esetén a válasz egységes: `{ "error": { "code": "NO_TABLE_AVAILABLE", "message": "..." } }`.

## CI/CD pipeline

A pipeline a `main` ágra érkező minden push hatására elindul. Pull requestnél a telepítés és a publikálás kimarad, a többi lépés lefut.

| Szakasz | Lépések | Mi állítja meg |
|---|---|---|
| **1. CI – lint és tesztek** | `npm ci`, statikus kódelemzés (ESLint), unit és integrációs (API-) tesztek | Kódhiba, bukó teszt |
| **2. Konténerkép – build** | Konténerkép build, a commit azonosítója beépül a képbe | Sikertelen build |
| **2. Konténerkép – smoke teszt** | A kész konténerkép elindul a runneren, a szkript foglal és lemond rajta | Nem induló vagy hibásan működő artifact |
| **2. Konténerkép – publikálás** | Feltöltés a GitHub Container Registrybe (`:<commit>` és `:latest` taggel) | Jogosultsági hiba |
| **3. CD – telepítés** | Render deploy hook hívása a pontos konténerkép-taggel | Elutasított deploy |
| **3. CD – élő ellenőrzés** | Smoke teszt az éles címen: megvárja, hogy a `/health` az új commitot jelentse, majd foglal és lemond | Régi verzió maradt élesben, vagy az új nem működik |

Ugyanaz a konténerkép jut el a tesztelt állapotból az éles környezetbe; a telepítés nem buildel újra. A pipeline csak akkor zöld, ha az új verzió bizonyíthatóan fut és kiszolgálja az üzleti funkciót.

### Artifactok

Minden futás a GitHub Actions felületén (a futás oldalán, "Artifacts") 30 napig letölthető anyagot hagy:

| Artifact | Tartalom |
|---|---|
| `test-results` | A tesztek eredménye JUnit XML formátumban |
| `asztalfoglalo-image-<verzió>-<commit>` | A smoke teszten átment konténerkép (`.tar.gz`), `image-info.txt` (kép, verzió, commit, build ideje), `SHA256SUMS` |

A letöltött konténerkép így indítható Docker-rel, registry nélkül:

```
docker load -i asztalfoglalo-1.0.0-<commit>.tar.gz
docker run --rm -p 3000:3000 ghcr.io/robi772/asztalfoglalo:<teljes commit azonosító>
```

A `main` ágon a futás összefoglalója a publikált konténerkép tagjeit és digestjét is mutatja.

## Telepítési környezet beállítása

Egyszeri lépések. Amíg nincsenek kész, a telepítési job kimarad (`skipped`), a többi szakasz fut.

1. **GitHub repository** létrehozása, a kód feltöltése a `main` ágra. Az első futás feltölti a konténerképet a GHCR-be.
2. **A konténerkép elérhetővé tétele a Render számára.** Vagy a package láthatósága legyen publikus (GitHub → Packages → asztalfoglalo → Package settings), vagy a Renderben kell registry credential egy `read:packages` jogú személyes tokennel.
3. **Render web service** létrehozása "Existing image" forrásból, image: `ghcr.io/<felhasználó>/asztalfoglalo:latest`. Health check útvonal: `/health`.
4. A service beállításaiból a **Deploy Hook** URL bemásolása a repository `RENDER_DEPLOY_HOOK_URL` nevű secretjébe.
5. Repository változók (Settings → Secrets and variables → Actions → Variables):
   - `APP_URL`: a service nyilvános címe, például `https://asztalfoglalo.onrender.com`
   - `DEPLOY_ENABLED`: `true`

A Render ingyenes példánya tétlenség után leáll, az első kérés ilyenkor lassabb, és a memóriában tárolt foglalások elvesznek.
