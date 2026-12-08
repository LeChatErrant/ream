import { describe, it, expect } from "vitest";
import {
  cloudFileName,
  backupKindOf,
  toPrune,
  pkcePair,
  dropboxAuthUrl,
  dropbox,
  gdrive,
  CHUNK,
  CloudError,
} from "../src/lib/cloud.js";

// A fetch that records each call and answers from `reply(url, init, n)`.
function fakeFetch(reply) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, init });
    const r = await reply(url, init, calls.length);
    const status = r?.status ?? 200;
    return new Response(r?.body === undefined ? JSON.stringify(r?.json ?? {}) : r.body, {
      status,
      headers: r?.headers || {},
    });
  };
  return { f, calls };
}
const auth = (f) => ({ token: async () => "tok", fetch: f });
const bigFile = (n) =>
  new File([new Uint8Array(n)], "Ream backup 2026-12-08 10.00.zip", { type: "application/zip" });

describe("names", () => {
  it("dates each backup to the minute, and knows Ream's from the rest", () => {
    const at = new Date(2026, 11, 8, 9, 5);
    expect(cloudFileName("full", at)).toBe("Ream backup 2026-12-08 09.05.zip");
    expect(cloudFileName("data", at)).toBe("Ream reading data 2026-12-08 09.05.zip");
    expect(backupKindOf("Ream backup 2026-12-08 09.05.zip")).toBe("full");
    expect(backupKindOf("Ream reading data 2026-12-08 09.05.zip")).toBe("data");
    expect(backupKindOf("Ream backup (1).zip")).toBe("full");
    expect(backupKindOf("holiday.zip")).toBeNull();
    expect(backupKindOf("Ream backup.pdf")).toBeNull();
  });
  it("prunes all but the newest of each kind", () => {
    const e = (kind, at) => ({ id: `${kind}${at}`, name: cloudFileName(kind), at });
    const list = [
      ...[1, 2, 3, 4].map((a) => e("full", a)),
      ...[5, 6].map((a) => e("data", a)),
      { id: "x", name: "other.zip", at: 0 },
    ];
    expect(toPrune(list, 2).map((x) => x.id)).toEqual(["full2", "full1"]);
    expect(toPrune(list, 10)).toEqual([]);
  });
});

describe("Dropbox sign-in", () => {
  it("PKCE: the challenge is the verifier's SHA-256, base64url", async () => {
    // RFC 7636's example.
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const bytes = Uint8Array.from(atob(verifier.replace(/-/g, "+").replace(/_/g, "/") + "="), (c) =>
      c.charCodeAt(0)
    );
    const { verifier: v, challenge } = await pkcePair(() => bytes);
    expect(v).toBe(verifier);
    expect(challenge).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
  it("asks for an offline (refreshable) code, coming back to Ream", () => {
    const u = new URL(
      dropboxAuthUrl({ appKey: "k", redirect: "https://x.github.io/ream/", challenge: "c", state: "s" })
    );
    expect(u.origin + u.pathname).toBe("https://www.dropbox.com/oauth2/authorize");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: "k",
      response_type: "code",
      code_challenge: "c",
      code_challenge_method: "S256",
      token_access_type: "offline",
      redirect_uri: "https://x.github.io/ream/",
      state: "s",
    });
  });
});

