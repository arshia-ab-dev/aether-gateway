import esbuild from 'esbuild';
import { minify } from 'html-minifier-terser';
import fs from 'fs';

// Smart plugin for minifying HTML files during build.
const minifyHtmlPlugin = {
  name: 'minify-html',
  setup(build) {
    build.onLoad({ filter: /\.html$/ }, async (args) => {
      const rawHtml = await fs.promises.readFile(args.path, 'utf8');
      const minified = await minify(rawHtml, {
        collapseWhitespace: true,
        removeComments: true,
        minifyCSS: true, // Minify inline HTML styles
        minifyJS: true,  // Minify inline HTML scripts
        removeAttributeQuotes: false,
        ignoreCustomFragments: [/\{\{[\s\S]*?\}\}/] // Prevent template variables from being altered
      });
      return { contents: minified, loader: 'text' };
    });
  },
};

await esbuild.build({
  entryPoints: ['src/index.js'],
  bundle: true,
  outfile: 'dist/worker.js',
  format: 'esm',
  external: ['cloudflare:*'],
  plugins: [minifyHtmlPlugin],
  minify: true, // Minify JavaScript output
  sourcemap: false,
});

console.log("⚡ Build and Auto-Minification completed successfully!");