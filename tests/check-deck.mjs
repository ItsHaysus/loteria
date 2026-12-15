import { readFile, readdir, stat } from 'node:fs/promises';

const deck = JSON.parse(await readFile(new URL('../Cards/cards.json', import.meta.url), 'utf8'));
if (!Array.isArray(deck) || deck.length === 0 || new Set(deck).size !== deck.length) {
  throw new Error('cards.json must list unique card filenames');
}

const assets = ['audio/start.mp3'];
const artworkDirectories = ['Cards', 'Cards/accessible', 'Cards/narda-ai', 'Cards/classic-animation'];
const cardClips = [];
for (const file of deck) {
  if (typeof file !== 'string' || !/^[^/\\]+\.webp$/.test(file)) {
    throw new Error(`Invalid card filename: ${file}`);
  }
  const name = file.slice(0, -5);
  const clip = `${name}.mp3`;
  cardClips.push(clip);
  assets.push(...artworkDirectories.map(directory => `${directory}/${file}`),
    `Cards/dibujado-a-mano/${name}.jpg`, `audio/${clip}`);
}

const approved = JSON.parse(await readFile(new URL('../audio/callers.json', import.meta.url), 'utf8'));
const callerOptions = new Set(['adult-woman', 'girl', 'boy']);
if (!Array.isArray(approved) || new Set(approved).size !== approved.length
  || approved.some(caller => !callerOptions.has(caller))) {
  throw new Error('audio/callers.json must list unique approved caller IDs');
}

const packClips = ['preview.mp3', ...cardClips];
for (const caller of approved) {
  const pack = `audio/callers/${caller}`;
  const files = await readdir(new URL(`../${pack}/`, import.meta.url)).catch(() => []);
  if (files.some(file => file.endsWith('.mp3') && !packClips.includes(file))) {
    throw new Error(`Unmapped caller clip in ${pack}`);
  }
  assets.push(`${pack}/provenance.json`, ...packClips.map(clip => `${pack}/${clip}`));
}

const missing = [];
for (const asset of assets) {
  const url = new URL(`../${asset.split('/').map(encodeURIComponent).join('/')}`, import.meta.url);
  const info = await stat(url).catch(() => null);
  if (!info?.isFile() || info.size === 0) missing.push(asset);
}
if (missing.length) throw new Error(`Missing or empty deck assets:\n${missing.join('\n')}`);

console.log(`Validated ${deck.length} cards in each artwork set, ${deck.length + 1} original clips, and ${approved.length} approved voice packs.`);
