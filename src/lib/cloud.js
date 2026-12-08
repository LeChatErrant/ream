// =========================================================================
// Cloud backups — the HTTP side of each service Ream can back up to, kept
// free of sign-in and screen state (src/cloud.js holds those) so it can be
// tested with a fake `fetch`.
//
// Each service is an object with the same four calls, all given `auth`
// ({ token: () => Promise<string>, fetch? }):
//   upload(auth, file, { onProgress })  → { id, name, size, at }
//   list(auth)                          → the Ream backups there, newest first
//   download(auth, entry, { onProgress }) → Blob
//   remove(auth, entry)
//
//   • Dropbox: an "App folder" app — everything goes to Dropbox › Apps ›
//     <app name>, and Ream can see nothing else. Files up to 8 MB go in one
//     request; larger ones in 8 MB pieces (an upload session), which also
//     gives the progress bar something to follow.
//   • Google Drive: the drive.file permission — Ream sees only the files it
//     made itself — in a folder "Ream backups". A resumable upload in 8 MB
//     pieces.
//
// Backups are kept as dated files ("Ream backup 2026-12-08 14.05.zip"), and
// older ones are pruned to the newest KEEP_IN_CLOUD of each kind.
// =========================================================================

export const CHUNK = 8 * 1024 * 1024; // a multiple of 256 KB (Google's rule)
export const KEEP_IN_CLOUD = 10;
export const DRIVE_FOLDER = "Ream backups";

