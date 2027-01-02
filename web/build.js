// `npm run web`: builds the website into web-dist/ from the same src/ the Windows app uses.
//   node web/build.js --fake --out DIR   for web/test.js: a stand-in for Firebase, and another folder
const fs = require('fs'), path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..'), args = process.argv.slice(2);
const out = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) : path.join(root, 'web-dist');
const at = (...p) => path.join(root, ...p), to = (...p) => path.join(out, ...p);
const fake = at('test', 'fake-firebase.js');
const common = { minify: true, legalComments: 'none', target: ['chrome120', 'safari16.4', 'firefox121'], logLevel: 'warning' };

fs.mkdirSync(to('vendor'), { recursive: true });
esbuild.buildSync({
  ...common, entryPoints: [at('firebase', 'firebase-entry.js')], bundle: true, format: 'iife', outfile: to('vendor', 'firebase-auth.js'),
  alias: args.includes('--fake') ? { 'firebase/app': fake, 'firebase/auth': fake, 'firebase/firestore': fake } : {}
});
esbuild.buildSync({ ...common, entryPoints: [at('web', 'bridge.js')], bundle: true, format: 'iife', outfile: to('bridge.min.js') });
esbuild.buildSync({ ...common, entryPoints: [at('src', 'app.js')], outfile: to('app.min.js') });
fs.writeFileSync(to('styles.min.css'), esbuild.transformSync(
  fs.readFileSync(at('src', 'styles.css'), 'utf8') + '\n' + fs.readFileSync(at('web', 'web.css'), 'utf8'),
  { loader: 'css', minify: true, target: common.target }
).code);
fs.copyFileSync(at('src', 'firebase-config.js'), to('firebase-config.js'));
fs.copyFileSync(at('web', 'manifest.webmanifest'), to('manifest.webmanifest'));
fs.copyFileSync(at('build', 'icon.png'), to('icon.png'));

// The page is the app's own, except that bridge.js loads the other scripts.
let page = fs.readFileSync(at('src', 'index.html'), 'utf8');
const swap = (from, text) => { if (!from.test(page)) throw new Error(`src/index.html changed: ${from} not found`); page = page.replace(from, () => text); };
swap(/<script src="firebase-config\.js">[\s\S]*<script src="app\.min\.js"><\/script>/, '<script src="bridge.min.js"></script>\n  <noscript>Twelve needs JavaScript to run.</noscript>');
swap(/initial-scale=1"/, 'initial-scale=1, viewport-fit=cover"');
swap(/<title>Twelve<\/title>/, `<title>Twelve</title>
  <meta name="description" content="Plan your year month by month, and finish what you planned.">
  <meta name="theme-color" content="#0b0c10">
  <link rel="icon" href="icon.png">
  <link rel="apple-touch-icon" href="icon.png">
  <link rel="manifest" href="manifest.webmanifest">`);
fs.writeFileSync(to('index.html'), page);
console.log(`Website built in ${out}`);
