// =========================================================================
// Cloud backups — signing in, staying signed in, and sending a backup up or
// fetching one back. The HTTP calls of each service are src/lib/cloud.js;
// the screen is Settings › Storage (src/settings.js).
//
// One service at a time. What is kept (in the ream-safety database, never in
// a backup): which service, the account's name, and the access it gave.
//
//   • Dropbox: the sign-in leaves Ream for dropbox.com and comes back to it
//     with a code (PKCE: no secret involved); Ream trades it for a refresh
//     token, so later backups need no sign-in at all.
//   • Google Drive: Google's own sign-in window (Google Identity Services,
//     loaded from accounts.google.com when Storage is shown). Its access
//     lasts an hour and there is no refresh without a server, so a backup
//     after that opens the window again for a moment, inside the tap.
//
// A service shows only when Ream is built with its app's id: VITE_DROPBOX_APP_KEY
// / VITE_GOOGLE_CLIENT_ID, or the ids below. Neither is a secret.
// =========================================================================
import { metaGet, metaSet, metaDelete } from "./backup.js";
import { SERVICES, CloudError, dropboxAuthUrl, dropboxToken, pkcePair, cloudFileName, toPrune } from "./lib/cloud.js";

const DROPBOX_APP_KEY = import.meta.env.VITE_DROPBOX_APP_KEY || "";
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";
const GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const GIS_URL = "https://accounts.google.com/gsi/client";

const STATE_KEY = "cloud";
const PENDING_KEY = "cloud-pending";
const redirectUri = () => location.origin + location.pathname;

let state = null; // { service, account, access, expires, refresh? }
let loaded = null;
const listeners = new Set();
export const onCloudChange = (fn) => listeners.add(fn);
const changed = () => listeners.forEach((fn) => fn());

/** The services this build can back up to: [{ id, label, where }]. */
export function cloudServices() {
  const out = [];
  if (GOOGLE_CLIENT_ID) out.push(SERVICES.gdrive);
  if (DROPBOX_APP_KEY) out.push(SERVICES.dropbox);
  return out;
}
/** The connected service ({ id, label, where, account }), or null. */
export function cloudConnected() {
  const svc = state && SERVICES[state.service];
  if (!svc || !cloudServices().includes(svc)) return null;
  return { id: svc.id, label: svc.label, where: svc.where, account: state.account || "" };
}
export function loadCloud() {
  loaded ||= metaGet(STATE_KEY)
    .then((v) => {
      state = v || null;
      changed();
    })
    .catch(() => {});
  return loaded;
}
async function save(next) {
  state = next;
  if (next) await metaSet(STATE_KEY, next);
  else await metaDelete(STATE_KEY).catch(() => {});
  changed();
}

// ---- Google Identity Services ----------------------------------------------------
let gis = null;
/** Load Google's sign-in script ahead of the tap that needs it. */
export function preloadGoogle() {
  if (!GOOGLE_CLIENT_ID) return Promise.resolve(null);
  gis ||= new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve(window.google);
    const s = document.createElement("script");
    s.src = GIS_URL;
    s.async = true;
    s.onload = () => (window.google?.accounts?.oauth2 ? resolve(window.google) : reject(new Error("no oauth2")));
    s.onerror = () => reject(new Error("load failed"));
    document.head.append(s);
  }).catch((e) => {
    gis = null;
    throw new CloudError("Google’s sign-in couldn’t be loaded. Check the connection and try again.", { cause: e });
  });
  return gis;
}
// Google's sign-in window, for a fresh access token — call inside a tap.
async function googleToken({ prompt = "", hint = "" } = {}) {
  const google = await preloadGoogle();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: GOOGLE_SCOPE,
      callback: (r) => {
        if (r?.error || !r?.access_token) reject(new CloudError("Google Drive didn’t let Ream in.", { auth: true }));
        else resolve(r);
      },
      error_callback: (e) =>
        reject(new CloudError(e?.type === "popup_closed" ? "Google’s sign-in was closed." : "Google’s sign-in didn’t open. Tap again.", { auth: true })),
    });
    client.requestAccessToken({ prompt, ...(hint ? { login_hint: hint } : {}) });
  });
}

// ---- Connecting -------------------------------------------------------------------
/**
 * Connect a service — call inside the tap. Google: its sign-in window, and
 * done here. Dropbox: Ream leaves for dropbox.com (the promise never
 * settles); finishCloudSignIn completes it when Ream opens again, handing
 * back `then` (what to go on to: "restore").
 */
export async function connectCloud(id, { then = null } = {}) {
  if (id === "gdrive") {
    const r = await googleToken({ prompt: "consent" });
    const access = r.access_token;
    let account = "";
    try {
      const about = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)", {
        headers: { Authorization: `Bearer ${access}` },
      }).then((x) => x.json());
      account = about?.user?.emailAddress || about?.user?.displayName || "";
    } catch {
      /* the name is only for the screen */
    }
    await save({ service: "gdrive", account, access, expires: Date.now() + (Number(r.expires_in) || 3600) * 1000 });
    return cloudConnected();
  }
  if (id === "dropbox") {
    const { verifier, challenge } = await pkcePair();
    const nonce = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2);
    await metaSet(PENDING_KEY, { service: "dropbox", verifier, nonce, then, at: Date.now() });
    location.assign(dropboxAuthUrl({ appKey: DROPBOX_APP_KEY, redirect: redirectUri(), challenge, state: nonce }));
    return new Promise(() => {});
  }
  throw new Error(`Unknown service: ${id}`);
}

