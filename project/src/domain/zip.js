// A small ZIP writer, shared by the server and the web client. Files are stored as they are, without compression.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const UTF8_NAMES = 0x0800;
const DAY = 0x21; // 1980-01-01: the same content always gives the same file

/** `files` is [{ name, data: Uint8Array }]. */
export function zip(files) {
  const parts = [];
  const index = [];
  let at = 0;
  const add = (list, size, write) => { const b = new Uint8Array(size); write(new DataView(b.buffer)); list.push(b); return b; };
  for (const { name, data } of files) {
    const label = new TextEncoder().encode(name);
    const crc = crc32(data);
    // From «version needed» to «extra length», the same 26 bytes stand in both headers.
    const common = (v, from) => {
      [20, UTF8_NAMES, 0, 0, DAY].forEach((n, i) => v.setUint16(from + i * 2, n, true));
      [crc, data.length, data.length].forEach((n, i) => v.setUint32(from + 10 + i * 4, n, true));
      v.setUint16(from + 22, label.length, true);
    };
    const start = at;
    add(parts, 30, (v) => { v.setUint32(0, 0x04034b50, true); common(v, 4); });
    parts.push(label, data);
    at += 30 + label.length + data.length;
    add(index, 46, (v) => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, start, true); });
    index.push(label);
  }
  const size = index.reduce((n, b) => n + b.length, 0);
  add(index, 22, (v) => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true); });
  const all = [...parts, ...index];
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  let to = 0;
  for (const b of all) { out.set(b, to); to += b.length; }
  return out;
}
/** A name that every system accepts, and that is not used yet in `taken`. */
export function fileName(name, extension, taken = new Set()) {
  const base = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80) || 'ملف';
  let full = `${base}${extension}`;
  for (let i = 2; taken.has(full.toLowerCase()); i += 1) full = `${base} (${i})${extension}`;
  taken.add(full.toLowerCase());
  return full;
}
