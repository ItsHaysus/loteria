import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const destination = process.argv[2];
const gameplay = process.argv.includes('--gameplay');
if (!destination) {
  throw new Error('Usage: node scripts/build-pwa-keyword-test.mjs <output-directory>');
}

const testDir = new URL('../tests/pwa-keyword/', import.meta.url);
const revision = 'b55eae785857eba4af1e24b200104354be23a975';
const modelURL = `https://huggingface.co/jguerrisi/sherpa-onnx-kws-zipformer-es-3M-2026-08-08/resolve/${revision}/`;
const modelFiles = [
  ['encoder.onnx', 'encoder-epoch-20-avg-2-chunk-16-left-64.int8.onnx'],
  ['decoder.onnx', 'decoder-epoch-20-avg-2-chunk-16-left-64.onnx'],
  ['joiner.onnx', 'joiner-epoch-20-avg-2-chunk-16-left-64.onnx'],
  ['tokens.txt', 'tokens.txt'],
];
const require = createRequire(import.meta.url);

const parts = await Promise.all(modelFiles.map(async ([, upstream]) => {
  const response = await fetch(new URL(upstream, modelURL), { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`Could not download ${upstream} (HTTP ${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}));

let offset = 0;
const files = modelFiles.map(([filename], i) => {
  const start = offset;
  offset += parts[i].length;
  return { filename, start, end: offset };
});

await mkdir(join(destination, 'prebuilt'), { recursive: true });
await Promise.all([
  writeFile(join(destination, 'model.data'), Buffer.concat(parts)),
  writeFile(join(destination, 'model.json'), JSON.stringify({ files, remote_package_size: offset })),
  copyFile(require.resolve('@sherpaw/kws/module.wasm'), join(destination, 'prebuilt', 'kws.wasm')),
  ...(gameplay ? [] : [copyFile(new URL('index.html', testDir), join(destination, 'index.html'))]),
  copyFile(new URL('capture.js', testDir), join(destination, 'capture.js')),
  build({
    entryPoints: {
      ...(gameplay
        ? { engine: require.resolve('@sherpaw/kws') }
        : { test: fileURLToPath(new URL('test.mjs', testDir)) }),
      'detector-worker': require.resolve('@sherpaw/kws/worker'),
    },
    outdir: destination,
    bundle: true,
    format: 'esm',
    external: ['node:module'],

  }),
]);

console.log(`Browser keyword assets built in ${destination}`);
