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
 *
 * Idempotent: the file is only (re)written when missing or its
 * content differs, so the dev watch loop (scripts/dev-server.js)
 * can re-run it on every restart without churning the file's
 * mtime into a node --watch restart loop.
 */
const fs = require('fs');
const path = require('path');

const target = path.join(__dirname, '..', 'app', 'server-dist', 'package.json');
const desired = '{"type": "commonjs"}\n';

fs.mkdirSync(path.dirname(target), { recursive: true });
const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
if (current !== desired) {
  fs.writeFileSync(target, desired);
}
