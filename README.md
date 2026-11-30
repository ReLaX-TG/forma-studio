# Forma Studio — 3D furniture configurator (demo)

Forma Studio is a portfolio demo of an online furniture store. A shopper picks one of 18 pieces,
sets the size or layout, upholstery, colour, wood or stone, and sees every change in 3D together
with the dimensions and the price. The configuration then goes to the cart and through a **test**
checkout. Prices are for demonstration only, in US dollars.

Not a real shop: nothing is sold, charged or delivered.

![Collection](docs/images/collection.jpg)

| Configurator: light sofa | Configurator: dark sofa |
|---|---|
| ![Forma One](docs/images/configurator-forma-one.jpg) | ![Forma Slim](docs/images/configurator-forma-slim.jpg) |

| Cart | Phone (375 px) |
|---|---|
| ![Cart](docs/images/cart.jpg) | ![Mobile configurator](docs/images/mobile-configurator.jpg) |

## Features

- **Collection of 18 pieces in 8 categories.** Filter by category and price, sorting, cards with
  previews rendered from the same 3D models.
- **A 3D configurator for every piece (Three.js):**
  - orbit, zoom, "Reset view", full-screen presentation mode;
  - warm studio: procedural sky and floor without textures, soft contact shadow;
  - every option changes the model; dimensions are shown in inches or centimetres;
  - static fallback image when WebGL 2 is not available.
- **"View in my room".** A rough preview on the shopper's own photo. The photo is never sent to
  the server or stored.
- **Prices and compatibility are checked on the server.** The browser shows an estimate; the
  server recalculates the total and ignores client prices. If the total has changed, the server
  answers `409 price_changed` and the shopper confirms the new amount.
- **Cart** in `localStorage`: quantities, editing a configuration, reopening it in the configurator.
- **Test checkout.** No personal data fields: every order is stored with a fictional buyer.
  Repeated submissions are protected by a request token (idempotency).
