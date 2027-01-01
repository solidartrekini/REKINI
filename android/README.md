# Grāmatvedība (Android)

Trusted Web Activity ap `https://rekini.solidartrekini.workers.dev/` (tā pati tīmekļa lietotne Chrome, bez adreses joslas) + Bluetooth uztvērējs:
kad telefons pieslēdzas izvēlētajai auto Bluetooth ierīcei, lietotne izsauc `/api/panel/trigger?...&local=1` un, ja odometrs jānofotografē, parāda paziņojumu.

Būvēšana (vajag Android SDK, platform 36):

    cd android && gradle assembleRelease -Pks=<ceļš uz .jks> -Pksp=<parole>

Paraksta atslēga nav repozitorijā. Tās SHA-256 ir `src/worker.js` (ASSET_LINKS). Atjauninājumam palielini `versionCode`.
