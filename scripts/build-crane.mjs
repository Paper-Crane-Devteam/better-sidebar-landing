// Bundles the studio hero crane (studio/crane/main.js + three.js) into
// studio/crane.js, which prepare-deploy copies to /studio/crane.js.
import * as esbuild from 'esbuild';

const options = {
  entryPoints: [new URL('../studio/crane/main.js', import.meta.url).pathname],
  outfile: new URL('../studio/crane.js', import.meta.url).pathname,
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2020',
  legalComments: 'none',
  logLevel: 'info',
};

if (process.argv.includes('--watch')) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