- **Admin dashboard at `/admin`:**
  - secure sign-in and an overview;
  - orders: search, filter, statuses, internal notes, status history;
  - editing product names, descriptions, prices, option surcharges and visibility;
  - audit log of changes.

  Step-by-step guide (in Ukrainian): [QUICKSTART.md](QUICKSTART.md#адмінкабінет).
- **Interface:** English and Ukrainian, responsive layout (checked at 375, 768 and 1280 px),
  keyboard navigation, visible focus, WCAG AA contrast.

### Products

| Category | Products (code) | From |
|---|---|---|
| Sofas | Forma One (`forma-one`), Forma Slim (`forma-slim`), Forma Lounge (`forma-lounge`) | $1,299 / $1,099 / $1,799 |
| Corner sofa | Forma Corner (`forma-corner`), chaise on the left or right | $2,499 |
| Armchair | Forma Armchair (`forma-armchair`) | $849 |
| Coffee tables | Forma Table Round, Table Oval, Table Nest | $549 / $899 / $499 |
| Storage | Forma Media (media console), Forma Shelf (shelving unit) | $1,099 / $649 |
| Dining table | Forma Dining | $1,299 |
| Chairs | Forma Chair Wood, Chair Soft, Chair Wrap | $249 / $329 / $449 |
| Ottomans and bench | Forma Ottoman, Pouf Round, Pouf Square, Bench | $499 / $299 / $379 / $549 |

Every product has a stable link `/configure/<code>`.

## Stack

- **Front end:** HTML, CSS, JavaScript (ES modules, no framework), Three.js 0.170.0 — a local
  copy in `static/vendor/three/`. No build step or npm needed.
- **Server:** Python 3.13, Flask 3.1, SQLite; waitress 3.0 for production mode.
- **Tests:** pytest for the server and in-browser tests for the front end.

```
FormaStudio/
├── app/                 Flask: pages, API, catalogue and pricing, orders, admin, migrations, schema
├── templates/           HTML templates (shop and admin)
├── static/
│   ├── css/styles.css
│   ├── js/core/         language, cart, API, catalogue, cards
│   ├── js/i18n/         dictionaries en.js and uk.js
│   ├── js/pages/        page logic
│   ├── js/viewer/       3D: viewer, product models, materials, studio (studio.js)
│   ├── models/          GLB models of Forma Corner and Forma One (~10 MB)
│   ├── assets/          Poly Haven textures and HDRI (CC0) + 512 px copies for phones
│   ├── img/             product previews, material swatches, home page images
│   └── vendor/three/    Three.js r170 + LICENSE
├── tests/               pytest; tests/browser/ — in-browser tests
├── scripts/             serve.py (run), dev_run.py (developer mode), asset download
├── tools/               server package builder, Blender scene archive, Blender scripts
├── docs/                asset licences, deployment, notes
├── manage.py            init-db, create-admin, set-password, list-admins, backup, restore, purge-orders, stats
├── wsgi.py              WSGI entry point
└── run.py               Flask development server
```

## Requirements

- Python **3.13** (tested on 3.13.17), Windows 10/11 or Linux / macOS.
- A modern browser with WebGL 2. Tested in Chromium-based browsers (Chrome, Edge) and on a real
  phone over the local network; Firefox and Safari were not tested separately.
- Internet access is only needed to install the Python packages. All site assets are in the
  repository.

## Installation

Windows, PowerShell, in the repository folder:

```powershell
py -3.13 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe manage.py init-db
```

Linux / macOS:

```bash
python3.13 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python manage.py init-db
```

`manage.py init-db` creates the initial database `instance/forma.sqlite3` with the catalogue
(18 products, 316 active options) and no orders or administrators. It is safe to run again: it
updates the catalogue, does not duplicate rows, does not delete orders and keeps admin edits. The
database path is set with `FORMA_DATABASE`.

## Running locally

```powershell
.venv\Scripts\python.exe scripts\serve.py
```

Open **http://127.0.0.1:8000/**. The waitress server listens on `127.0.0.1` only; debug mode and
auto-reload are off. Stop it with `Ctrl+C`. On Windows you can also double-click `start.bat`.

- **Another port:** `$env:FORMA_SERVE_PORT = "8001"` in PowerShell, `FORMA_SERVE_PORT=8001` in bash.
- **Viewing from a phone on the same Wi-Fi:** only on demand, with `scripts\serve.py --lan`.
  Details are in [QUICKSTART.md](QUICKSTART.md).
- **Flask development server:** `.venv\Scripts\python.exe run.py` → http://127.0.0.1:5001/.

### Admin dashboard

There is no public sign-up and no default password. An administrator is created by a command on
the machine that holds the database:

```powershell
.venv\Scripts\python.exe manage.py create-admin NAME
```

| Overview | Order | Product |
|---|---|---|
| ![Admin overview](docs/images/admin-overview.jpg) | ![Order page](docs/images/admin-order.jpg) | ![Product editing](docs/images/admin-product.jpg) |

The command asks for the password twice without echoing it (at least 12 characters, not
containing the user name). Then open **http://127.0.0.1:8000/admin/**.

- Change a password: `manage.py set-password NAME` (ends that administrator's open sessions).
- List administrators: `manage.py list-admins`.

**Admin security:**
- passwords are stored only as scrypt hashes;
- a CSRF token and a same-origin check on every POST;
- 5 failed sign-ins within 15 minutes lock the IP address and the user name for 15 minutes;
- the session cookie is `HttpOnly`, `SameSite=Strict` and limited to the `/admin` path;
- a session ends after 30 minutes of inactivity or 8 hours after sign-in;
- every change of prices, texts, visibility and statuses is written to the `admin_audit` table
  (time, author, what changed; never passwords).

Catalogue edits are stored as overrides on top of the seed catalogue. They apply right away to
the shop, the configurator, the cart and new orders. Placed orders keep their own names, options
and prices.

### Configuration (environment variables)

The admin session key is generated on first start and stored in a `secret_key` file next to the
database (`instance/`, outside Git). The app needs no other secrets and no `.env` file.

| Variable | Default | Purpose |
|---|---|---|
| `FORMA_DATABASE` | `instance/forma.sqlite3` | SQLite database path |
| `FORMA_CHECKOUT` | `test` | `test` — test checkout with a fictional buyer; `form` — full form (local use only) |
| `FORMA_NOINDEX` | `1` | `X-Robots-Tag: noindex` header and robots meta tag |
| `FORMA_DEV_TOOLS` | not set | `1` enables the developer routes `/dev/…` (tests, renders) |
| `FORMA_SERVE_PORT` | `8000` | port for `scripts/serve.py` |
| `FORMA_SECRET_KEY` | not set | admin session key (≥ 32 characters); without it the generated `secret_key` next to the database is used |
| `FORMA_SECURE_COOKIES` | not set | `1` behind HTTPS: the admin cookie is sent over HTTPS only |
| `FORMA_PROXY_HOPS` | not set | `1`–`3` behind a reverse proxy: number of trusted proxies for the client IP and scheme |

### Backup and restore

```powershell
.venv\Scripts\python.exe manage.py backup "..\backups\forma-backup.sqlite3"
.venv\Scripts\python.exe manage.py restore "..\backups\forma-backup.sqlite3"
```

`backup` works while the site is running, verifies the copy and never overwrites an existing
file. `restore` checks the copy's integrity first and keeps the current database as
`instance/forma.before-restore-<time>.sqlite3`; stop the server before restoring. A backup
contains everything, including administrator accounts (password hashes only), so keep it as
carefully as the database itself. After a restore, check the accounts with
`manage.py list-admins`; use `create-admin` or `set-password` if needed. Preparing a hosted
deployment is described in [docs/deploy.md](docs/deploy.md).

## Tests

Server:

```powershell
.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.venv\Scripts\python.exe -m pytest -q
```

Every test uses a temporary database. The tests cover:
- the catalogue and valid configurations, prices in whole cents;
- client price tampering, invalid and extreme values;
- transactional saving, a retry after a lost response, token conflicts, concurrent requests;
- database migrations, test checkout, noindex, developer routes off by default;
- an error log without personal data, and the backup / restore / purge commands;
- admin: sign-in and sign-out, protected routes, CSRF, the attempt limit, cookie flags, session
  expiry, password hashes, statuses and history, price and surcharge editing, hiding a product,
  placed orders keeping their data, the v8 → v9 migration, the create-admin / set-password
  commands.

The in-browser tests need the developer server:

```powershell
.venv\Scripts\python.exe scripts\dev_run.py
```

Then open:
- **http://127.0.0.1:5002/dev/tests/unit.html** — cart, formats, 3D framing (64 tests);
- **http://127.0.0.1:5002/dev/tests/room.html?devshot=1** — presentation mode and "View in my room"
  (35 tests, ~30 s; results at the bottom of the page).

### Switches for manual checks

Add to a page URL:
- `?simulate=no-webgl` — fallback image instead of 3D;
- `?simulate=viewer-error` or `?simulate=texture-error` — loading error with a "Try again" button;
- `?simulate=no-storage` — no `localStorage`;
- `?simulate=lost-response` on `/checkout` — the order is saved but the response is "lost";
- `?studio=off` — 3D without the studio surroundings (previous look);
- `?look=v11` — previous material look of the procedural models.

## How pricing works

- All amounts are whole US cents (`129900` = $1,299.00).
- Unit price = the model's base price + surcharges of the selected options.
- The rates are for demonstration: they were chosen by comparing similar furniture in US stores;
  sources are in [docs/pricing-research.md](docs/pricing-research.md).
- Taxes and delivery are not calculated.
- Saved orders do not change when the catalogue is updated.

## Assets and licences

The full list is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and
[docs/assets.md](docs/assets.md). In short:
- **Three.js** — MIT licence, its LICENSE file is kept;
- **fabric and wood textures and the HDRI** — Poly Haven, CC0;
- **3D models, procedural materials and previews** were made within this project;
- **the home page hero image** was made with AI, and the site says so.

A licence for the project's own code has not been chosen yet (see "Limitations").

## AI-assisted development

The project was built with an AI assistant (Claude, Anthropic) working as an agent. The assistant
wrote the code, tests and documentation from the author's brief, ran the tests and checked the
result in a browser. The author defined the scope, design and limits.

## Limitations of the demo

- **Not a shop:** no payments, customer accounts, delivery or stock management.
- **Orders are test orders:** stored only in the local SQLite database with a fictional buyer.
  They can be viewed and their statuses changed in the admin dashboard.
- **The admin dashboard is basic:**
  - a single permission level (all administrators are equal);
  - administrators are created only by a command on the server;
  - no e-mails, SMS or payments;
  - no file uploads and no 3D model editor.
- **The 3D models are stylised,** not photorealistic; on-screen colours are approximate.
  "Leather", stone and wood are visual finishes; no composition or materials are claimed.
- **Prices are for demonstration:** this is not a manufacturer's price list.
- **The first configurator visit** downloads 1–3 MB of textures (less on phones); Forma Corner and
  Forma One add 2.5–4.4 MB of GLB models.
- **"View in my room"** is an approximate visualisation with manual perspective adjustment, not a
  measurement.
- **True full-screen mode** depends on the browser; if it is not allowed, a full-window overlay is
  used.
- **Hosting is not set up** in this repository. A public server needs HTTPS, a persistent disk for
  SQLite and backups (see [docs/deploy.md](docs/deploy.md)).
- **No licence for the code** has been chosen yet. Without a LICENSE file the code may not be
  reused by default.
- **Some documents are in Ukrainian:** [QUICKSTART.md](QUICKSTART.md) and parts of `docs/`.
