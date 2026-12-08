// Stand-ins for the cloud services, answered from inside the test (no real
// account, no network): Google's sign-in script, the Drive API, and Dropbox's
// sign-in page and API. Each keeps its files in a plain object the test can
// look into, shared by every browser context it is installed on — so a
// backup sent from one "phone" can be fetched back on another.

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
  "access-control-expose-headers": "Location, Range",
};
const json = (route, body, status = 200, headers = {}) =>
  route.fulfill({
    status,
    headers: { ...CORS, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const preflight = (route) =>
  route.request().method() === "OPTIONS" && route.fulfill({ status: 204, headers: CORS });

// Google's sign-in script: the window "opens" and answers at once. Settings
// on window: __gisDeny (the window is closed), __gisExpires (seconds).
export const FAKE_GIS = `
window.__gisCalls = [];
window.google = { accounts: { oauth2: {
  initTokenClient(cfg) {
    return { requestAccessToken(opts) {
      window.__gisCalls.push({ scope: cfg.scope, client: cfg.client_id, prompt: opts && opts.prompt });
      setTimeout(() => window.__gisDeny
        ? cfg.error_callback && cfg.error_callback({ type: "popup_closed" })
        : cfg.callback({ access_token: "g-token-" + window.__gisCalls.length, expires_in: window.__gisExpires || 3600 }));
    } };
  },
  revoke(token, done) { window.__gisRevoked = token; done && done(); },
} } };`;

/** Answer Google's sign-in script on a page or context. */
export const fakeGoogleSignIn = (target) =>
  target.route("https://accounts.google.com/gsi/client", (route) =>
    route.fulfill({ status: 200, headers: { "content-type": "text/javascript" }, body: FAKE_GIS })
  );

/** A Drive: { files: Map(id → { id, name, parents, size, createdTime, body }), uploads, calls }. */
export function makeDrive() {
  return { files: new Map(), next: 1, sessions: new Map(), calls: [] };
}

export async function fakeDrive(target, drive) {
  await fakeGoogleSignIn(target);
  await target.route("https://www.googleapis.com/**", async (route) => {
    if (preflight(route)) return;
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    drive.calls.push(`${method} ${url.pathname}`);
    if (!/^Bearer g-token-\d+$/.test(req.headers()["authorization"] || ""))
      return json(route, { error: "no auth" }, 401);
    const meta = (f) => ({
      id: f.id,
      name: f.name,
      size: String(f.size),
      createdTime: f.createdTime,
      mimeType: f.mimeType,
    });

    if (url.pathname === "/drive/v3/about")
      return json(route, { user: { emailAddress: "reader@gmail.com" } });
    // Start a resumable upload: a session to PUT the bytes to.
    if (url.pathname === "/upload/drive/v3/files" && method === "POST") {
      const id = `s${drive.next++}`;
      drive.sessions.set(id, { meta: JSON.parse(req.postData() || "{}"), parts: [] });
      return json(route, {}, 200, { location: `https://www.googleapis.com/upload/session/${id}` });
    }
    if (url.pathname.startsWith("/upload/session/") && method === "PUT") {
      const sid = url.pathname.split("/").pop();
      const s = drive.sessions.get(sid);
      const body = req.postDataBuffer() || Buffer.alloc(0);
      s.parts.push(body);
      const [, , end, total] = /bytes (\d+)-(\d+)\/(\d+)/.exec(req.headers()["content-range"] || "") || [];
      if (end && Number(end) + 1 < Number(total))
        return route.fulfill({ status: 308, headers: { ...CORS, range: `bytes=0-${end}` }, body: "" });
      const all = Buffer.concat(s.parts);
      const f = {
        id: `f${drive.next++}`,
        ...s.meta,
        size: all.length,
        createdTime: new Date(Date.now() + drive.next).toISOString(),
        body: all,
      };
      drive.files.set(f.id, f);
      drive.sessions.delete(sid);
      return json(route, meta(f));
    }
    if (url.pathname === "/drive/v3/files" && method === "GET") {
      const q = url.searchParams.get("q") || "";
      let list = [...drive.files.values()].filter((f) => !f.trashed);
      const byName = /name='([^']+)'/.exec(q);
      if (byName)
        list = list.filter(
          (f) => f.name === byName[1] && f.mimeType === "application/vnd.google-apps.folder"
        );
      const inParent = /'([^']+)' in parents/.exec(q);
      if (inParent) list = list.filter((f) => (f.parents || []).includes(inParent[1]));
      return json(route, {
        files: list.sort((a, b) => b.createdTime.localeCompare(a.createdTime)).map(meta),
      });
    }
    if (url.pathname === "/drive/v3/files" && method === "POST") {
      const body = JSON.parse(req.postData() || "{}");
      const f = {
        id: `d${drive.next++}`,
        ...body,
        size: 0,
        createdTime: new Date().toISOString(),
        body: Buffer.alloc(0),
      };
      drive.files.set(f.id, f);
      return json(route, { id: f.id });
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (one && method === "GET" && url.searchParams.get("alt") === "media") {
      const f = drive.files.get(decodeURIComponent(one[1]));
      if (!f) return json(route, { error: "not found" }, 404);
      return route.fulfill({
        status: 200,
        headers: { ...CORS, "content-type": "application/zip" },
        body: f.body,
      });
    }
    if (one && method === "DELETE") {
      drive.files.delete(decodeURIComponent(one[1]));
      return route.fulfill({ status: 204, headers: CORS, body: "" });
    }
    return json(route, { error: `unexpected ${method} ${url.pathname}` }, 400);
  });
}

