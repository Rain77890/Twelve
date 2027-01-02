// Firebase web app config (Firebase console → Project settings → General → Your apps → Web app).
// These values identify the project; they are not secrets (access is controlled by Firebase Auth).
window.TWELVE_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBFLCOBI4G7aHQBJPutPxKjiNkGtijYuY8',
  authDomain: 'twelve-a4af7.firebaseapp.com',
  projectId: 'twelve-a4af7',
  storageBucket: 'twelve-a4af7.firebasestorage.app',
  messagingSenderId: '864238838444',
  appId: '1:864238838444:web:fc92990c41261371173509'
};

// Address of the proof-check server (worker/), e.g. 'https://twelve-verify.<name>.workers.dev/verify'.
// Empty = the feature is off and hidden. Also add its origin to connect-src in index.html.
window.TWELVE_VERIFY_URL = '';
