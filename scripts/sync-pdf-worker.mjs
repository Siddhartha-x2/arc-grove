import { copyFileSync } from 'node:fs';
// Keep the browser worker and PDF library on the same installed version.
copyFileSync(
  'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
  'public/pdf.worker.min.mjs',
);
copyFileSync('node_modules/pdfjs-dist/LICENSE', 'public/pdfjs-LICENSE.txt');
