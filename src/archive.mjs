import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ActionError } from "./errors.mjs";

/**
 * Validate an archive entry path against directory traversal and unsafe absolute paths.
 * @param {string} entryPath
 * @returns {string} Normalized POSIX-like relative entry path
 */
export function validateArchiveEntryPath(entryPath) {
	if (typeof entryPath !== "string" || entryPath.length === 0) {
		throw new ActionError("UNSAFE_ARCHIVE_ENTRY", "Archive contains an empty entry path.");
	}
	if (entryPath.includes("\0")) {
		throw new ActionError("UNSAFE_ARCHIVE_ENTRY", `Archive entry contains NUL byte: "${entryPath}".`);
	}
	const normalized = entryPath.replace(/\\/g, "/");
	if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
		throw new ActionError("UNSAFE_ARCHIVE_ENTRY", `Archive contains an absolute path entry: "${entryPath}".`);
	}
	const cleaned = normalized.replace(/^\.\//, "");
	const segments = cleaned.split("/").filter((seg) => seg.length > 0);
	if (segments.some((seg) => seg === "..")) {
		throw new ActionError("UNSAFE_ARCHIVE_ENTRY", `Archive entry escapes destination directory: "${entryPath}".`);
	}
	return cleaned;
}

/**
 * Parse ZIP central directory entry filenames using pure Node.js Buffer scanning.
 * Works identically across Linux, macOS, and Windows without external tools.
 * @param {string} zipPath
 * @returns {string[]}
 */
export function listZipEntries(zipPath) {
	const buf = fs.readFileSync(zipPath);
	// Find End of Central Directory record (signature 0x06054b50) scanning from end
	const minOffset = Math.max(0, buf.length - 65557);
	let eocdOffset = -1;
	for (let i = buf.length - 22; i >= minOffset; i -= 1) {
		if (buf.readUInt32LE(i) === 0x06054b50) {
			eocdOffset = i;
			break;
		}
	}
	if (eocdOffset === -1) {
		throw new ActionError("ARCHIVE_EXTRACTION_FAILED", `Invalid ZIP archive (missing EOCD): "${zipPath}".`);
	}
	const totalEntries = buf.readUInt16LE(eocdOffset + 10);
	const cdOffset = buf.readUInt32LE(eocdOffset + 16);
	const entries = [];
	let pos = cdOffset;
	for (let i = 0; i < totalEntries; i += 1) {
		if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
			throw new ActionError("ARCHIVE_EXTRACTION_FAILED", `Corrupt ZIP central directory in "${zipPath}".`);
		}
		const nameLen = buf.readUInt16LE(pos + 28);
		const extraLen = buf.readUInt16LE(pos + 30);
		const commentLen = buf.readUInt16LE(pos + 32);
		const nameStart = pos + 46;
		const nameEnd = nameStart + nameLen;
		if (nameEnd > buf.length) {
			throw new ActionError("ARCHIVE_EXTRACTION_FAILED", `Truncated ZIP entry header in "${zipPath}".`);
		}
		entries.push(buf.toString("utf8", nameStart, nameEnd));
		pos = nameEnd + extraLen + commentLen;
	}
	return entries;
}

/**
 * List archive entries for `.tar.gz`, `.tgz`, or `.zip`.
 * @param {string} archivePath
 * @returns {string[]}
 */
export function listArchiveEntries(archivePath) {
	const lower = archivePath.toLowerCase();
	if (lower.endsWith(".zip")) {
		return listZipEntries(archivePath);
	}
	if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
		const res = spawnSync("tar", ["-tzf", archivePath], { encoding: "utf8" });
		if (res.status !== 0) {
			throw new ActionError(
				"ARCHIVE_EXTRACTION_FAILED",
				`Failed to list tar.gz archive "${archivePath}": ${res.stderr || res.error?.message || `exit ${res.status}`}`,
			);
		}
		return res.stdout
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean);
	}
	throw new ActionError("ARCHIVE_EXTRACTION_FAILED", `Unsupported archive extension: "${archivePath}".`);
}

function selectBinaryEntry(entries, binaryName) {
	const cleaned = entries.map((e) => validateArchiveEntryPath(e));
	const candidates = cleaned.filter((entry) => {
		if (entry.endsWith("/")) return false;
		const base = path.posix.basename(entry);
		return base === binaryName;
	});
	if (candidates.length === 0) {
		return null;
	}
	// Prefer exact root `<binaryName>`, then `bin/<binaryName>`, then shortest path.
	candidates.sort((a, b) => {
		const rank = (val) => (val === binaryName ? 0 : val === `bin/${binaryName}` ? 1 : 2);
		const rDiff = rank(a) - rank(b);
		if (rDiff !== 0) return rDiff;
		return a.length - b.length;
	});
	return candidates[0];
}

