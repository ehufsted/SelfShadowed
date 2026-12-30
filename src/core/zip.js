// A minimal zip writer: stored (uncompressed) entries, no libraries. The cut
// files are text and small, so one zip per export is worth more than the few
// kB deflate would save, and browsers ask before (or block) several downloads
// in a row.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (the zip and PNG one) of bytes. */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A Date as DOS time and date (local time, 2 s resolution, from 1980). */
function dosTime(d) {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * @param {Array<{name: string, data: string|Uint8Array}>} files  text is stored as UTF-8
 * @param {Date} when  the entries' modified time
 * @returns {Uint8Array} the zip
 */
export function makeZip(files, when = new Date()) {
  const enc = new TextEncoder(), { time, date } = dosTime(when);
  const locals = [], centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    // version 2.0, flag bit 11 (names are UTF-8), stored
    const head = (sig, central) => {
      const b = new DataView(new ArrayBuffer(central ? 46 : 30));
      let p = 0;
      const u16 = (v) => { b.setUint16(p, v, true); p += 2; };
      const u32 = (v) => { b.setUint32(p, v, true); p += 4; };
      u32(sig);
      if (central) u16(20);
      u16(20); u16(0x0800); u16(0); u16(time); u16(date);
      u32(crc); u32(data.length); u32(data.length);
      u16(name.length); u16(0);
      if (central) { u16(0); u16(0); u16(0); u32(0); u32(offset); }
      return new Uint8Array(b.buffer);
    };
    const local = head(0x04034b50, false);
    locals.push(local, name, data);
    centrals.push(head(0x02014b50, true), name);
    offset += local.length + name.length + data.length;
  }
  const cdSize = centrals.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((a, b) => a + b.length, 0));
  let p = 0;
  for (const b of parts) { out.set(b, p); p += b.length; }
  return out;
}

/** The entries of a zip makeZip wrote: [{name, data: Uint8Array}] (for the tests). */
export function readZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), dec = new TextDecoder();
  let e = bytes.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  const n = v.getUint16(e + 10, true), out = [];
  let p = v.getUint32(e + 16, true);
  for (let k = 0; k < n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('bad central directory');
    const crc = v.getUint32(p + 16, true), size = v.getUint32(p + 20, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
    const at = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nl));
    const lnl = v.getUint16(at + 26, true), lxl = v.getUint16(at + 28, true);
    const data = bytes.subarray(at + 30 + lnl + lxl, at + 30 + lnl + lxl + size);
    out.push({ name, data, crcOk: crc32(data) === crc });
    p += 46 + nl + xl + cl;
  }
  return out;
}
