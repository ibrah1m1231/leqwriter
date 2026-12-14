// Loads the repo's .env (if there is one) before anything reads process.env. Import this FIRST in entry points.
// Real environment variables win over the file. Render has no .env file, so there this does nothing.
// The tests never import it, so a local .env (with real keys or a real DATABASE_URL) can't leak into them.
import { fileURLToPath } from 'node:url';

try {
  process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}
