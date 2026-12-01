import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import './prepare-android-web.mjs';

const webDir = fileURLToPath(new URL('../android-web/', import.meta.url));
const htmlPath = join(webDir, 'index.html');
let html = readFileSync(htmlPath, 'utf8');
function replaceRequired(source, search, replacement) {
  if (!(typeof search === 'string' ? source.includes(search) : search.test(source))) throw new Error(`iOS staging could not find: ${search}`);
  return source.replace(search, replacement);
}
// Keep the installed game at its initial scale.
html = replaceRequired(html,
  'width=device-width, initial-scale=1, viewport-fit=cover',
  'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
// The native shell is already installed and provides its own offline assets.
html = replaceRequired(html, 'if (appleMobile && !standalone) return;', 'if (false && appleMobile && !standalone) return;');
html = replaceRequired(html, 'if (appleMobile && standalone) {', 'if (false && appleMobile && standalone) {');
html = replaceRequired(html, "'ai-clue.js?v=1.4.4', ", '');
html = replaceRequired(html, "if ('serviceWorker' in navigator) {", "if (false && 'serviceWorker' in navigator) {");
html = replaceRequired(html, "document.getElementById('pwa-version').textContent = `PWA v${pwaVersion}`;", "document.getElementById('pwa-version').hidden = true;");
writeFileSync(htmlPath, html);
const scriptPath = join(webDir, 'script.js');
const script = replaceRequired(readFileSync(scriptPath, 'utf8'), /const AI_CLUES_AVAILABLE = window\.LOTERIA_ENABLE_AI === true\s*\|\| new URLSearchParams\(window\.location\.search\)\.get\('ai'\) === 'dev';/, 'const AI_CLUES_AVAILABLE = false;');
rmSync(join(webDir, 'ai-clue.js'));

// Suppress the game’s text and image actions while keeping tap and scroll events.
const stylePath = join(webDir, 'styles.css');
writeFileSync(stylePath, readFileSync(stylePath, 'utf8') + `
body {
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
}

img {
  -webkit-user-drag: none;
}
`);
writeFileSync(scriptPath, script + `
document.addEventListener('contextmenu', event => event.preventDefault());
`);
