const SCALE = 18;
const SCALE_FACTOR = 10n ** BigInt(SCALE);

/**
 * Parses a decimal number (as the API sends it, or a JS number) into a bigint
 * scaled by 10^18, so order book levels can be summed without float error.
 */
export const toScaledBigInt = (value: string | number): bigint => {
	let s = typeof value === "number" ? value.toString() : value.trim();
	if (/e/i.test(s)) {
		s = Number(s).toFixed(SCALE);
	}
	const negative = s.startsWith("-");
	if (negative) {
		s = s.slice(1);
	}
	const [whole, fraction = ""] = s.split(".");
	const scaled =
		BigInt(whole || "0") * SCALE_FACTOR +
		BigInt(fraction.padEnd(SCALE, "0").slice(0, SCALE) || "0");
	return negative ? -scaled : scaled;
};

export { SCALE_FACTOR };