/**
 * At launch: finish a Dropbox sign-in that came back here (?code=…&state=…).
 * Resolves to { service, ok, message, then } when one was finishing, else null.
 * Never throws; the address is cleaned up either way.
 */
export async function finishCloudSignIn() {
  const p = new URLSearchParams(location.search);
  if (!p.has("state") || !(p.has("code") || p.has("error"))) return null;
  const clean = () => history.replaceState(history.state, "", redirectUri() + location.hash);
  let pending = null;
  try {
    pending = await metaGet(PENDING_KEY);
  } catch {
    /* nothing pending */
  }
  if (!pending || pending.nonce !== p.get("state")) return null; // not ours
  clean();
  await metaDelete(PENDING_KEY).catch(() => {});
  const then = pending.then || null;
  if (p.has("error")) return { service: "dropbox", ok: false, message: "Dropbox wasn’t connected.", then };
  try {
    const t = await dropboxToken({
      grant_type: "authorization_code",
      code: p.get("code"),
      code_verifier: pending.verifier,
      client_id: DROPBOX_APP_KEY,
      redirect_uri: redirectUri(),
    });
    let account = "";
    try {
      const me = await fetch("https://api.dropboxapi.com/2/users/get_current_account", {
        method: "POST",
        headers: { Authorization: `Bearer ${t.access_token}` },
      }).then((x) => x.json());
      account = me?.email || me?.name?.display_name || "";
    } catch {
      /* the name is only for the screen */
    }
    await save({ service: "dropbox", account, access: t.access_token, expires: Date.now() + (Number(t.expires_in) || 14400) * 1000, refresh: t.refresh_token });
    return { service: "dropbox", ok: true, message: `Connected to Dropbox${account ? ` as ${account}` : ""}.`, then };
  } catch (e) {
    console.warn("Dropbox sign-in:", e);
    return { service: "dropbox", ok: false, message: e?.message || "Dropbox wasn’t connected.", then };
  }
}

/** Forget the service (and, for Google, give its access back). */
export async function disconnectCloud() {
  const was = state;
  await save(null);
  try {
    if (was?.service === "gdrive" && was.access) window.google?.accounts?.oauth2?.revoke?.(was.access, () => {});
    if (was?.service === "dropbox" && was.access)
      await fetch("https://api.dropboxapi.com/2/auth/token/revoke", { method: "POST", headers: { Authorization: `Bearer ${was.access}` } });
  } catch {
    /* forgotten here all the same */
  }
}

// ---- Access ------------------------------------------------------------------------
const fresh = (s) => s?.access && s.expires - Date.now() > 5 * 60 * 1000;
/**
 * Make sure the connected service will take a backup — call inside the tap,
 * before the backup is made: Google may need its window again (the access
 * lasts an hour). Throws a CloudError Ream can show.
 */
export async function readyCloud() {
  await loadCloud();
  if (!cloudConnected()) throw new CloudError("No cloud is connected.");
  if (state.service === "gdrive" && !fresh(state)) {
    const r = await googleToken({ hint: state.account });
    await save({ ...state, access: r.access_token, expires: Date.now() + (Number(r.expires_in) || 3600) * 1000 });
  }
}
// The auth the service calls take: a valid token, refreshed when it can be.
function auth() {
  return {
    token: async () => {
      if (fresh(state)) return state.access;
      if (state?.service === "dropbox" && state.refresh) {
        const t = await dropboxToken({ grant_type: "refresh_token", refresh_token: state.refresh, client_id: DROPBOX_APP_KEY });
        await save({ ...state, access: t.access_token, expires: Date.now() + (Number(t.expires_in) || 14400) * 1000 });
        return state.access;
      }
      if (state?.access && state.expires > Date.now()) return state.access;
      throw new CloudError(`${cloudConnected()?.label || "The cloud"} needs you to sign in again. Tap Back up now.`, { auth: true });
    },
  };
}
// Run a service call; a refused sign-in means connecting again.
async function run(fn) {
  await loadCloud();
  const svc = state && SERVICES[state.service];
  if (!svc) throw new CloudError("No cloud is connected.");
  try {
    return await fn(svc, auth());
  } catch (e) {
    if (e?.auth && state?.service === "dropbox") {
      // Dropbox: one retry with a refreshed token, else sign in again.
      if (state.refresh) {
        state = { ...state, expires: 0 };
        try {
          return await fn(svc, auth());
        } catch (e2) {
          if (!e2?.auth) throw e2;
        }
      }
      await save(null);
    }
    throw e;
  }
}

/**
 * Send a backup up, as a new dated file, then prune the oldest past the
 * newest ten of its kind. Resolves to the file made there.
 */
export async function uploadToCloud(file, kind, { onProgress } = {}) {
  const named = new File([file], cloudFileName(kind), { type: "application/zip" });
  return run(async (svc, a) => {
    const entry = await svc.upload(a, named, { onProgress });
    try {
      const all = await svc.list(a);
      for (const old of toPrune(all)) await svc.remove(a, old);
    } catch (e) {
      console.warn("Cloud prune:", e); // the backup is up: tidying can wait
    }
    return entry;
  });
}
/** The Ream backups in the connected service, newest first. */
export const listCloudBackups = () => run((svc, a) => svc.list(a));
/** Fetch one back as a File, for the restore sheet. */
export async function downloadFromCloud(entry, { onProgress } = {}) {
  const blob = await run((svc, a) => svc.download(a, entry, { onProgress }));
  return new File([blob], entry.name, { type: "application/zip" });
}
