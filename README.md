# LANVEX Hosting — Server Configurator

A fully static, responsive Minecraft server hosting configurator styled after the LANVEX website. Customers build a server (plan, core, version, resources, domain, add-ons), get a shareable link, and an administrator reviews and validates the request on a separate page.

- Pure HTML5 + CSS3 + vanilla JavaScript (ES modules).
- No backend, database, build step, or runtime dependencies.
- All plans, prices, add-ons, domains and versions live in JSON files under `config/`.

---

## Project structure

```text
/
├── index.html                  # customer configurator
├── admin.html                  # administrator request inspector
├── config/
│   ├── settings.json           # hosting name, currency, resource limits, maintenance
│   ├── plans.json              # hosting plans
│   ├── addons.json             # optional add-ons
│   ├── domains.json            # server address options (free / paid / custom)
│   └── versions.json           # Minecraft versions and server cores
├── assets/
│   ├── css/                    # base.css, configurator.css, admin.css
│   └── js/
│       ├── core/               # data, validation, pricing, codec, format, clipboard, ui
│       ├── configurator/       # customer app
│       └── admin/              # administrator app
└── README.md
```

---

## Running locally

The configurator loads JSON via `fetch()`, so opening `index.html` with `file://` will not work. Serve the folder with any static file server, for example:

```bash
# Python
python -m http.server 14124

# or Node
npx serve .
```

Then open `http://localhost:14124/`.

---

## Deploying to GitHub Pages

The site is built with **Jekyll** and deployed by the included `.github/workflows/pages.yml` workflow. The workflow builds the site with `jekyll-build-pages`, runs the core tests, and publishes to GitHub Pages on every push to `main`.

1. Push this folder to a GitHub repository.
2. Go to **Settings → Pages**.
3. Under *Build and deployment*, choose **Source: GitHub Actions**.
4. Push to `main` (or run the workflow manually from the *Actions* tab). Your site is published at `https://<user>.github.io/<repo>/`.

The `_config.yml` file configures Jekyll. There is no `.nojekyll` file, so GitHub's Jekyll pipeline processes the site normally. All asset paths are relative, so the configurator works from the repository root or any subpath.

---

## Development

