// dspace-iplweb: what the SSR server needs as an ES module
// (dist/server/server.mjs, built by the application builder). Imported first
// by server.ts (esbuild/convert.js).
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const g = globalThis as Record<string, any>;

// The CommonJS globals __dirname and __filename do not exist in an ES module.
// Some bundled CommonJS dependencies of server.ts read them (pem does when it
// loads), so the server would crash at start.
g.__filename ??= fileURLToPath(import.meta.url);
g.__dirname ??= dirname(g.__filename as string);

// Lazy chunks are loaded with native import(), which Zone.js does not track:
// Angular could finish a server-side render while one is still loading and
// leave that part of the page empty. esbuild/zone-imports.js wraps every
// import("./chunk-*.mjs") of the build in this function, which keeps a
// Zone.js macrotask pending until the module is there and hands the result on
// through a zone-aware promise (so the code waiting for it runs before Angular
// can count the page as stable).
g.__iplwebZoneImport ??= <T>(loading: Promise<T>): Promise<T> => {
  const Zone = g.Zone;
  if (!Zone) {
    return loading;
  }
  let finish: () => void = () => undefined;
  Zone.current.scheduleMacroTask(
    'iplweb.dynamicImport',
    () => undefined,
    undefined,
    (t: { invoke: () => void }) => {
      finish = () => t.invoke();
    },
    () => undefined,
  );
  // The global Promise is Zone.js's own at this point (zone.js/node is loaded).
  return new Promise<T>((resolve, reject) => {
    loading.then(
      (module) => {
        resolve(module);
        finish();
      },
      (error) => {
        reject(error);
        finish();
      },
    );
  });
};
