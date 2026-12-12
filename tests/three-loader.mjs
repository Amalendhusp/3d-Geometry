// Node resolve hook for the tests: the bare "three" and "three/addons/"
// imports, mapped as index.html's import map does.
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export async function resolve(spec, ctx, next) {
  if (spec === 'three') return { url: pathToFileURL(path.join(root, 'vendor/three/three.module.js')).href, shortCircuit: true };
  if (spec.startsWith('three/addons/')) return { url: pathToFileURL(path.join(root, 'vendor/three/jsm', spec.slice(13))).href, shortCircuit: true };
  return next(spec, ctx);
}
