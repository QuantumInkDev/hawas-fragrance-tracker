<div align="center">

# Hawas هوس

**Every bottle in Rasasi’s Hawas line, drawn in its own glass color.<br>Fill the shelf as you collect them.**

### [Open the tracker →](https://hawas-tracker.vercel.app)

Free, no account. Your collection never leaves your browser.

<a href="https://hawas-tracker.vercel.app"><img src="docs/shelf.png" alt="A lit display case with 38 Hawas bottles. Owned bottles glow in color, the rest are clear outlines, and a few wear a gold wishlist heart." width="900"></a>

<sub>Screenshots show example data.</sub>

</div>

## What it does

- **A shelf that fills up.** Check a bottle off and it lights up in its real glass color.
- **A wishlist.** Tap the heart on the ones you want, then copy the list for anyone buying you a gift.
- **Your own photos.** Add a picture of your bottle. It stays on your device.
- **What you paid.** Keep dates, prices and notes, with totals that say when a price is missing.
- **What it smells like.** Each bottle has the community’s comparison, and a label for how solid that claim is.
- **New releases.** Open the tracker and it checks Rasasi’s official store, once a day at most.
- **Works offline.** Install it on your phone or computer like an app.

<table>
  <tr>
    <td width="68%" valign="top"><img src="docs/details.png" alt="An open record for Hawas Atlantis, with a photo slot, purchase date, prices, notes and its scent comparison."></td>
    <td width="32%" valign="top"><img src="docs/phone.png" alt="The same shelf on a phone, seven bottles to a row."></td>
  </tr>
</table>

## Your data stays yours

There’s no server, no account and no analytics. Your collection and photos are saved in your browser,
and a catalog refresh can’t change anything you entered.

The page contacts two other sites: `rasasistore.com` for new releases, and Google Fonts for its typefaces.
Neither is sent your collection.

> [!IMPORTANT]
> Browsers can delete saved data. Safari on iPhone and iPad does it after about seven days without a visit,
> unless you add the tracker to your Home Screen. Use **Export → Backup file** now and then. The tracker
> reminds you when it’s been a while.

## Run it yourself

You need Node 22.23.4 or newer.

```bash
git clone https://github.com/QuantumInkDev/hawas-fragrance-tracker.git
cd hawas-fragrance-tracker
npm install
npm run dev      # http://127.0.0.1:4321
```

| Command | What it does |
| --- | --- |
| `npm test` | Runs the test suite |
| `npm run build` | Type-checks, then builds the site into `dist/` |
| `npm run preview` | Serves the built site |

`dist/` is plain static files, so any host works. `vercel.json` has the security headers for Vercel. On another
host, copy its Content-Security-Policy across.

## How it’s built

[Astro](https://astro.build) and plain TypeScript, with no UI framework. The bottles are drawn in CSS, one shape tinted
38 ways. Astro is the only runtime dependency.

```
src/
├── pages/index.astro     the page
├── components/           shelf, totals, toolbar, table, dialogs
├── scripts/
│   ├── app.ts            rendering, autosave, sorting, import and export
│   └── ui/               shelf, bottle, photo field, toasts, form fields
├── lib/
│   ├── collection.ts     the saved collection: load, migrate, edit, undo
│   ├── photos.ts         bottle photos, kept in IndexedDB
│   ├── refresh.ts        merges new releases without touching your data
│   ├── catalog.ts        reads the official store’s product feed
│   └── backup.ts         JSON and CSV files, checked on the way in
└── data/
    ├── seed.ts           the 38 fragrances, with sources
    └── glass.ts          glass, cap and liquid colors
```

<details>
<summary><b>Export and import</b></summary>

<br>

| Export | Good for |
| --- | --- |
| Backup file (.json) | Everything, photos included. Restores on any device. |
| Spreadsheet (.csv) | Excel, Numbers or Google Sheets. Edit it and import it back. |
| Copy a list | Owned, wishlist or not owned, as plain text for a message. |

**Merge** updates matching fragrances and keeps the rest. **Replace** makes your collection match the file. Both can be undone.
A spreadsheet only changes the columns it has, so a sheet with just `Name` and `Price (USD)` updates prices and nothing else.

</details>

<details>
<summary><b>How catalog refreshes work</b></summary>

<br>

- The page reads the official Rasasi store’s public product feed when the last check was over 24 hours ago, or when you select **Refresh catalog**.
- It only writes catalog fields: description, source and whether the bottle is officially listed. Edit one of those yourself and it’s locked against later refreshes.
- Gift sets, travel sizes and body sprays are skipped. Fragrances you delete aren’t added back.
- Prices are never fetched or guessed. You enter them. Amazon links open a search or your saved listing, and Amazon is never scraped.

</details>

<details>
<summary><b>How your edits are kept safe</b></summary>

<br>

- Every edit saves on its own. If the browser refuses to save one, it’s rolled back and you’re told.
- Several tabs can be open at once. Each save reads the latest data first.
- Deleting a fragrance and importing a file both offer Undo.
- The saved format is versioned, and an old version is copied before it’s upgraded.
- Imported files go through the same checks as typed edits. Photos must be JPEG, PNG or WebP.

</details>

## Good to know

This is an unofficial fan project. It isn’t affiliated with or endorsed by Rasasi, and the names belong to their owners.
The scent comparisons are community opinions, not claims that one fragrance copies another.
