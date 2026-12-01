// =========================================================================
// A small ZIP writer and reader for Ream's backup files (src/backup.js).
//
// Writing stores every file as is (no compression: books and covers are
// compressed already, and the one JSON file is small next to them). The
// archive is a Blob made of the original Blobs plus the headers between them,
// so a library of hundreds of MB is never copied into memory: each file is
// read once, a few MB at a time, for its checksum, then let go.
//
// Reading finds the files through the archive's central directory and hands
// each one back as a slice of the archive Blob, again without loading it.
// Stored files are what Ream writes; deflated ones (an archive re-zipped on a
// computer) are inflated with the browser's DecompressionStream.
//
// Plain ZIP, so a backup opens in any archive tool: the books inside are
// ordinary .epub / .pdf files. No ZIP64: one archive holds up to 4 GB and
// 65,535 files, and writing more is refused with a clear message.
// =========================================================================

const LIMIT = 0xffffffff;
const CHUNK = 4 * 1024 * 1024;
const UTF8_FLAG = 0x0800;

let TABLE = null;
function crcTable() {
  if (TABLE) return TABLE;
  TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    TABLE[n] = c >>> 0;
  }
  return TABLE;
}

/** Continue a CRC-32 over `bytes` (start with 0). */
export function crc32(bytes, crc = 0) {
  const t = crcTable();
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

const readBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());

/** The CRC-32 of a Blob, read a few MB at a time. `onBytes(n)` reports each chunk. */
export async function crc32Blob(blob, onBytes) {
  let crc = 0;
  for (let at = 0; at < blob.size; at += CHUNK) {
    const part = await readBytes(blob.slice(at, Math.min(blob.size, at + CHUNK)));
    crc = crc32(part, crc);
    onBytes?.(part.length);
  }
  return crc;
}

// MS-DOS time and date, as ZIP keeps them.
function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

const asBlob = (data) => (data instanceof Blob ? data : new Blob([data]));

/**
 * Build a ZIP archive.
 * @param {Array<{name: string, data: Blob | string | Uint8Array, date?: Date}>} files
 * @param {{ onProgress?: (done: number, total: number) => void }} [opts]
 *   onProgress reports the bytes checksummed so far, of the total.
 * @returns {Promise<Blob>}
 */
export async function zip(files, { onProgress } = {}) {
  const enc = new TextEncoder();
  const items = files.map((f) => ({
    name: enc.encode(f.name),
    blob: asBlob(f.data),
    date: f.date || new Date(),
  }));
  if (items.length > 0xffff) throw new Error("Too many files for one backup.");
  const total = items.reduce((n, it) => n + it.blob.size, 0);
  let done = 0;
  onProgress?.(0, total);

  const parts = [];
  const central = [];
  let offset = 0;
  for (const it of items) {
    const crc = await crc32Blob(it.blob, (n) => onProgress?.((done += n), total));
    const size = it.blob.size;
    if (size >= LIMIT || offset >= LIMIT)
      throw new Error("This backup would be larger than 4 GB, which a backup file can’t hold.");
    const { time, date } = dosTime(it.date);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, UTF8_FLAG, true);
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, it.name.length, true);
    local.setUint16(28, 0, true);
    parts.push(local, it.name, it.blob);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true); // made by
    cen.setUint16(6, 20, true); // needed
    cen.setUint16(8, UTF8_FLAG, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, time, true);
    cen.setUint16(14, date, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, size, true);
    cen.setUint32(24, size, true);
    cen.setUint16(28, it.name.length, true);
    // extra, comment, disk, internal attributes: 0
    cen.setUint32(38, 0, true); // external attributes
    cen.setUint32(42, offset, true);
    central.push(cen, it.name);

    offset += 30 + it.name.length + size;
  }
  const cdSize = central.reduce((n, p) => n + p.byteLength, 0);
  if (offset + cdSize >= LIMIT)
    throw new Error("This backup would be larger than 4 GB, which a backup file can’t hold.");
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, items.length, true);
  end.setUint16(10, items.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

export class ZipError extends Error {}

/**
 * Open a ZIP archive: its files by name, each with a `blob()` that resolves to
 * the file's contents (a slice of the archive when stored), checked against
 * its CRC-32 when `verify` is asked for.
 * @param {Blob} archive
 * @returns {Promise<Map<string, { name: string, size: number, crc: number, blob: (opts?: {verify?: boolean, type?: string}) => Promise<Blob> }>>}
 */
export async function unzip(archive) {
  const tailLen = Math.min(archive.size, 22 + 0xffff);
  const tail = await readBytes(archive.slice(archive.size - tailLen));
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError("This isn’t a Ream backup (not a ZIP file).");
  const end = new DataView(tail.buffer, tail.byteOffset + at, 22);
  const count = end.getUint16(10, true);
  const cdSize = end.getUint32(12, true);
  const cdOffset = end.getUint32(16, true);
  if (cdOffset === LIMIT || cdOffset + cdSize > archive.size)
    throw new ZipError("This backup file is damaged or incomplete.");
  const cd = await readBytes(archive.slice(cdOffset, cdOffset + cdSize));
  const view = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const dec = new TextDecoder();
  const files = new Map();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || view.getUint32(p, true) !== 0x02014b50)
      throw new ZipError("This backup file is damaged or incomplete.");
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const csize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localAt = view.getUint32(p + 42, true);
    const name = dec.decode(cd.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue; // a folder
    files.set(name, {
      name,
      size,
      crc,
      async blob({ verify = false, type = "" } = {}) {
        const head = new DataView(await archive.slice(localAt, localAt + 30).arrayBuffer());
        if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50)
          throw new ZipError(`“${name}” is damaged in this backup.`);
        const start = localAt + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        let out = archive.slice(start, start + csize, type);
        if (method === 8) {
          if (typeof DecompressionStream !== "function")
            throw new ZipError("This browser can’t read compressed backups.");
          out = await new Response(out.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
          out = type ? new Blob([out], { type }) : out;
        } else if (method !== 0) throw new ZipError(`“${name}” is compressed in a way Ream can’t read.`);
        if (out.size !== size) throw new ZipError(`“${name}” is damaged in this backup.`);
        if (verify && (await crc32Blob(out)) !== crc)
          throw new ZipError(`“${name}” is damaged in this backup.`);
        return out;
      },
    });
  }
  return files;
}
