import { copyFile, mkdir, writeFile } from 'node:fs/promises';

const configuredUrl = process.env.EXPENSE_API_URL?.trim();
if (process.env.VERCEL_ENV === 'production' && !configuredUrl) {
  throw new Error('Set EXPENSE_API_URL to the laptop tunnel HTTPS URL followed by /api.');
}

let publicApiUrl = '';
if (configuredUrl) {
  const url = new URL(configuredUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/^\/api\/?$/.test(url.pathname)) {
    throw new Error('EXPENSE_API_URL must be an HTTPS URL ending in /api, with no credentials or query string.');
  }
  publicApiUrl = `${url.origin}/api`;
}

const dist = new URL('./dist/', import.meta.url);
await mkdir(dist, { recursive: true });
await mkdir(new URL('icons/', dist), { recursive: true });
await Promise.all([
  'index.html', 'app.js', 'styles.css', 'favicon.svg', 'manifest.webmanifest', 'sw.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'
].map(name => copyFile(new URL(name, import.meta.url), new URL(name, dist))));
await writeFile(new URL('api-config.js', dist), `export const publicApiUrl = ${JSON.stringify(publicApiUrl)};\n`);
