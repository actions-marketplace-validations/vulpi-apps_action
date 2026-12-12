import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	generateChecksumsFile,
	parseChecksumsText,
	parseGitHubDigest,
	resolveExpectedSha256,
	sha256Buffer,
	verifyFileSha256,
} from "../src/checksums.mjs";
import { ActionError } from "../src/errors.mjs";

const tempDirs = [];

function makeTempDir() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vulpi-action-csum-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
	}
});

describe("checksums", () => {
	it("parses SHA256SUMS and sidecar checksum files", () => {
		const hexA = "a".repeat(64);
		const hexB = "B".repeat(64);
		const parsed = parseChecksumsText(
			`# comment\n${hexA}  ./dist/vulpi-linux.tar.gz\n${hexB} *vulpi-win.zip\n`,
		);
		assert.equal(parsed.get("dist/vulpi-linux.tar.gz"), hexA);
		assert.equal(parsed.get("vulpi-linux.tar.gz"), hexA);
		assert.equal(parsed.get("vulpi-win.zip"), hexB.toLowerCase());
	});

	it("parses GitHub Releases sha256 digest field", () => {
		const hex = "ff4a0d6b0a682e4e384a539b56aed9e43c677a912ff21a2f06189f183f9ae83e";
		assert.equal(parseGitHubDigest(`sha256:${hex.toUpperCase()}`), hex);
		assert.equal(parseGitHubDigest("sha512:abc"), null);
		assert.equal(parseGitHubDigest(undefined), null);
	});

	it("resolves expected SHA-256 preferring sidecar/SHA256SUMS then GitHub digest", async () => {
		const sidecarHex = "1".repeat(64);
		const apiHex = "2".repeat(64);
		const res = await resolveExpectedSha256({
			asset: { name: "vulpi.tar.gz", digest: `sha256:${apiHex}` },
			releaseAssets: [
				{ name: "vulpi.tar.gz.sha256", browser_download_url: "https://example/vulpi.tar.gz.sha256" },
			],
			fetchTextFn: async () => `${sidecarHex}  vulpi.tar.gz\n`,
		});
		assert.deepEqual(res, { sha256: sidecarHex, source: "vulpi.tar.gz.sha256" });

		const fallback = await resolveExpectedSha256({
			asset: { name: "vulpi.tar.gz", digest: `sha256:${apiHex}` },
			releaseAssets: [],
		});
		assert.deepEqual(fallback, { sha256: apiHex, source: "github-release-digest" });
	});

	it("verifies matching SHA-256 and throws CHECKSUM_MISMATCH on tampering", () => {
		const dir = makeTempDir();
		const file = path.join(dir, "binary.bin");
		const payload = Buffer.from("vulpi-release-binary");
		fs.writeFileSync(file, payload);
		const expected = sha256Buffer(payload);

		assert.equal(verifyFileSha256(file, expected), expected);
		assert.throws(
			() => verifyFileSha256(file, "0".repeat(64)),
			(err) => {
				assert.ok(err instanceof ActionError);
				assert.equal(err.code, "CHECKSUM_MISMATCH");
				assert.match(err.message, /expected 0{64}/);
				assert.match(err.message, new RegExp(`got ${expected}`));
				return true;
			},
		);
	});

	it("generates deterministic SHA256SUMS excluding itself and updater-manifest.json", () => {
		const dir = makeTempDir();
		fs.mkdirSync(path.join(dir, "release"), { recursive: true });
		fs.writeFileSync(path.join(dir, "release", "app"), "hello");
		fs.writeFileSync(path.join(dir, "app.deb"), "deb-bytes");
		fs.writeFileSync(path.join(dir, "updater-manifest.json"), "{}");

		const { checksumsPath, entries } = generateChecksumsFile(dir);
		assert.equal(entries.length, 2);
		assert.deepEqual(
			entries.map((e) => e.path),
			["app.deb", "release/app"],
		);
		const written = fs.readFileSync(checksumsPath, "utf8");
		assert.equal(
			written,
			`${sha256Buffer(Buffer.from("deb-bytes"))}  app.deb\n${sha256Buffer(Buffer.from("hello"))}  release/app\n`,
		);
	});
});
