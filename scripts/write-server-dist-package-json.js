/**
 * Writes app/server-dist/package.json after every server build.
 *
 * Why: tsc emits CommonJS into app/server-dist/** (spec #14 Q8),
 * but the nearest package.json above the artifact tree is
 * app/package.json, which is `"type": "module"` — Node would
 * reject the compiled require()/exports as ES modules. This
 * marker pins the artifact tree to CommonJS. It is regenerated
 * by `npm run build:server` (and therefore by test/build/dev
 * entry points); never edit or commit the generated file.
 */
const fs = require('fs');
const path = require('path');

const target = path.join(__dirname, '..', 'app', 'server-dist', 'package.json');

fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, '{"type": "commonjs"}\n');