/** The name a backup takes in the cloud: kind, then local date and time. */
export function cloudFileName(kind, now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}.${p(now.getMinutes())}`;
  return `${kind === "data" ? "Ream reading data" : "Ream backup"} ${stamp}.zip`;
}
/** "full" / "data" for a file that is a Ream backup by its name, else null. */
export function backupKindOf(name) {
  if (/^Ream reading data\b.*\.zip$/i.test(name || "")) return "data";
  if (/^Ream backup\b.*\.zip$/i.test(name || "")) return "full";
  return null;
}
/** Which backups to delete: all but the newest `keep` of each kind. */
export function toPrune(entries, keep = KEEP_IN_CLOUD) {
  const out = [];
  for (const kind of ["full", "data"]) {
    const mine = entries.filter((e) => backupKindOf(e.name) === kind).sort((a, b) => b.at - a.at);
    out.push(...mine.slice(keep));
  }
  return out;
}

export class CloudError extends Error {
  constructor(message, { status = 0, auth = false, cause } = {}) {
    super(message, { cause });
    this.status = status;
    this.auth = auth; // signed out / access refused: connect again
  }
}

async function call(auth, url, init = {}, what = "The cloud") {
  const f = auth.fetch || fetch;
  const token = await auth.token();
  let res;
  try {
    res = await f(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
  } catch (e) {
    throw new CloudError(`${what} couldn’t be reached. Check the connection and try again.`, { cause: e });
  }
  if (res.ok || res.status === 308) return res;
  let detail = "";
  try {
    detail = (await res.text()).slice(0, 300);
  } catch {
    /* none */
  }
  if (res.status === 401)
    throw new CloudError(`${what} signed Ream out. Connect again.`, { status: 401, auth: true });
  if (res.status === 403 && /insufficient|scope|permission/i.test(detail))
    throw new CloudError(`${what} didn’t give Ream access. Connect again.`, { status: 403, auth: true });
  if (res.status === 507 || /insufficient_space|storageQuotaExceeded/i.test(detail))
    throw new CloudError(`${what} is full: free some space there, then try again.`, { status: res.status });
  throw new CloudError(`${what} refused the request (${res.status}${detail ? `: ${detail}` : ""}).`, {
    status: res.status,
  });
}

// ---- Dropbox ------------------------------------------------------------------
const DBX_API = "https://api.dropboxapi.com/2";
const DBX_CONTENT = "https://content.dropboxapi.com/2";
// Dropbox-API-Arg is a header: anything beyond ASCII goes as \uXXXX.
const dbxArg = (o) =>
  JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
const dbxEntry = (m) => ({
  id: m.id,
  path: m.path_lower || m.path_display,
  name: m.name,
  size: m.size,
  at: Date.parse(m.server_modified || m.client_modified) || 0,
});

export const dropbox = {
  id: "dropbox",
  label: "Dropbox",
  where: "Dropbox › Apps",
  async upload(auth, file, { onProgress } = {}) {
    const path = "/" + file.name;
    const commit = { path, mode: "add", autorename: true, mute: true };
    onProgress?.(0);
    let meta;
    if (file.size <= CHUNK) {
      const res = await call(
        auth,
        `${DBX_CONTENT}/files/upload`,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream", "Dropbox-API-Arg": dbxArg(commit) },
          body: file,
        },
        "Dropbox"
      );
      meta = await res.json();
    } else {
      const start = await call(
        auth,
        `${DBX_CONTENT}/files/upload_session/start`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "Dropbox-API-Arg": dbxArg({ close: false }),
          },
          body: file.slice(0, CHUNK),
        },
        "Dropbox"
      );
      const { session_id } = await start.json();
      let offset = CHUNK;
      onProgress?.(offset / file.size);
      while (file.size - offset > CHUNK) {
        await call(
          auth,
          `${DBX_CONTENT}/files/upload_session/append_v2`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/octet-stream",
              "Dropbox-API-Arg": dbxArg({ cursor: { session_id, offset }, close: false }),
            },
            body: file.slice(offset, offset + CHUNK),
          },
          "Dropbox"
        );
        offset += CHUNK;
        onProgress?.(offset / file.size);
      }
      const fin = await call(
        auth,
        `${DBX_CONTENT}/files/upload_session/finish`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "Dropbox-API-Arg": dbxArg({ cursor: { session_id, offset }, commit }),
          },
          body: file.slice(offset),
        },
        "Dropbox"
      );
      meta = await fin.json();
    }
    onProgress?.(1);
    return dbxEntry(meta);
  },
  async list(auth) {
    const out = [];
    let res = await (
      await call(
        auth,
        `${DBX_API}/files/list_folder`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: "", limit: 2000 }),
        },
        "Dropbox"
      )
    ).json();
    for (;;) {
      for (const m of res.entries || [])
        if (m[".tag"] === "file" && backupKindOf(m.name)) out.push(dbxEntry(m));
      if (!res.has_more) break;
      res = await (
        await call(
          auth,
          `${DBX_API}/files/list_folder/continue`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cursor: res.cursor }),
          },
          "Dropbox"
        )
      ).json();
    }
    return out.sort((a, b) => b.at - a.at);
  },
  async download(auth, entry, { onProgress } = {}) {
    const res = await call(
      auth,
      `${DBX_CONTENT}/files/download`,
      {
        method: "POST",
        headers: { "Dropbox-API-Arg": dbxArg({ path: entry.id || entry.path }) },
      },
      "Dropbox"
    );
    return readBody(res, entry.size, onProgress);
  },
  async remove(auth, entry) {
    await call(
      auth,
      `${DBX_API}/files/delete_v2`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: entry.id || entry.path }),
      },
      "Dropbox"
    );
  },
};

// ---- Google Drive -------------------------------------------------------------
const GD_API = "https://www.googleapis.com/drive/v3";
const GD_UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const gdEntry = (f) => ({
  id: f.id,
  name: f.name,
  size: Number(f.size) || 0,
  at: Date.parse(f.createdTime || f.modifiedTime) || 0,
});
const q = (s) => encodeURIComponent(s);

async function driveFolder(auth) {
  const found = await (
    await call(
      auth,
      `${GD_API}/files?q=${q(`name='${DRIVE_FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id)&spaces=drive`,
      {},
      "Google Drive"
    )
  ).json();
  if (found.files?.length) return found.files[0].id;
  const made = await (
    await call(
      auth,
      `${GD_API}/files?fields=id`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: DRIVE_FOLDER, mimeType: "application/vnd.google-apps.folder" }),
      },
      "Google Drive"
    )
  ).json();
  return made.id;
}

