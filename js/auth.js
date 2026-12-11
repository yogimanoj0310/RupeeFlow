/**
 * Firebase initialization, Authentication (Email and Google), and Cloud Firestore.
 */
import { initializeApp } from 'firebase/app';
import {
  browserSessionPersistence,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  initializeAuth,
  signOut as firebaseSignOut,
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile
} from 'firebase/auth';
import {
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || '').trim(),
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '').trim(),
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID || '').trim(),
  storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '').trim(),
  messagingSenderId: (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '').trim(),
  appId: (import.meta.env.VITE_FIREBASE_APP_ID || '').trim()
};

const DATABASE_ID = (import.meta.env.VITE_FIREBASE_DATABASE_ID || '(default)').trim();

let app = null;
let auth = null;
let db = null;
let adminApp = null;
let adminAuth = null;
let adminDb = null;

/** Check whether Firebase Web SDK env vars are configured. */
export function isFirebaseConfigured() {
  return Boolean(
    firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId
  );
}

function ensureInit() {
  if (!isFirebaseConfigured()) return false;
  if (!app) {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    const cacheOpts = {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    };
    db = DATABASE_ID && DATABASE_ID !== '(default)'
      ? initializeFirestore(app, cacheOpts, DATABASE_ID)
      : initializeFirestore(app, cacheOpts);
  }
  return true;
}

export function getFirebaseAuth() {
  return ensureInit() ? auth : null;
}

export function getDb() {
  return ensureInit() ? db : null;
}

function ensureAdminInit() {
  if (!isFirebaseConfigured()) return false;
  if (!adminApp) {
    adminApp = initializeApp(firebaseConfig, 'rupeeflow-admin');
    adminAuth = initializeAuth(adminApp, {
      persistence: browserSessionPersistence,
      popupRedirectResolver: browserPopupRedirectResolver
    });
    const cacheOpts = { localCache: memoryLocalCache() };
    adminDb = DATABASE_ID && DATABASE_ID !== '(default)'
      ? initializeFirestore(adminApp, cacheOpts, DATABASE_ID)
      : initializeFirestore(adminApp, cacheOpts);
  }
  return true;
}

export function getAdminDb() {
  return ensureAdminInit() ? adminDb : null;
}

function friendlyAuthError(err) {
  const code = err?.code || '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return new Error('Incorrect email or password.');
  }
  if (code === 'auth/email-already-in-use') {
    return new Error('An account with this email already exists.');
  }
  if (code === 'auth/weak-password') {
    return new Error('Password must be at least 6 characters.');
  }
  if (code === 'auth/too-many-requests') {
    return new Error('Too many sign-in attempts. Please wait a moment before trying again.');
  }
  if (code === 'auth/operation-not-allowed') {
    const raw = err?.message || '';
    return new Error(`Sign-in provider disabled on project "${firebaseConfig.projectId}" (${code}: ${raw}). Check Authentication > Sign-in method.`);
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error(`Add "${window.location.hostname}" to Authorized Domains in Firebase Authentication settings.`);
  }
  if (code === 'auth/popup-closed-by-user') {
    return new Error('Google sign-in popup was closed before completing.');
  }
  if (code === 'auth/popup-blocked') {
    return new Error('Google sign-in popup was blocked by your browser. Allow popups for this site and try again.');
  }
  if (code === 'auth/cancelled-popup-request') {
    return new Error('Another sign-in popup is already open. Finish or close it before trying again.');
  }
  if (code === 'auth/network-request-failed') {
    return new Error('Network error during sign-in. Check your connection and try again.');
  }
  const msg = err?.message || 'Authentication failed.';
  return new Error(code && !msg.includes(code) ? `${msg} (${code})` : msg);
}

/** Observe auth state changes; returns unsubscribe function. */
export function onAuthChange(callback) {
  const a = getFirebaseAuth();
  if (!a) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(a, (user) => callback(user));
}

export function onAdminAuthChange(callback) {
  if (!ensureAdminInit()) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(adminAuth, (user) => callback(user));
}

export async function signInWithEmail(email, password) {
  const a = getFirebaseAuth();
  if (!a) throw new Error('Firebase is not configured. Add keys to .env first.');
  try {
    return await signInWithEmailAndPassword(a, email, password);
  } catch (err) {
    throw friendlyAuthError(err);
  }
}

export async function signUpWithEmail(email, password, fullName) {
  const a = getFirebaseAuth();
  if (!a) throw new Error('Firebase is not configured. Add keys to .env first.');
  try {
    const cred = await createUserWithEmailAndPassword(a, email, password);
    if (fullName) {
      await updateProfile(cred.user, { displayName: fullName });
    }
    return cred;
  } catch (err) {
    throw friendlyAuthError(err);
  }
}

export async function signInWithGoogle() {
  const a = getFirebaseAuth();
  if (!a) throw new Error('Firebase is not configured. Add keys to .env first.');
  try {
    const provider = new GoogleAuthProvider();
    return await signInWithPopup(a, provider);
  } catch (err) {
    throw friendlyAuthError(err);
  }
}

export async function signInAdminWithGoogle() {
  if (!ensureAdminInit()) throw new Error('Firebase is not configured. Add keys to .env first.');
  try {
    return await signInWithPopup(adminAuth, new GoogleAuthProvider());
  } catch (err) {
    throw friendlyAuthError(err);
  }
}

export async function sendPasswordReset(email) {
  const a = getFirebaseAuth();
  if (!a) throw new Error('Firebase is not configured. Add keys to .env first.');
  try {
    await sendPasswordResetEmail(a, email);
  } catch (err) {
    throw friendlyAuthError(err);
  }
}

export async function signOut() {
  const a = getFirebaseAuth();
  if (!a) return;
  await firebaseSignOut(a);
}

export async function signOutAdmin() {
  if (!ensureAdminInit()) return;
  await firebaseSignOut(adminAuth);
}
