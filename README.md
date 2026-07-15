# Pocket Journal

A dependency-free offline Progressive Web App for Android and desktop browsers.

## Features

- Markdown journal entries
- Markdown checklists (`- [ ]` and `- [x]`)
- Android keyboard voice dictation
- Image and audio attachments
- In-app microphone recording
- IndexedDB offline storage
- JSON backup/import including attachments
- Optional portable vault folder with ordinary Markdown and attachment files
- Installable PWA

## Run locally

A service worker and microphone access require a secure origin. Do not open `index.html` directly as a `file://` URL.

### On a computer

```bash
cd pocket-journal
python3 -m http.server 8080
```

Open `http://localhost:8080`.

### Put it on your Android phone

Simplest: deploy this folder to any static HTTPS host (GitHub Pages, Cloudflare Pages, Netlify, or your own HTTPS server), open it in Chrome, then choose **Add to Home screen / Install app**.

For local-network testing, serve it from your computer and use Chrome remote debugging or an HTTPS development server. Microphone recording generally will not work from a plain `http://192.168.x.x` address.

## Storage model

The app always saves to IndexedDB. Choose **Choose vault folder** to write the current entry as:

- `entries/YYYY-MM-DD-title-id.md`
- `attachments/entry-id/...`

Android/Chromium may require permission again after a restart. Use **Export backup** periodically because browser site-data deletion can remove IndexedDB.
