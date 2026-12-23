import { copyFile, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const output = new URL('./public/', import.meta.url);
const files = [
    'index.html', 'admin.html', 'resources/index.html', 'resources.md',
    'assets/favicon.svg', 'assets/logo.svg', 'assets/maoya.css',
    'assets/maoya.js', 'assets/maoya.svg', 'assets/neu.css'
];

// Never publish the repo root, build artifacts or local settings.
await rm(output, { recursive: true, force: true });
for (const name of files) {
    const dest = new URL(name, output);
    await mkdir(new URL('.', dest), { recursive: true });
    await copyFile(new URL(name, root), dest);
}
console.log('Staged', files.length, 'files in', fileURLToPath(output));
