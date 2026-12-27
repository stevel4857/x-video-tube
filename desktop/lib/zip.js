// Minimal ZIP reader/writer for Desktop plugin installs. No extra packages.
// Extraction rejects zip-slip paths and never writes outside the destination.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const MAX_ZIP_BYTES = 80 * 1024 * 1024;
const MAX_ENTRY_BYTES = 40 * 1024 * 1024;
const MAX_ENTRIES = 400;

function findEocd(buf) {
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  return -1;
}

function safeJoin(root, entryName) {
  const normalized = String(entryName || "").replace(/\\/g, "/");
  if (!normalized || normalized.includes("\0")) {
    throw new Error("Plugin archive has an unsafe path.");
  }
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error("Plugin archive has an unsafe path.");
  }
  const parts = normalized.split("/").filter((part) => part && part !== ".");
  if (!parts.length || parts.some((part) => part === "..")) {
    throw new Error("Plugin archive has an unsafe path.");
  }
  const dest = path.resolve(root, ...parts);
  const base = path.resolve(root);
  if (dest !== base && !dest.startsWith(base + path.sep)) {
    throw new Error("Plugin archive has an unsafe path.");
  }
  return dest;
}

function assertEntryBytes(size) {
  if (size > MAX_ENTRY_BYTES) {
    throw new Error("Plugin archive contains a file that is too large.");
  }
}

function inflateEntry(method, compressed, uncompressedSize) {
  if (method === 0) {
    assertEntryBytes(compressed.length);
    return Buffer.from(compressed);
  }
  if (method === 8) {
    let out;
    try {
      out = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_ENTRY_BYTES });
    } catch (err) {
      if (err && (err.code === "ERR_BUFFER_TOO_LARGE" || /maxOutputLength|too large|memory/i.test(String(err.message || "")))) {
        throw new Error("Plugin archive contains a file that is too large.");
      }
      throw err;
    }
    assertEntryBytes(out.length);
    if (uncompressedSize && out.length !== uncompressedSize) {
      throw new Error("Plugin archive is damaged.");
    }
    return out;
  }
  throw new Error("Plugin archive uses an unsupported compression method.");
}

function readZipEntries(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.length > MAX_ZIP_BYTES) throw new Error("Plugin archive is too large.");
  const eocd = findEocd(buf);
  if (eocd < 0) throw new Error("That file is not a plugin zip.");
  const count = buf.readUInt16LE(eocd + 10);
  const centralSize = buf.readUInt32LE(eocd + 12);
  const centralOffset = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES) throw new Error("Plugin archive has too many files.");
  if (centralOffset + centralSize > buf.length) throw new Error("Plugin archive is damaged.");

  const entries = [];
  let offset = centralOffset;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== SIG_CENTRAL) {
      throw new Error("Plugin archive is damaged.");
    }
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.slice(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;
    if (uncompressedSize > MAX_ENTRY_BYTES || compressedSize > MAX_ENTRY_BYTES) {
      throw new Error("Plugin archive contains a file that is too large.");
    }
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== SIG_LOCAL) {
      throw new Error("Plugin archive is damaged.");
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) throw new Error("Plugin archive is damaged.");
    const directory = name.endsWith("/");
    const data = directory ? Buffer.alloc(0) : inflateEntry(method, buf.slice(dataStart, dataEnd), uncompressedSize);
    entries.push({ name, directory, data });
  }
  return entries;
}

function extractZip(buf, destDir) {
  const root = path.resolve(destDir);
  fs.mkdirSync(root, { recursive: true });
  const entries = readZipEntries(buf);
  for (const entry of entries) {
    const dest = safeJoin(root, entry.name);
    if (entry.directory) {
      fs.mkdirSync(dest, { recursive: true });
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.data);
  }
  return root;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { dosTime, dosDate };
}

function buildZip(files) {
  const chunks = [];
  const centrals = [];
  let offset = 0;
  const { dosTime, dosDate } = dosDateTime();
  for (const file of files) {
    const name = Buffer.from(String(file.name).replace(/\\/g, "/"), "utf8");
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data || ""), "utf8");
    const compressed = file.store ? data : zlib.deflateRawSync(data);
    const method = file.store ? 0 : 8;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(SIG_CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, name]));
    offset += local.length + name.length + compressed.length;
  }
  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralDir, eocd]);
}

module.exports = {
  extractZip,
  readZipEntries,
  safeJoin,
  buildZip,
  MAX_ZIP_BYTES,
  MAX_ENTRY_BYTES
};
