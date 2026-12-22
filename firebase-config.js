// Firebase web config for VEX Path Planner
// Loaded before app.js and ide.js (compat SDK from CDN)
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyBkuohuTTM78VwGqXZARPV39lE-Iy4ldIY",
  authDomain: "vex-path-planner.firebaseapp.com",
  projectId: "vex-path-planner",
  storageBucket: "vex-path-planner.firebasestorage.app",
  messagingSenderId: "279801221836",
  appId: "1:279801221836:web:465abca3acc11df3ada869",
  measurementId: "G-XGTSE1D700",
};

// Set true so Google sign-in + cloud path sync are active
window.FIREBASE_ENABLED = true;

// Utility to resolve backend API URLs (supporting cross-origin static hosts like GitHub Pages)
window.getApiUrl = function(path) {
  const host = (typeof window !== "undefined" && window.location && window.location.hostname) ? window.location.hostname : "";
  // On pure static third-party hosts (e.g. GitHub Pages), Cloud Run server endpoints are restricted by origin policies.
  // Return null so clients cleanly bypass server fetch and rely 100% on Firebase Firestore directly.
  if (host.includes("github.io")) {
    return null;
  }
  return path;
};

// Resolves once Firebase knows who is using the page (every visitor is at least anonymous)
let firebaseUserReady = Promise.resolve(null);
let lastIdToken = null;

window.getIdToken = async function() {
  try {
    const user = await firebaseUserReady && firebase.auth().currentUser;
    return user ? await user.getIdToken() : null;
  } catch (_) {
    return null;
  }
};

// fetch() for this site's own server. It sends the user's sign-in token, which is how the
// server knows who is asking. The token never goes to any other site.
window.apiFetch = async function(url, options = {}) {
  if (!url) throw new Error("This site has no server");
  if (new URL(url, window.location.href).origin !== window.location.origin) return fetch(url, options);
  // A page that is closing has no time to wait for a fresh token
  const token = options.keepalive ? lastIdToken : await window.getIdToken();
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = "Bearer " + token;
  return fetch(url, { ...options, headers });
};

// Everyone who isn't signed in still has an anonymous Firebase user. Pages treat that as signed out.
window.googleUser = function(user) {
  return user && !user.isAnonymous ? user : null;
};
window.currentGoogleUser = function() {
  try {
    return typeof firebase === "undefined" || !firebase.auth ? null : window.googleUser(firebase.auth().currentUser);
  } catch (_) {
    return null;
  }
};
// Older versions remembered the anonymous user as if it were an account
try {
  if (!JSON.parse(localStorage.getItem("lemlib_saved_google_user") || "null")?.email) localStorage.removeItem("lemlib_saved_google_user");
} catch (_) {}

// Which account the project and routines in this browser belong to. Work made while signed out has no
// owner until the first sign-in, and must not be thrown away then.
window.LocalWork = {
  KEY: "lemlib_work_owner",
  owner() {
    try { return localStorage.getItem(this.KEY) || ""; } catch (_) { return ""; }
  },
  isOwnedBy(uid) {
    return Boolean(uid) && this.owner() === uid;
  },
  claim(uid) {
    try { localStorage.setItem(this.KEY, uid); } catch (_) {}
  }
};

// Auto-initialize default Firebase App if compat SDK is present
if (typeof firebase !== "undefined" && firebase.initializeApp) {
  try {
    if (!firebase.apps || !firebase.apps.length) {
      firebase.initializeApp(window.FIREBASE_CONFIG);
    }
    if (firebase.auth) {
      firebaseUserReady = new Promise((resolve) => {
        const stop = firebase.auth().onAuthStateChanged((user) => {
          if (!user) return;
          stop();
          resolve(true);
        });
        setTimeout(() => resolve(false), 6000);
      });
      firebase.auth().onIdTokenChanged((user) => {
        lastIdToken = null;
        if (user) user.getIdToken().then((token) => { lastIdToken = token; }).catch(() => {});
      });
      firebase.auth().onAuthStateChanged((user) => {
        if (!user) {
          firebase.auth().signInAnonymously().catch((err) => {
            console.warn("Firebase anonymous auth notice:", err);
          });
        }
      });
    }
  } catch (e) {
    console.warn("Firebase initialization warning:", e);
  }
}
