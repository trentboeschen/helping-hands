# Helping Hands

A daily chores board for the whole household, built for a wall-mounted iPad.

Each person gets a lane with their own color. When someone checks off a chore, their celebration plays and their color fills the top of their lane. When the lane is full, the celebration gets bigger and a trophy appears. Everything resets at midnight.

- **People** have a name, a color, and a celebration: confetti, fireworks, starburst, hearts, bubbles, balloons, or a calm ripple.
- **Chores** have a title, an icon, one or more people, and the days they repeat (every day, weekdays, weekends, or any mix).
- **Grown-up PIN** (optional) locks changes to people and chores. Checking chores off never needs it.
- **Works offline.** The app shell is cached. Check-offs made while the Wi-Fi is down are saved on the iPad and sent when it's back.
- **Stays in sync.** Several screens (an iPad on the wall, a phone) can share one board. Each one checks for changes every 15 seconds.
- **Keeps the screen on** while the board is open (Screen Wake Lock), and follows the iPad's light or dark setting.

No build step and no frameworks: plain PHP 8.1+ with SQLite, and vanilla JavaScript modules. Lucide icons and the Nunito font are hosted locally in `public/assets`, so nothing loads from a CDN.

## Run it

```sh
php -S 0.0.0.0:8080 -t public
```

Open `http://<your-computer's-ip>:8080` on the iPad. The SQLite database is created at `data/helping-hands.sqlite` on first use.

Requires PHP 8.1+ with `pdo_sqlite` (included in most PHP installs).

### On a real web server

Point the web root at `public/`. `data/` and `src/` must not be web-accessible. They sit outside `public/`, and each has an `.htaccess` deny as a backstop for Apache. The web server user needs write access to `data/`.

To keep the database elsewhere, copy `config.example.php` to `config.php` and set `db_path`, or set the `HH_DB_PATH` environment variable.

## Set up the iPad

1. Open the board in Safari, tap **Share**, then **Add to Home Screen**. It opens full-screen like an app.
2. Tap the settings button (top right) to add people and chores.
3. Under **This screen**, you can set a PIN so kids can't edit chores. Leave **Keep the screen on** enabled.
4. For a true kiosk, turn on **Guided Access** (Settings › Accessibility › Guided Access) and triple-click to lock the iPad to the app. Set Auto-Lock to Never, or rely on Keep the screen on.

## Project layout

```
public/                 web root
  index.html            the board
  api.php               JSON API entry point
  sw.js                 service worker (offline app shell)
  manifest.webmanifest
  assets/
    app.css             all styles, with light and dark tokens at the top
    js/app.js           board, management screens, PIN pad
    js/api.js           API client and offline outbox
    js/celebrate.js     canvas celebrations
    icons/              Lucide sprite (subset) and the chore icon list
    fonts/              Nunito variable font (latin)
src/
  Database.php          SQLite connection and schema migrations
  Api.php               routes, validation, PIN checks
data/                   SQLite database (git-ignored)
tools/build-assets.mjs  rebuilds the icon sprite and copies the font
```

## API

All routes go through `api.php?r=<route>` (or `api.php/<route>` where `PATH_INFO` is available). Bodies are JSON.

| Method | Route | Body / query |
| --- | --- | --- |
| GET | `state` | `?date=YYYY-MM-DD&rev=N`. Returns `{unchanged: true}` if `rev` is current. |
| POST | `complete` | `{chore_id, date, done}` |
| POST | `people` | `{name, color, celebration}` |
| PATCH / DELETE | `people/{id}` | any of `{name, color, celebration}` |
| POST | `chores` | `{title, icon, days, person_ids: []}` creates one chore per person |
| PATCH / DELETE | `chores/{id}` | any of `{title, icon, days, person_id}` |
| POST | `reorder` | `{kind: "people" \| "chores", ids: []}` |
| POST | `pin/verify` | `{pin}` |
| POST | `pin` | `{new_pin}`. An empty string removes the PIN. |

`days` is a weekday bitmask: Sun = 1, Mon = 2, Tue = 4 … Sat = 64. 127 is every day.
When a PIN is set, every route that changes people, chores or the PIN needs an `X-Pin` header.
"Today" always comes from the device's clock, so the board follows the iPad's time zone.

## Changing icons

The chore icon picker and the interface use a small Lucide sprite instead of the whole set. To add icons:

```sh
npm install
# add names to UI_ICONS or CHORE_ICONS in tools/build-assets.mjs (see lucide.dev for names)
npm run build:assets
```

After changing any front-end file, bump `VERSION` in `public/sw.js` so installed iPads pick up the new version.

## Licenses

Icons: [Lucide](https://lucide.dev) (ISC), see `public/assets/icons/LICENSE-lucide.txt`.
Font: [Nunito](https://github.com/googlefonts/nunito) (SIL OFL 1.1), see `public/assets/fonts/LICENSE-nunito.txt`.
