// Stand-in for firebase/app, firebase/auth and firebase/firestore, used only by `npm test`.
// The app's own firebase-entry.js is bundled against this, so the real TwelveDB wrapper is what
// gets tested. Data lives in the test's main process (window.__cloud), never on the network.
//
// The behaviours that matter for sync are copied from the real SDK:
//   - setDoc REPLACES the document unless { merge: true }, which deep-merges maps
//   - offline: getDocs returns an empty cache, getDocsFromServer rejects, writes wait
const cloud = window.__cloud;

export const initializeApp = (config) => ({ config });

/* ---- auth ---- */
const user = {
  uid: 'test-uid', email: 'test@example.com', displayName: 'Test User', emailVerified: true,
  getIdToken: async () => 'test-token'
};
export const initializeAuth = () => ({ currentUser: user });
export const indexedDBLocalPersistence = {};
export const browserSessionPersistence = {};
export const setPersistence = async () => {};
export const createUserWithEmailAndPassword = async () => ({ user });
export const signInWithEmailAndPassword = async () => ({ user });
export const sendEmailVerification = async () => {};
export const sendPasswordResetEmail = async () => {};
export const updateProfile = async () => {};
export const onAuthStateChanged = (_auth, cb) => { setTimeout(() => cb(user), 0); return () => {}; };
export const signOut = async () => {};
export const reload = async () => {};
export const deleteUser = async () => {};
export const reauthenticateWithCredential = async () => {};
export const EmailAuthProvider = { credential: () => ({}) };

/* ---- firestore ---- */
export const initializeFirestore = () => ({});
export const collection = (_db, ...segs) => segs.join('/');
export const doc = (_db, ...segs) => segs.join('/');
const snap = (docs) => ({ forEach: (fn) => docs.forEach((d) => fn({ id: d.id, data: () => d.data })) });
export const getDocs = async (path) => snap(await cloud.isOffline() ? [] : await cloud.list(path));
export const getDocsFromServer = async (path) => {
  if (await cloud.isOffline()) throw Object.assign(new Error('client is offline'), { code: 'unavailable' });
  return snap(await cloud.list(path));
};
export const setDoc = (path, data, opts) => cloud.set(path, JSON.parse(JSON.stringify(data)), !!(opts && opts.merge));
export const onSnapshot = (path, cb) => {
  let live = true;
  const send = async () => {
    if (await cloud.isOffline()) return;
    const docs = await cloud.list(path);
    if (live) cb(snap(docs));
  };
  const off = cloud.onChange((changed) => { if (changed === path) send(); });
  send();
  return () => { live = false; off(); };
};