No build step or dependencies are required to run the site. A small dependency-free test suite (Node's built-in `node:test`) covers the share-link codec, configuration validation and price calculation:

```bash
npm test
```

Serve the site locally for manual testing:

```bash
npm run serve   # or: python -m http.server 14124
```

---

## Configuration

All hosting options are data-driven. Editing a JSON file and refreshing updates the configurator — no code changes needed.

### `settings.json`

| Key | Purpose |
| --- | --- |
| `hostingName` | Brand shown in the header, hero and summaries. |
| `currency` | `code`, `symbol`, `locale` used to format prices. |
| `billingPeriod` | Billing unit shown next to prices (e.g. `month`). |
| `maintenance.enabled` | When `true`, the configurator shows a maintenance notice. |
| `resources.ram` | Global RAM `min`, `max`, `step` and `pricePerExtraStep`. |
| `resources.customSelection` | When `false`, resources are fixed to the plan allocation. |
| `nickname` | Label, hint, and min/max length for the Minecraft nickname. |
| `subdomain` | Label, hint and max length for the server subdomain. |
| `terms` | `url` and `label` for the Terms of Service acceptance step. |
| `payment` | Payment provider link template (`enabled`, `provider`, `url`, `currency`, `amountInMinorUnits`, `note`, `message`). |
| `configurator` | Hero title and subtitle. |

> With the sample data, all prices are `0` placeholders. Change any `price` field to start charging.

### `plans.json`

Each plan has an `id`, `name`, `description`, `price`, `available`, `resources` (included RAM) and `limits` (maximum selectable RAM).

- The included resources are the minimum; customers can upgrade within `limits`.
- Set `available: false` to hide a plan from new orders.
- The `custom` plan lets customers build their own server from the global minimums up to the global maximums.

To add a plan, append an object with a unique `id`. To change prices, edit `price`. To remove a plan, delete it (or set `available: false`).

### `addons.json`

Add-ons have an `id`, `name`, `description`, `price` and `available`. Their price is added to the monthly total. Add, remove or re-price freely.

### `domains.json`

The domain step builds the server address as `<subdomain>.<baseDomain>`. The subdomain is a valid DNS label entered by the customer and is independent of the Minecraft nickname.

- `presets` is a list of domain options. `tier` is `free` or `paid`. Free presets must be priced `0`.
- `primaryFreeDomainId` points at the free preset used as the CNAME target for custom domains.
- `custom` controls the paid custom-domain option (`enabled`, `name`, `description`, `price`, `available`).

**Custom domains**: the customer enters a base domain (e.g. `example.com`). The configurator instructs them to create a CNAME record `<subdomain>.example.com` pointing to `<subdomain>.<primaryFreeDomain>`. Set `custom.price` to charge for this option.

### `versions.json`

- `minecraft` lists supported versions (`id`, `label`, `available`).
- `cores` lists server cores (`id`, `name`, `description`, `available`, `versions`). `versions` is the list of Minecraft version IDs that core supports.

Add a version to `minecraft` and include its `id` in the `versions` array of every core that supports it.

---

## How pricing works

The total is always recomputed from the current JSON files, never from the URL:

1. Plan base price.
2. Extra RAM above the plan's included allocation, priced per step (`pricePerExtraStep`).
3. Domain price (free presets are `0`; paid presets and custom use their configured price).
4. Sum of selected add-on prices.

A payment link is generated from the configured `payment` template (Revolut by default) with the computed total and a note identifying the request. Customers are told: **"Pay only after the admin approved your configuration."**

---

## Customer flow

1. Enter a Minecraft nickname and choose a plan.
2. Choose a server core.
3. Choose a compatible Minecraft version.
4. Configure RAM.
5. Choose a subdomain and server address (free, paid, or custom domain).
6. Select add-ons.
7. Review, then continue to the Terms of Service step.
8. Read and accept the Terms of Service, then **Generate configuration link**.

The completion screen shows the full summary, the admin review link, the customer link, the payment link, copy buttons, and instructions for sending the request to an administrator.

In-progress configurations are saved to `localStorage` on the customer's device, so a page reload or accidental navigation won't lose their work. The draft is only restored when no `#c=…` link is present, and it is cleared once a configuration is generated.

---

## Sharing system

A configuration is encoded into the URL fragment using Base64URL:

```text
https://<host>/<repo>/#c=<base64url-encoded-json>
```

Canonical payload:

```json
{
  "schema_version": 1,
  "nickname": "Steve",
  "subdomain": "steve",
  "plan": "standard",
  "core": "paper",
  "minecraft_version": "1.21.11",
  "resources": { "ram": 8 },
  "domain": { "kind": "preset", "id": "lanvex-free" },
  "addons": ["backup"],
  "tos_accepted": true
}
```

Rules:

- Prices are never stored in the link and are never trusted if present.
- Decoding is strict: unexpected fields, malformed JSON, wrong types and invalid values are rejected.
- Everything is re-validated against the current catalog (plans, cores, versions, domains, add-ons).
- `subdomain` and `tos_accepted` are optional for backwards compatibility; older links without a subdomain still validate when the nickname forms a valid DNS label (the legacy subdomain falls back to the nickname-derived label).
- The customer completion screen provides a separate **admin review link** (`admin.html#c=…`) so the administrator can open the request directly.
- A valid link reopens the customer configurator with all selections restored; the administrator page interprets the same link.
- The configurator does not write `#c=…` or anchor hashes into the browser address bar; links are generated for copying/sharing instead, and in-page anchor clicks scroll without changing the URL.
- `index.html` includes Open Graph and Twitter Card meta tags so links render rich previews in Discord, WhatsApp, Telegram and other messengers.
- The completion screen offers share buttons for WhatsApp, Telegram, Discord (copy), Email and the native share sheet when available.

---

## Administrator interface

Open `admin.html` directly (it is intentionally not linked from the customer pages):

```text
https://<user>.github.io/<repo>/admin.html#c=<encoded-config>
```

The administrator page:

- Automatically reads and decodes the `#c=…` fragment (or you can paste a link).
- Shows validation status — **valid**, **outdated**, or **invalid** — with field-specific messages.
- Displays the nickname, subdomain, plan, core, version, RAM, domain, add-ons, Terms acceptance, price breakdown and total.
- Provides **Copy configuration as JSON**, **Copy readable summary**, **Copy payment link**, and **Open in configurator**.

This page is a manual processing tool. It performs no provisioning or payments. It is not an access-control boundary: anyone with a valid `admin.html#c=…` link can inspect that configuration, which is by design.

---

## Security and maintenance notes

- All dynamic values are rendered through safe DOM APIs (no `innerHTML` with user/URL data).
- The admin interface trusts only the catalog for prices and validity.
- To take the configurator offline temporarily, set `maintenance.enabled: true` in `settings.json`.
- Branding images are loaded from the LANVEX asset host; a gradient fallback renders if they fail to load.