/** A Dropbox app folder: { files: Map(path → { name, body, at }), calls }. */
export function makeDropbox() {
  return { files: new Map(), calls: [], tokens: 0, refreshed: 0 };
}

export async function fakeDropbox(target, box) {
  // The sign-in page: it says yes at once and comes back with a code.
  await target.route("https://www.dropbox.com/oauth2/authorize**", (route) => {
    const u = new URL(route.request().url());
    box.authorize = Object.fromEntries(u.searchParams);
    const back = new URL(u.searchParams.get("redirect_uri"));
    back.searchParams.set("code", "dbx-code");
    back.searchParams.set("state", u.searchParams.get("state"));
    return route.fulfill({ status: 302, headers: { location: back.toString() } });
  });
  await target.route(/^https:\/\/(api|content)\.dropboxapi\.com\//, async (route) => {
    if (preflight(route)) return;
    const req = route.request();
    const url = new URL(req.url());
    box.calls.push(url.pathname);
    if (url.pathname === "/oauth2/token") {
      const form = new URLSearchParams(req.postData() || "");
      box.tokens++;
      if (form.get("grant_type") === "authorization_code") {
        box.exchange = Object.fromEntries(form);
        return json(route, {
          access_token: `dbx-access-${box.tokens}`,
          expires_in: 14400,
          refresh_token: "dbx-refresh",
          account_id: "a1",
        });
      }
      box.refreshed++;
      return json(route, { access_token: `dbx-access-${box.tokens}`, expires_in: 14400 });
    }
    if (!/^Bearer dbx-access-\d+$/.test(req.headers()["authorization"] || ""))
      return json(route, { error: "expired_access_token" }, 401);
    if (box.expireNext) {
      box.expireNext = false;
      return json(route, { error: "expired_access_token" }, 401);
    }
    const arg = JSON.parse(req.headers()["dropbox-api-arg"] || "{}");
    const entry = (path, f) => ({
      ".tag": "file",
      id: `id:${path}`,
      name: f.name,
      path_lower: path.toLowerCase(),
      path_display: path,
      size: f.body.length,
      server_modified: f.at,
    });
    if (url.pathname === "/2/users/get_current_account")
      return json(route, { email: "reader@example.com", name: { display_name: "Reader" } });
    if (url.pathname === "/2/files/upload") {
      const path = arg.path;
      const f = {
        name: path.slice(1),
        body: req.postDataBuffer() || Buffer.alloc(0),
        at: new Date(Date.now() + box.files.size * 1000).toISOString(),
      };
      box.files.set(path, f);
      return json(route, entry(path, f));
    }
    if (url.pathname === "/2/files/list_folder")
      return json(route, {
        entries: [...box.files].map(([p, f]) => entry(p, f)),
        has_more: false,
        cursor: "c",
      });
    if (url.pathname === "/2/files/download") {
      const path = String(arg.path).replace(/^id:/, "");
      const f = box.files.get(path);
      if (!f) return json(route, { error: "not_found" }, 409);
      return route.fulfill({
        status: 200,
        headers: { ...CORS, "content-type": "application/octet-stream" },
        body: f.body,
      });
    }
    if (url.pathname === "/2/files/delete_v2") {
      box.files.delete(String(JSON.parse(req.postData()).path).replace(/^id:/, ""));
      return json(route, { metadata: {} });
    }
    if (url.pathname === "/2/auth/token/revoke") return json(route, null);
    return json(route, { error: `unexpected ${url.pathname}` }, 400);
  });
}
