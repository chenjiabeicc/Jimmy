import { build } from 'esbuild';
await build({entryPoints:['server/server.ts'],bundle:true,platform:'node',format:'esm',target:'node22',outfile:'dist/server.mjs',sourcemap:false,banner:{js:"import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"}});
