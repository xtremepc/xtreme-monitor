# File per il sito di Xtreme Monitor

Questa cartella va nel sito come `monitor/` (indirizzo `https://xtremepc.it/monitor/`). Senza `www`: il certificato del sito copre solo `xtremepc.it`.

- `version.json`: letto dall'app per l'avviso di nuova versione (`https://xtremepc.it/monitor/version.json`).
- `.htaccess`: il `.htaccess` principale del sito blocca tutti i `.json` (`composer.json`…); questo riapre solo quelli di questa cartella.
- `index.html`: rimanda alla pagina `https://xtremepc.it/download#xtreme-monitor`, dove si scarica il programma.

Il programma, la descrizione e la licenza si gestiscono dal backend del sito, sezione **Download**, come gli altri programmi gratuiti.

Quando esce una nuova versione: carica i nuovi file dal backend (sezione Download) e aggiorna il numero in `version.json`.