describe("Dropbox", () => {
  it("a small file goes in one request, named in an ASCII-safe header", async () => {
    const { f, calls } = fakeFetch(() => ({
      json: {
        id: "id:1",
        name: "Ré.zip",
        path_display: "/Ré.zip",
        size: 3,
        server_modified: "2026-12-08T10:00:00Z",
      },
    }));
    const file = new File(["abc"], "Ré.zip");
    const entry = await dropbox.upload(auth(f), file);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://content.dropboxapi.com/2/files/upload");
    expect(calls[0].init.headers["Dropbox-API-Arg"]).toBe(
      '{"path":"/R\\u00e9.zip","mode":"add","autorename":true,"mute":true}'
    );
    expect(calls[0].init.headers.Authorization).toBe("Bearer tok");
    expect(entry).toMatchObject({ id: "id:1", name: "Ré.zip", size: 3 });
  });
  it("a large one in pieces, with progress", async () => {
    const { f, calls } = fakeFetch((url) =>
      url.endsWith("/start") ? { json: { session_id: "S" } } : { json: { id: "id:2", name: "big", size: 1 } }
    );
    const seen = [];
    await dropbox.upload(auth(f), bigFile(CHUNK * 2 + 5), { onProgress: (x) => seen.push(x) });
    expect(calls.map((c) => c.url.split("/2/files/")[1])).toEqual([
      "upload_session/start",
      "upload_session/append_v2",
      "upload_session/finish",
    ]);
    expect(JSON.parse(calls[1].init.headers["Dropbox-API-Arg"]).cursor).toEqual({
      session_id: "S",
      offset: CHUNK,
    });
    expect(JSON.parse(calls[2].init.headers["Dropbox-API-Arg"]).cursor).toEqual({
      session_id: "S",
      offset: CHUNK * 2,
    });
    expect(calls[2].init.body.size).toBe(5);
    expect(seen.at(-1)).toBe(1);
  });
  it("an expired access is an auth error; a full Dropbox says so", async () => {
    await expect(dropbox.list(auth(fakeFetch(() => ({ status: 401, json: {} })).f))).rejects.toMatchObject({
      auth: true,
    });
    await expect(
      dropbox.upload(
        auth(fakeFetch(() => ({ status: 409, body: '{"error_summary":"path/insufficient_space/"}' })).f),
        new File(["a"], "a.zip")
      )
    ).rejects.toThrow(/full/);
    await expect(
      dropbox.list(auth(async () => Promise.reject(new TypeError("offline"))))
    ).rejects.toBeInstanceOf(CloudError);
  });
});

describe("Google Drive", () => {
  it("makes its folder once, then uploads in resumable pieces", async () => {
    const { f, calls } = fakeFetch((url, init) => {
      if (url.includes("/drive/v3/files?q=")) return { json: { files: [] } };
      if (url.startsWith("https://www.googleapis.com/drive/v3/files?fields=id"))
        return { json: { id: "FOLDER" } };
      if (url.includes("uploadType=resumable"))
        return { headers: { Location: "https://up/session" }, json: {} };
      const range = init.headers["Content-Range"];
      return range.endsWith(`/${CHUNK + 10}`) && !range.startsWith(`bytes ${CHUNK}-`)
        ? { status: 308, body: "" }
        : { json: { id: "F1", name: "n", size: String(CHUNK + 10), createdTime: "2026-12-08T10:00:00Z" } };
    });
    const entry = await gdrive.upload(auth(f), bigFile(CHUNK + 10));
    const start = calls.find((c) => c.url.includes("uploadType=resumable"));
    expect(JSON.parse(start.init.body)).toEqual({
      name: "Ream backup 2026-12-08 10.00.zip",
      parents: ["FOLDER"],
      mimeType: "application/zip",
    });
    const puts = calls.filter((c) => c.url === "https://up/session");
    expect(puts.map((c) => c.init.headers["Content-Range"])).toEqual([
      `bytes 0-${CHUNK - 1}/${CHUNK + 10}`,
      `bytes ${CHUNK}-${CHUNK + 9}/${CHUNK + 10}`,
    ]);
    expect(entry).toMatchObject({ id: "F1", size: CHUNK + 10 });
  });
  it("lists only Ream's backups in its folder, newest first", async () => {
    const { f } = fakeFetch((url) =>
      url.includes("name%3D'Ream%20backups'")
        ? { json: { files: [{ id: "FOLDER" }] } }
        : {
            json: {
              files: [
                {
                  id: "a",
                  name: "Ream backup 2026-12-01 10.00.zip",
                  size: "5",
                  createdTime: "2026-12-01T10:00:00Z",
                },
                { id: "b", name: "notes.txt", size: "1", createdTime: "2026-12-02T10:00:00Z" },
                {
                  id: "c",
                  name: "Ream reading data 2026-12-03 10.00.zip",
                  size: "2",
                  createdTime: "2026-12-03T10:00:00Z",
                },
              ],
            },
          }
    );
    expect((await gdrive.list(auth(f))).map((e) => e.id)).toEqual(["c", "a"]);
  });
});