function extractArchiveToDir(archivePath, destDir, platform = process.platform) {
	const lower = archivePath.toLowerCase();
	if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
		const res = spawnSync("tar", ["-xzf", archivePath, "-C", destDir], { encoding: "utf8" });
		if (res.status !== 0) {
			throw new ActionError(
				"ARCHIVE_EXTRACTION_FAILED",
				`Failed to extract "${archivePath}": ${res.stderr || res.error?.message || `exit ${res.status}`}`,
			);
		}
		return;
	}
	if (lower.endsWith(".zip")) {
		if (platform === "win32") {
			const bsdtar = spawnSync("tar", ["-xf", archivePath, "-C", destDir], { encoding: "utf8" });
			if (bsdtar.status === 0) return;
			const pwsh = spawnSync(
				"pwsh",
				[
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					`Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
				],
				{ encoding: "utf8" },
			);
			if (pwsh.status === 0) return;
			throw new ActionError(
				"ARCHIVE_EXTRACTION_FAILED",
				`Failed to extract ZIP "${archivePath}" on Windows: ${pwsh.stderr || bsdtar.stderr || "unknown error"}`,
			);
		}

		const unzip = spawnSync("unzip", ["-q", "-o", archivePath, "-d", destDir], { encoding: "utf8" });
		if (unzip.status === 0) return;

		const py = spawnSync("python3", ["-m", "zipfile", "-e", archivePath, destDir], { encoding: "utf8" });
		if (py.status === 0) return;

		const bsdtar = spawnSync("tar", ["-xf", archivePath, "-C", destDir], { encoding: "utf8" });
		if (bsdtar.status === 0) return;

		throw new ActionError(
			"ARCHIVE_EXTRACTION_FAILED",
			`Failed to extract ZIP "${archivePath}": ${unzip.stderr || py.stderr || bsdtar.stderr || "no unzip/python3/tar extractor succeeded"}`,
		);
	}
	throw new ActionError("ARCHIVE_EXTRACTION_FAILED", `Unsupported archive extension: "${archivePath}".`);
}

/**
 * Safely validate and extract `binaryName` (`vulpi` or `vulpi.exe`) from `archivePath` into `destDir`.
 * @param {string} archivePath
 * @param {string} destDir
 * @param {string} binaryName
 * @param {{ platform?: string }} [options]
 * @returns {string} Path to extracted binary in `destDir`
 */
export function extractBinaryFromArchive(archivePath, destDir, binaryName, options = {}) {
	const platform = options.platform ?? process.platform;
	const entries = listArchiveEntries(archivePath);
	const chosen = selectBinaryEntry(entries, binaryName);
	if (!chosen) {
		throw new ActionError(
			"ARCHIVE_EXTRACTION_FAILED",
			`Binary "${binaryName}" was not found inside archive "${path.basename(archivePath)}". Entries: ${entries.slice(0, 15).join(", ")}.`,
			{ archivePath, binaryName, entries },
		);
	}

	const staging = fs.mkdtempSync(path.join(os.tmpdir(), "vulpi-extract-"));
	try {
		extractArchiveToDir(archivePath, staging, platform);
		const extractedPath = path.resolve(staging, chosen);
		const resolvedStaging = path.resolve(staging) + path.sep;
		if (!extractedPath.startsWith(resolvedStaging)) {
			throw new ActionError(
				"UNSAFE_ARCHIVE_ENTRY",
				`Extracted path "${extractedPath}" escapes staging directory.`,
			);
		}
		if (!fs.existsSync(extractedPath)) {
			throw new ActionError(
				"ARCHIVE_EXTRACTION_FAILED",
				`Selected binary entry "${chosen}" was missing after extraction.`,
			);
		}
		const stat = fs.lstatSync(extractedPath);
		if (stat.isSymbolicLink() || !stat.isFile()) {
			throw new ActionError(
				"UNSAFE_ARCHIVE_ENTRY",
				`Refusing non-regular file or symlink for binary entry "${chosen}".`,
			);
		}

		fs.mkdirSync(destDir, { recursive: true });
		const finalPath = path.join(destDir, binaryName);
		fs.copyFileSync(extractedPath, finalPath);
		if (platform !== "win32") {
			fs.chmodSync(finalPath, 0o755);
		}
		return finalPath;
	} finally {
		fs.rmSync(staging, { recursive: true, force: true });
	}
}
