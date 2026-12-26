// Rassemble les fichiers du site dans bureau/app avant l'empaquetage.
const { cpSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const but = join(__dirname, 'app');
rmSync(but, { recursive: true, force: true });
for (const f of ['index.html', 'manifest.webmanifest', 'icone.svg', 'src', 'vendor', 'donnees']) cpSync(join(__dirname, '..', f), join(but, f), { recursive: true });
