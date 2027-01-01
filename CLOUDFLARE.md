# Hostings Cloudflare (dati uz servera)

Rīks dzīvo Cloudflare Worker, un klienti ar rēķiniem glabājas Cloudflare D1 datubāzē (serverī), nevis pārlūkā. Viss ir bezmaksas plānā.

Rīks pats pārslēdzas uz servera režīmu, ja tam blakus ir `/api`. GitHub Pages versija turpina strādāt kā līdz šim.

## 1. D1 datubāze
Workers un datubāzi `rekini` Cloudflare izveido pats pēc `wrangler.jsonc`, ja tās vēl nav.

## 2. Izveido projektu no GitHub
Workers & Pages → Create application → Import a repository → `REKINI`:
- Project name: `rekini` (tikai mazie burti, cipari un domuzīmes)
- Build command: `sh tools/cf-build.sh`
- Deploy command: `npx wrangler deploy`
- Deploy

## 3. Atslēga
Projekta (Worker) lapā: **Settings → Variables and Secrets → Add**
- Type: **Secret**, Name: `APP_TOKEN`, Value: tava garā slepenā atslēga (30+ rakstzīmes, saglabā to paroļu pārvaldniekā)
- Deploy

## 4. Pirmā ieeja
Atver `https://rekini.<konts>.workers.dev`. Rīks palūgs piekļuves atslēgu: ievadi `APP_TOKEN` vērtību (pārlūks to atcerēsies). Ja šajā pārlūkā jau ir dati, rīks piedāvās tos pārcelt uz serveri.

## Čeki
Lapa `/cekus.html` ("Saglabāt čekus") ir atvērta bez paroles, bet tajā var tikai **pievienot** čekus: pēc saglabāšanas var labot datus apmēram 6 stundas. Saraksts, meklēšana, bildes, dzēšana un ZIP arhīvs ir tikai rēķinu rīka cilnē **Čeki**, un serveris tos neatdod bez `APP_TOKEN`.

Ja vēlies aizsargāt arī čeku pievienošanu, pievieno Secret `RECEIPTS_TOKEN` (tad lapa prasīs šo atslēgu).

## Čeku pievienošana no Android ("Share")
1. Android tālrunī Chrome atver `https://rekini.solidartrekini.workers.dev/cekus.html`.
2. Izvēlne (trīs punkti) → **Instalēt lietotni** (vai **Pievienot sākuma ekrānam**).
3. Tagad jebkuram attēlam vai PDF failam spied **Kopīgot (Share)** un izvēlies **Čeki**. Čeks tiek saglabāts un atveras datu aizpildīšanai.

iPhone šo funkciju neatbalsta, tur izmanto pogas lapā.

## Piezīmes
- Bez atslēgas API neatbild ar datiem. Lapa pati ir publiska, bet tajā nav tavu datu.
- Uzņēmumu reģistra dati (`ur-dati.bin`) tiek ielādēti būvēšanas laikā. Lai tos atjaunotu, palaid jaunu publicēšanu (Deployments → Retry).
- Google Drive un paroles slēdzene šajā režīmā netiek izmantoti.

## Grāmatveža piekļuve ("Grāmatvedei")

Lapa `gramatvedis.html` (sākumlapā karte "Grāmatvedei") ļauj grāmatvedim apskatīt un lejupielādēt čekus, rēķinus (PDF, ZIP pa gadiem/mēnešiem), kā arī konta pārskatu un oriģinālos bankas izrakstus. Grāmatvedis neko nevar augšupielādēt, dzēst vai mainīt (tikai skatīt, šķirot, meklēt, lejupielādēt).

1. Cloudflare → Workers & Pages → `rekini` → Settings → Variables and Secrets → Add.
2. Type: **Secret**, Name: `ACCOUNTANT_TOKEN`, Value: jauna garā parole (atšķirīga no `APP_TOKEN`). Deploy.
3. Šo paroli dod grāmatvedim. Pirmoreiz atverot lapu, tā tiek pieprasīta un paturēta pārlūkā.
4. Rēķinu rīkā: Mani rekvizīti → "Nosūtīt visus izrakstītos rēķinus grāmatvedim" (vienreiz; turpmāk jaunie rēķini tiek nosūtīti automātiski).

Rēķinu rīkā cilne **Konta pārskats**: bankas izraksta (CSV vai camt.053 XML) ielāde, čeku saistīšana ar darījumiem, trūkstošo čeku filtrs, čeka pievienošana/meklēšana, čeku lejupielāde. Cilne "Rēķini" → "Augšupielādēt PDF" importē vecos rēķinus.

## Vairāki bankas konti
Cilnē **Konta pārskats** augšā ir lielas pogas ar kontiem. "+ Pievienot kontu" izveido nākamo kontu; katram kontam izrakstus ielādē atsevišķi. Ja CSV failā ir konta numurs (IBAN), rīks pats ieliek izrakstu pareizajā kontā, bet, ja numurs neatbilst atvērtajam kontam, pajautā. Grāmatvede redz tās pašas konta pogas (tikai skatīšanai).

## Odometrs (transportlīdzekļu kilometri)
Lapa `/odometrs/` (sākumlapā karte "Odometrs") glabā automašīnas un motocikla odometra rādījumus serverī (D1 tabulas `odo`, `odo_img`). Prasa to pašu `APP_TOKEN`.
- Rādījumu ievade: vispirms odometra foto (kamera atveras uzreiz), tad km no foto, datums, piezīme. Lapai piekļūst arī no čeku lapas (poga "Odometrs"). Kopsavilkums pa mēnešiem un CSV lejupielāde.
- Atgādinājumi: Web Push. Worker katru stundu (cron `0 * * * *` failā `wrangler.jsonc`) pārbauda, vai pienācis atgādinājuma laiks (Latvijas laiks) un vai trūkst rādījuma; push atslēgas (VAPID) serveris izveido pats un glabā D1. Nekas papildus Cloudflare nav jāiestata.
- Android: atver lapu Chrome → "Ieslēgt atgādinājumus" → Atļaut. iPhone: vispirms Safari → Kopīgot → Pievienot sākuma ekrānam, tad atver ikonu "Odometrs" un ieslēdz atgādinājumus.

## Grāmatvedības panelis (sākumlapa)
Sākumlapa `/` ir grāmatvedības panelis: saraksts "Jāizdara" (odometrs, iepriekšējā mēneša bankas izraksts un čeki, UIN deklarācija līdz 20. janvārim, gada pārskats līdz 31. maijam, kavēti rēķini, savi atgādinājumi), tuvākie termiņi un pogas uz visiem rīkiem. Vajag `APP_TOKEN`.
Paziņojumi: panelī spied **Ieslēgt atgādinājumus** → **Atļaut**. Serveris katru dienu izvēlētajā stundā (noklusēti 9:00) sūta vienu paziņojumu, ja kaut kas jāizdara. Odometra atgādinājumi tad nāk no paneļa (odometra lapas atsevišķais abonements tiek izslēgts, lai nebūtu divreiz).
Instalētā lietotne (agrāk "Čeki") tagad saucas "Grāmatvedība" un atveras panelī. Ja tālrunī ikona joprojām atver čeku lapu, izdzēs ikonu un instalē no jauna: Chrome atver `https://rekini.solidartrekini.workers.dev/` → trīs punkti → **Instalēt lietotni**.
