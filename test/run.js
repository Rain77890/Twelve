// `npm test`: builds the app against test/fake-firebase.js in a temp folder, then drives it in Electron.
// Never touches src/*.min.js, the installed app, a real account or the network.
//   npm test -- --fast      wait 5s instead of 65s after a restore
//   npm test -- --root DIR  test another copy of the source
//   npm test -- --no-verify  leave the proof-check server unset, as when the feature is off
//   npm test -- --only NAME [NAME...]  run just these suites from test/main.js, side by side
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');
const esbuild = require('esbuild');

const args = process.argv.slice(2);
const only = args.includes('--only') ? args.splice(args.indexOf('--only')).slice(1) : null; // keep --only last
const root = args.includes('--root') ? path.resolve(args[args.indexOf('--root') + 1]) : path.join(__dirname, '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'twelve-test-'));
const fake = path.join(__dirname, 'fake-firebase.js');
const src = (f) => path.join(root, 'src', f);

fs.mkdirSync(path.join(out, 'vendor'));
esbuild.buildSync({
  entryPoints: [path.join(root, 'firebase', 'firebase-entry.js')], bundle: true, format: 'iife', target: 'chrome120',
  outfile: path.join(out, 'vendor', 'firebase-auth.js'),
  alias: { 'firebase/app': fake, 'firebase/auth': fake, 'firebase/firestore': fake }
});
esbuild.buildSync({ entryPoints: [src('app.js')], minify: true, target: 'chrome120', outfile: path.join(out, 'app.min.js') });
esbuild.buildSync({ entryPoints: [src('styles.css')], minify: true, outfile: path.join(out, 'styles.min.css') });
fs.copyFileSync(src('index.html'), path.join(out, 'index.html'));
fs.writeFileSync(path.join(out, 'firebase-config.js'), `window.TWELVE_FIREBASE_CONFIG = { apiKey: 'test', projectId: 'test' };\nwindow.TWELVE_VERIFY_URL = '${args.includes('--no-verify') ? '' : 'https://verify.test/verify'}';\n`);

// Suites are independent, so run them as separate processes, each with its own copy and storage.
const groups = only ? only.map((name) => ['--only', name]) : [
  ['--only', 'restoreWithSync'],
  ['--only', 'restoreEdgeCases', 'stalledFrames', 'deadlineBanner', 'habitEditor'],
  ['--only', 'reflections', 'proofWording', 'longText'],
  ['--only', 'proofCheck'],
  ['--only', 'unsavedInput'],
  ['--only', 'deadlineRules', 'brokenFiles', 'shortcuts', 'longPrerequisite'],
  ['--only', 'deadlineTyping'],
  ['--only', 'smallFixes'],
  ['--only', 'monthRewards'],
  ['--only', 'cheerMessages', 'streaks'],
  ['--only', 'celebrationSync', 'rewardLooks']
].filter((g) => !(args.includes('--no-verify') && g.includes('proofCheck') && console.log('Skipping proofCheck: it tests the feature that --no-verify turns off.') === undefined));
Promise.all(groups.map((g, i) => new Promise((resolve) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twelve-test-'));
  fs.cpSync(out, dir, { recursive: true });
  const p = spawn(require('electron'), [path.join(__dirname, 'main.js'), dir, ...args, ...g]);
  let text = '';
  p.stdout.on('data', (d) => { text += d; });
  p.stderr.on('data', (d) => { if (/Error/.test(d)) text += d; });
  p.on('close', (code) => { console.log(`${text}Screenshots: ${path.join(dir, 'shots')}`); resolve(code === 0); });
}))).then((ok) => {
  fs.rmSync(out, { recursive: true, force: true });
  console.log(ok.every(Boolean) ? '\nALL PASSED' : '\nSOME CHECKS FAILED');
  process.exit(ok.every(Boolean) ? 0 : 1);
});
