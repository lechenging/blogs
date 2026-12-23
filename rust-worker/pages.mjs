import { cp, copyFile, mkdir, rm, writeFile } from 'node:fs/promises';

// Pages advanced mode: deploy this directory, never the Workers preview config.
const output = new URL('./target/pages/', import.meta.url);
const worker = new URL('_worker.js/', output);
await rm(output, { recursive: true, force: true });
await cp(new URL('./public/', import.meta.url), output, { recursive: true });
await mkdir(new URL('pkg/', worker), { recursive: true });
for (const file of ['worker.mjs', 'bindings.mjs', 'pkg/blog.js', 'pkg/blog_bg.wasm']) {
    await copyFile(new URL(file, import.meta.url), new URL(file === 'worker.mjs' ? 'index.js' : file, worker));
}
await writeFile(new URL('_routes.json', output), JSON.stringify({
    version: 1, include: ['/api/*'], exclude: []
}), 'utf8');
console.log('Pages bundle ready:', output.pathname);
