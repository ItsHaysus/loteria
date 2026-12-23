import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const webDir = join(projectRoot, 'android-web');
const assetsDir = join(projectRoot, 'android-assets');

const webFiles = [
  'index.html',
  'styles.css',
  'script.js',
  'ai-clue.js',
  'voice-pause.js',
  'service-worker.js',
  'manifest.webmanifest',
];
const webDirectories = ['Cards', 'audio', 'Background', 'icons'];

rmSync(webDir, { recursive: true, force: true });
rmSync(assetsDir, { recursive: true, force: true });
mkdirSync(webDir, { recursive: true });
mkdirSync(assetsDir, { recursive: true });

for (const file of webFiles) {
  cpSync(join(projectRoot, file), join(webDir, file));
}

const htmlPath = join(webDir, 'index.html');
const html = readFileSync(htmlPath, 'utf8');
// Remove web-only links, support controls, and Analytics consent UI.
writeFileSync(htmlPath, html
  .replace(/<section id="site-intro"[\s\S]*?<\/section>\n\s*/, '')
  .replace(/<meta name="google-adsense-account"[^>]*>\n\s*/, '')
  .replace(/<script src="google-analytics\.js\?v=[\d.]+" defer><\/script>\n\s*/, '')
  .replace(/<section class="settings-panel" id="privacy-settings"[\s\S]*?<\/section>\n\s*/, '')
  .replace(/<aside class="analytics-notice"[\s\S]*?<\/aside>\n\s*/, '')
  .replace(/<a id="game-guide-link"[^>]*>[^<]*<\/a>\n\s*/, '')
  .replace(/<button id="btn-support"[^>]*>[^<]*<\/button>\n\s*/, '')
  .replace(/<main id="support-screen"[\s\S]*?<\/main>\n\s*/, '')
  .replace(/'support\.js\?v=[\d.]+', /, ''));
const workerPath = join(webDir, 'service-worker.js');
const worker = readFileSync(workerPath, 'utf8');
writeFileSync(workerPath, worker
  .replace("  './guia.html',\n", '')
  .replace("  './privacy.html',\n", '')
  .replace(/^  '\.\/google-analytics\.js\?v=[\d.]+',\n/m, '')
  .replace(/^  '\.\/(guide-ads|support)\.js\?v=[\d.]+',\n/gm, ''));

for (const directory of webDirectories) {
  cpSync(join(projectRoot, directory), join(webDir, directory), { recursive: true });
}

cpSync(join(projectRoot, 'icons/loteria-icon.svg'), join(assetsDir, 'icon.svg'));
