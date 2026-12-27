# Save to PDF

Desktop-only MorphX plugin. It is **not** pre-installed and is **not** bundled into the Electron app or the browser extensions.

## Install

1. From the repo: `cd desktop && npm run package-plugins`
2. Open MorphX Desktop, open the **☰** menu, then **Plugins**.
3. Choose **Install Plugin…** and pick `plugins/save-pdf` or `desktop/dist-plugins/morphx-plugin-save-pdf-1.0.0.zip`.
4. Open a post in Read, or use the card menu in Watch or Mosaic, and click **Save PDF**.

Saves go to `Downloads/MorphX PDFs`. Each file includes the post text, author, timestamp when available, the source link, and post images when MorphX can fetch them.
