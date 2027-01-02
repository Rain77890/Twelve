// Bundled by `npm run bundle` into src/vendor/firebase-auth.js (no CDN needed at runtime).
import { initializeApp } from 'firebase/app';
import {
  initializeAuth,
  indexedDBLocalPersistence,
  browserSessionPersistence,
  setPersistence,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  onAuthStateChanged,
  signOut,
  reload,
  deleteUser,
  reauthenticateWithCredential,
  EmailAuthProvider
} from 'firebase/auth';
import {
  initializeFirestore,
  collection,
  doc,
  getDocsFromServer,
  setDoc,
  onSnapshot
} from 'firebase/firestore';

let _app = null;

// Lightweight Firestore wrapper used by the cloud-sync engine in app.js.
window.TwelveDB = {
  _fs: null,
  ready() { return !!_app; },
  db() {
    if (!_app) return null;
    if (!this._fs) {
      // long-polling auto-detect keeps Firestore working behind strict proxies / CSP
      this._fs = initializeFirestore(_app, { ignoreUndefinedProperties: true, experimentalAutoDetectLongPolling: true });
    }
    return this._fs;
  },
  // path: array like ['users', uid, 'goals']
  coll(path) { return collection(this.db(), path[0], ...path.slice(1)); },
  docRef(path) { return doc(this.db(), path[0], ...path.slice(1)); },
  // From the server, never the offline cache: an empty cache would look like an empty cloud.
  async getAll(path) { const snap = await getDocsFromServer(this.coll(path)); const out = []; snap.forEach((d) => out.push({ id: d.id, ...d.data() })); return out; },
  // Replaces the whole document. Merging would leave `deleted: true` on a restored record, and
  // un-ticked days in a habit's log. Callers always pass the full record.
  set(path, data) { return setDoc(this.docRef(path), data); },
  watch(path, cb) { return onSnapshot(this.coll(path), (snap) => { const out = []; snap.forEach((d) => out.push({ id: d.id, ...d.data() })); cb(out); }, (err) => cb(null, err)); }
};

window.TwelveAuth = {
  init(config) {
    const app = initializeApp(config);
    _app = app;
    // initializeAuth (not getAuth) avoids loading popup/redirect helpers, which don't work on file://
    return initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserSessionPersistence] });
  },
  indexedDBLocalPersistence,
  browserSessionPersistence,
  setPersistence,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  onAuthStateChanged,
  signOut,
  reload,
  deleteUser,
  reauthenticateWithCredential,
  EmailAuthProvider
};
