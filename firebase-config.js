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

// Firebase has finished starting up, so it can open the sign-in window without waiting for anything
let firebaseStarted = false;
let firebaseStart = new Promise(() => {});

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
// ----------------------------------------------------------------------------
// Google sign-in, used by every page
//
// Safari only allows a sign-in window that opens directly from a tap. So nothing may be awaited
// between the tap and signInWithPopup(), and Firebase must already have started. When that isn't
// possible, a dialog asks for one more tap, which counts as a fresh one.
// ----------------------------------------------------------------------------
const SIGN_IN_NOTES = {
  loading: "Getting Google sign-in ready…",
  slow: "Still connecting to Google. Check your internet connection, and turn off any content blocker for this site.",
  ready: "Tap Continue to choose your Google account.",
  blocked: "Your browser stopped the Google window from opening. Tap Continue to try again.",
  stillBlocked: "Your browser is still blocking the Google window. Allow pop-ups for this site, then tap Continue. " +
    "On iPhone or iPad, open the Settings app, find Safari and turn off Block Pop-ups."
};

const signInCancelled = () => Object.assign(new Error("Sign-in was cancelled."), { code: "auth/popup-closed-by-user" });

function askToContinue(openWindow, note) {
  return new Promise((resolve, reject) => {
    const dialog = document.createElement("dialog");
    dialog.className = "modal-card signin-dialog";
    dialog.setAttribute("aria-labelledby", "signInTitle");
    dialog.innerHTML = `
      <h3 id="signInTitle">Sign in with Google</h3>
      <p role="status"></p>
      <div class="modal-actions">
        <button type="button" class="btn-team-secondary">Cancel</button>
        <button type="button" class="btn-team-primary">Continue</button>
      </div>`;
    const text = dialog.querySelector("p");
    const [cancel, go] = dialog.querySelectorAll("button");
    text.textContent = SIGN_IN_NOTES[note];

    if (!firebaseStarted) {
      go.disabled = true;
      const slow = setTimeout(() => { text.textContent = SIGN_IN_NOTES.slow; }, 10000);
      firebaseStart.then(() => {
        clearTimeout(slow);
        text.textContent = SIGN_IN_NOTES.ready;
        go.disabled = false;
        go.focus();
      });
    }
    go.onclick = () => {
      const signingIn = openWindow(); // first, while this still counts as the tap
      dialog.remove();
      resolve(signingIn.catch((err) => {
        if (err.code !== "auth/popup-blocked") throw err;
        return askToContinue(openWindow, "stillBlocked");
      }));
    };
    const stop = () => { dialog.remove(); reject(signInCancelled()); };
    cancel.onclick = stop;
    dialog.addEventListener("cancel", stop); // Escape
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

function signInError(err) {
  const host = window.location.hostname;
  const known = {
    "auth/unauthorized-domain": `Google sign-in isn't turned on for ${host}. The site's owner needs to add it in Firebase Console → Authentication → Settings → Authorized domains.`,
    "auth/operation-not-allowed": "Google sign-in is turned off. The site's owner needs to turn it on in Firebase Console → Authentication → Sign-in method.",
    "auth/network-request-failed": "Couldn't reach Google. Check your internet connection, and turn off any content blocker for this site.",
    "auth/internal-error": "Google sign-in didn't load. Check your internet connection, turn off any content blocker for this site, then reload the page.",
    "auth/web-storage-unsupported": "Your browser is blocking the storage that sign-in needs. Allow cookies for this site, or leave private browsing, then try again."
  };
  return Object.assign(new Error(known[err.code] || `Google sign-in failed. ${err.message || err}`), { code: err.code });
}

// Call this straight from a click handler, before any await. Gives null if the person cancels.
//   drive: also ask for access to the files this app saves in Google Drive
//   email: go straight to this account instead of asking which one to use
window.googleSignIn = function({ drive = false, email = "" } = {}) {
  if (typeof firebase === "undefined" || !firebase.auth) {
    return Promise.reject(new Error("Google sign-in didn't load. Check your connection and reload the page."));
  }
  const provider = new firebase.auth.GoogleAuthProvider();
  if (drive) provider.addScope("https://www.googleapis.com/auth/drive.file");
  provider.setCustomParameters(email ? { login_hint: email } : { prompt: "select_account" });

  const openWindow = () => firebase.auth().signInWithPopup(provider);
  const signingIn = !firebaseStarted
    ? askToContinue(openWindow, "loading")
    : openWindow().catch((err) => {
        if (err.code !== "auth/popup-blocked") throw err;
        return askToContinue(openWindow, "blocked");
      });

  return signingIn.then((result) => {
    const token = result?.credential?.accessToken;
    if (drive && token) {
      try {
        localStorage.setItem("gdrive_access_token", token);
        localStorage.setItem("gdrive_token_expiry", String(Date.now() + 3500 * 1000));
      } catch (_) {}
    }
    return result;
  }).catch((err) => {
    if (/popup-closed|cancelled-popup|user-cancelled/.test(err.code)) return null;
    console.error("Google sign-in failed:", err);
    throw signInError(err);
  });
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
      firebaseStart = new Promise((resolve) => {
        const stop = firebase.auth().onAuthStateChanged(() => {
          stop();
          firebaseStarted = true;
          resolve();
        });
      });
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
