import { readFileSync, writeFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: clear-pe-certificate-entry.mjs <windows-executable>");
  process.exit(2);
}

const data = readFileSync(file);
const peOffset = data.readUInt32LE(0x3c);
if (data.toString("latin1", peOffset, peOffset + 4) !== "PE\0\0") {
  throw new Error(`${file} is not a PE file`);
}
const optionalOffset = peOffset + 24;
const magic = data.readUInt16LE(optionalOffset);
if (magic !== 0x10b && magic !== 0x20b) {
  throw new Error(`${file} has an unsupported optional-header magic ${magic}`);
}
const dataDirectoryOffset = optionalOffset + (magic === 0x20b ? 112 : 96);
const securityDirectoryOffset = dataDirectoryOffset + 4 * 8;
const certificateOffset = data.readUInt32LE(securityDirectoryOffset);
const certificateSize = data.readUInt32LE(securityDirectoryOffset + 4);

if (certificateOffset === 0 && certificateSize === 0) {
  console.log(`${file}: already has no certificate table`);
  process.exit(0);
}
if (certificateOffset + certificateSize > data.length) {
  throw new Error(`${file} has a certificate table outside the file`);
}

// Node's SEA builder appends the application after the signed Node.js PE,
// which makes the inherited certificate table invalid. Point the header at
// no certificate table while keeping the appended SEA payload untouched.
data.writeUInt32LE(0, securityDirectoryOffset);
data.writeUInt32LE(0, securityDirectoryOffset + 4);

// Keep the PE checksum consistent with the appended SEA payload.
const checksumOffset = optionalOffset + 64;
data.writeUInt32LE(0, checksumOffset);
let checksum = 0;
for (let offset = 0; offset < data.length; offset += 2) {
  const word = offset + 1 < data.length ? data.readUInt16LE(offset) : data[offset];
  checksum = (checksum + word) & 0xffff;
  checksum = (checksum & 0xffff) + (checksum >> 16);
}
checksum = ((checksum & 0xffff) + (checksum >> 16) + data.length) >>> 0;
data.writeUInt32LE(checksum, checksumOffset);
writeFileSync(file, data);
console.log(`${file}: cleared certificate table entry (${certificateSize} bytes) and updated the PE checksum`);
