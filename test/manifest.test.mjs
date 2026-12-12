import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { ActionError } from "../src/errors.mjs";
import {
	buildUpdaterManifest,
	canonicalUpdaterPayload,
	deriveKeyIdFromPublicKeyRaw,
	readProjectMeta,
	signUpdaterManifest,
	verifyUpdaterManifestSignature,
} from "../src/manifest.mjs";

const tempDirs = [];

function makeTempDir() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vulpi-action-manifest-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
	}
});

describe("manifest", () => {
	it("reads project metadata from vulpi.config.json and v.mod", () => {
		const dir = makeTempDir();
		fs.writeFileSync(
			path.join(dir, "v.mod"),
			"Module {\n\tname: 'demo_app'\n\tdescription: 'Demo'\n\tversion: '0.4.2'\n}\n",
		);
		assert.deepEqual(readProjectMeta(dir), {
			name: "demo_app",
			version: "0.4.2",
			description: "Demo",
		});

		fs.writeFileSync(
			path.join(dir, "vulpi.config.json"),
			JSON.stringify({ name: "desktop_demo", version: "1.2.3" }),
		);
		assert.equal(readProjectMeta(dir).name, "desktop_demo");
		assert.equal(readProjectMeta(dir).version, "1.2.3");
	});

	it("produces ADR-0008 canonical payload and signs/verifies Ed25519 manifest", () => {
		const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
		const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" });
		const spki = publicKey.export({ format: "der", type: "spki" });
		const seedHex = pkcs8.subarray(pkcs8.length - 32).toString("hex");
		const rawPub = spki.subarray(spki.length - 32);
		const pubHex = rawPub.toString("hex");

		const manifest = buildUpdaterManifest({
			version: "v1.2.3",
			artifacts: [
				{ path: "release/demo", sha256: "b".repeat(64) },
				{ path: "demo_1.2.3_amd64.deb", sha256: "a".repeat(64) },
			],
			channel: "stable",
			githubRepository: "vulpi-apps/demo",
			signingKeyHex: seedHex,
		});

		assert.equal(manifest.version, "1.2.3");
		assert.equal(manifest.url, "https://github.com/vulpi-apps/demo/releases/download/v1.2.3/demo_1.2.3_amd64.deb");
		assert.equal(manifest.sha256, "a".repeat(64));
		assert.equal(manifest.channel, "stable");
		assert.equal(manifest.key_id, deriveKeyIdFromPublicKeyRaw(rawPub));
		assert.equal(
			canonicalUpdaterPayload(manifest),
			`vulpi-update-manifest-v1\nversion=1.2.3\nsha256=${"a".repeat(64)}\nchannel=stable\n`,
		);
		assert.equal(verifyUpdaterManifestSignature(manifest, pubHex), true);

		// Also verify 64-byte private key (seed + pub) compatibility with vulpi/updater
		const signed64 = signUpdaterManifest(
			{ version: "1.2.3", url: manifest.url, sha256: manifest.sha256, channel: "stable" },
			`${seedHex}${pubHex}`,
		);
		assert.equal(signed64.signature, manifest.signature);
		assert.equal(verifyUpdaterManifestSignature({ ...manifest, version: "9.9.9" }, pubHex), false);
	});

	it("rejects non-HTTPS updater base URLs and empty artifact lists", () => {
		assert.throws(
			() =>
				buildUpdaterManifest({
					version: "1.0.0",
					artifacts: [{ path: "app.deb", sha256: "a".repeat(64) }],
					baseUrl: "http://insecure.example.com/releases",
				}),
			(err) => err instanceof ActionError && err.code === "MANIFEST_ERROR",
		);
		assert.throws(
			() =>
				buildUpdaterManifest({
					version: "1.0.0",
					artifacts: [],
					baseUrl: "https://example.com/releases",
				}),
			(err) => err instanceof ActionError && err.code === "MANIFEST_ERROR",
		);
	});
});