export const gdrive = {
  id: "gdrive",
  label: "Google Drive",
  where: `Google Drive › ${DRIVE_FOLDER}`,
  async upload(auth, file, { onProgress } = {}) {
    onProgress?.(0);
    const parent = await driveFolder(auth);
    const start = await call(
      auth,
      `${GD_UPLOAD}/files?uploadType=resumable&fields=id,name,size,createdTime`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "application/zip",
          "X-Upload-Content-Length": String(file.size),
        },
        body: JSON.stringify({ name: file.name, parents: [parent], mimeType: "application/zip" }),
      },
      "Google Drive"
    );
    const session = start.headers.get("Location");
    if (!session) throw new CloudError("Google Drive didn’t start the upload. Try again.");
    let offset = 0;
    let res;
    do {
      const end = Math.min(file.size, offset + CHUNK);
      res = await call(
        auth,
        session,
        {
          method: "PUT",
          headers: { "Content-Range": file.size ? `bytes ${offset}-${end - 1}/${file.size}` : "bytes */0" },
          body: file.slice(offset, end),
        },
        "Google Drive"
      );
      offset = end;
      onProgress?.(file.size ? offset / file.size : 1);
    } while (res.status === 308 && offset < file.size);
    if (res.status === 308) throw new CloudError("Google Drive didn’t finish the upload. Try again.");
    onProgress?.(1);
    return gdEntry(await res.json());
  },
  async list(auth) {
    const parent = await driveFolder(auth);
    const out = [];
    let page = "";
    do {
      const res = await (
        await call(
          auth,
          `${GD_API}/files?q=${q(`'${parent}' in parents and trashed=false`)}&fields=nextPageToken,files(id,name,size,createdTime)&orderBy=createdTime desc&pageSize=200${page ? `&pageToken=${q(page)}` : ""}`,
          {},
          "Google Drive"
        )
      ).json();
      for (const f of res.files || []) if (backupKindOf(f.name)) out.push(gdEntry(f));
      page = res.nextPageToken || "";
    } while (page);
    return out.sort((a, b) => b.at - a.at);
  },
  async download(auth, entry, { onProgress } = {}) {
    const res = await call(auth, `${GD_API}/files/${q(entry.id)}?alt=media`, {}, "Google Drive");
    return readBody(res, entry.size, onProgress);
  },
  async remove(auth, entry) {
    await call(auth, `${GD_API}/files/${q(entry.id)}`, { method: "DELETE" }, "Google Drive");
  },
};

// A response body as a Blob, following its progress when the size is known.
async function readBody(res, size, onProgress) {
  onProgress?.(0);
  if (!res.body || !size || !onProgress) return res.blob();
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(Math.min(1, got / size));
  }
  return new Blob(parts, { type: "application/zip" });
}

export const SERVICES = { dropbox, gdrive };

// ---- Dropbox sign-in (PKCE, no secret) ------------------------------------------
const b64url = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
/** A PKCE pair: the verifier kept here, the challenge sent with the sign-in. */
export async function pkcePair(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const verifier = b64url(random(48));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge: b64url(digest) };
}
/** The Dropbox page that asks you to let Ream in, coming back to `redirect`. */
export function dropboxAuthUrl({ appKey, redirect, challenge, state }) {
  const p = new URLSearchParams({
    client_id: appKey,
    response_type: "code",
    code_challenge: challenge,
    code_challenge_method: "S256",
    token_access_type: "offline",
    redirect_uri: redirect,
    state,
  });
  return `https://www.dropbox.com/oauth2/authorize?${p}`;
}
/** Trade the code (or a refresh token) for an access token. */
export async function dropboxToken(form, f = fetch) {
  let res;
  try {
    res = await f("https://api.dropboxapi.com/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
  } catch (e) {
    throw new CloudError("Dropbox couldn’t be reached. Check the connection and try again.", { cause: e });
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new CloudError(
      `Dropbox refused the sign-in (${body.error_description || body.error || res.status}). Connect again.`,
      { status: res.status, auth: true }
    );
  return body; // { access_token, expires_in, refresh_token?, account_id }
}
