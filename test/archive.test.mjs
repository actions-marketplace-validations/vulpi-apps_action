import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import zlib from "node:zlib";
import {
	extractBinaryFromArchive,
	listZipEntries,
	validateArchiveEntryPath,
} from "../src/archive.mjs";
import { ActionError } from "../src/errors.mjs";

const tempDirs = [];

function makeTempDir() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vulpi-action-arch-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
	}
});

/**
 * Create a minimal valid stored (method 0) ZIP archive in pure Node.js.
 */
function createMinimalZip(filePath, entries) {
	const localParts = [];
	const centralParts = [];
	let offset = 0;

	for (const { name, data } of entries) {
		const nameBuf = Buffer.from(name, "utf8");
		const dataBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
		const crc = zlib.crc32(dataBuf);

		const local = Buffer.alloc(30 + nameBuf.length);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0, 6);
		local.writeUInt16LE(0, 8);
		local.writeUInt16LE(0, 10);
		local.writeUInt16LE(0, 12);
		local.writeUInt32LE(crc >>> 0, 14);
		local.writeUInt32LE(dataBuf.length, 18);
		local.writeUInt32LE(dataBuf.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		local.writeUInt16LE(0, 28);
		nameBuf.copy(local, 30);
		localParts.push(local, dataBuf);

		const central = Buffer.alloc(46 + nameBuf.length);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(0, 8);
		central.writeUInt16LE(0, 10);
		central.writeUInt16LE(0, 12);
		central.writeUInt16LE(0, 14);
		central.writeUInt32LE(crc >>> 0, 16);
		central.writeUInt32LE(dataBuf.length, 20);
		central.writeUInt32LE(dataBuf.length, 24);
		central.writeUInt16LE(nameBuf.length, 28);
		central.writeUInt16LE(0, 30);
		central.writeUInt16LE(0, 32);
		central.writeUInt16LE(0, 34);
		central.writeUInt16LE(0, 36);
		central.writeUInt32LE(0, 38);
		central.writeUInt32LE(offset, 42);
		nameBuf.copy(central, 46);
		centralParts.push(central);

		offset += local.length + dataBuf.length;
	}

	const cdBuf = Buffer.concat(centralParts);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(0, 4);
	eocd.writeUInt16LE(0, 6);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	eocd.writeUInt16LE(0, 20);

	fs.writeFileSync(filePath, Buffer.concat([...localParts, cdBuf, eocd]));
}

describe("archive", () => {
	it("rejects path traversal and absolute archive entries", () => {
		assert.equal(validateArchiveEntryPath("./bin/vulpi"), "bin/vulpi");
		for (const bad of ["../evil", "bin/../../evil", "/etc/passwd", "C:\\Windows\\cmd.exe", ""]) {
			assert.throws(
				() => validateArchiveEntryPath(bad),
				(err) => err instanceof ActionError && err.code === "UNSAFE_ARCHIVE_ENTRY",
			);
		}
	});

	it("extracts vulpi binary from .tar.gz archives", () => {
		const dir = makeTempDir();
		const srcDir = path.join(dir, "src");
		fs.mkdirSync(srcDir, { recursive: true });
		fs.writeFileSync(path.join(srcDir, "vulpi"), "#!/bin/sh\necho ok\n", { mode: 0o755 });

		const tgz = path.join(dir, "vulpi.tar.gz");
		const tarRes = spawnSync("tar", ["-czf", tgz, "-C", srcDir, "vulpi"], { encoding: "utf8" });
		assert.equal(tarRes.status, 0, tarRes.stderr);

		const outDir = path.join(dir, "out");
		const extracted = extractBinaryFromArchive(tgz, outDir, "vulpi");
		assert.equal(extracted, path.join(outDir, "vulpi"));
		assert.equal(fs.readFileSync(extracted, "utf8"), "#!/bin/sh\necho ok\n");
	});

	it("lists and rejects unsafe ZIP path traversal entries before extraction", () => {
		const dir = makeTempDir();
		const badZip = path.join(dir, "bad.zip");
		createMinimalZip(badZip, [{ name: "../../evil/vulpi.exe", data: "MZ" }]);
		assert.deepEqual(listZipEntries(badZip), ["../../evil/vulpi.exe"]);

		assert.throws(
			() => extractBinaryFromArchive(badZip, path.join(dir, "out"), "vulpi.exe"),
			(err) => err instanceof ActionError && err.code === "UNSAFE_ARCHIVE_ENTRY",
		);
	});

	it("extracts vulpi.exe safely from a clean ZIP archive", () => {
		const dir = makeTempDir();
		const zipPath = path.join(dir, "vulpi-win.zip");
		createMinimalZip(zipPath, [{ name: "bin/vulpi.exe", data: "MZ-stub" }]);

		const outDir = path.join(dir, "out");
		const extracted = extractBinaryFromArchive(zipPath, outDir, "vulpi.exe");
		assert.equal(extracted, path.join(outDir, "vulpi.exe"));
		assert.equal(fs.readFileSync(extracted, "utf8"), "MZ-stub");
	});
});
