# Mend · Pain & injury journal

A free, private pain and injury journal that runs in any phone browser and installs like an app.
No account, no ads, no tracking. Everything stays on your device.

**Open it:** https://xmaister0209.github.io/Health-Advisor/

## Why

When you see a doctor or physio, the first questions are always the same: where does it hurt,
since when, how bad, what makes it worse or better, and is it getting better? Memory is bad at
answering that. Mend helps you keep a short daily record so you can show the real picture.

## Features

- **Tap-on body map** (front and back) to mark exactly where it hurts, plus a list for organs and inside the body
- **Pain scale 0 to 10** with clear labels, and what it feels like (sharp, aching, burning…)
- **Track separate issues** ("Left knee", "Lower back"), each with its own chart and trend
- **More details when you want them:** other symptoms, timing, what makes it worse or better, medication, impact on daily activities, sleep and mood
- **Photos** to follow swelling, bruising or skin changes (compressed and stored on the device)
- **Body heatmap** showing where you hurt most over 2 weeks, 1 month, 3 months or all time
- **AI report:** copies your diary as a ready-made question for Claude, ChatGPT or any AI assistant,
  asking for a summary, patterns, safe self-care ideas, questions for your doctor and warning signs
- **Doctor summary:** a clean printable overview with chart, body map, all check-ins and photos. Print or save as PDF
- **Warning signs:** a "when to get help fast" page based on NHS guidance, and an alert when a check-in contains a possible warning sign
- **Backup and restore** (one file, photos included) and CSV export. Restoring only adds missing items and never deletes anything
- **English, Spanish and Dutch**, dark mode, works offline

## Privacy

All data is stored in your browser's IndexedDB on your own device. Nothing is sent anywhere.
Your data only leaves the device when you export a backup, print a summary, or paste the AI report
into another app yourself.

Because data is stored per device and per browser, make a backup from time to time (More → Backup).

## Install on your phone

- **iPhone:** open the link in Safari, tap Share, then "Add to Home Screen".
- **Android:** open the link in Chrome, tap ⋮, then "Install app".

## Not medical advice

Mend is a diary. It does not diagnose, treat or give medical advice. The warning signs page is a
summary of public NHS guidance and is not complete. If you are worried, contact a doctor. In an
emergency, call your local emergency number (112 in Europe, 999 in the UK, 911 in the US and Canada).

## Add a language

Translations live in `i18n.js`. Copy the `en` block, translate the values, add the language code to
`LANGS`, and open a pull request.

## Tech

Plain HTML, CSS and JavaScript. No build step, no dependencies, no server.
Files: `index.html` (layout and styles), `app.js` (app), `i18n.js` (translations), `sw.js` (offline).

## License

MIT. Free to use, change and share.
