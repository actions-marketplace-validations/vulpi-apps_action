/**
 * Structured error class for vulpi-apps/action diagnostics.
 */
export class ActionError extends Error {
	/**
	 * @param {string} code
	 * @param {string} message
	 * @param {Record<string, unknown>} [details]
	 */
	constructor(code, message, details = {}) {
		super(message);
		this.name = "ActionError";
		this.code = code;
		this.details = details;
	}
}
