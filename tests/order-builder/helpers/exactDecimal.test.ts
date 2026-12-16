import { describe, expect, it } from "vitest";

import { SCALE_FACTOR, toScaledBigInt } from "../../../src/order-builder/helpers/exactDecimal";

describe("toScaledBigInt", () => {
	it("parses API decimal strings exactly", () => {
		expect(toScaledBigInt("160.7")).toBe((1607n * SCALE_FACTOR) / 10n);
		expect(toScaledBigInt("134886.638556")).toBe(134886638556n * 10n ** 12n);
		expect(toScaledBigInt("0")).toBe(0n);
		expect(toScaledBigInt(".5")).toBe(SCALE_FACTOR / 2n);
	});
	it("parses numbers, including exponent notation", () => {
		expect(toScaledBigInt(328.8)).toBe((3288n * SCALE_FACTOR) / 10n);
		expect(toScaledBigInt(1e-7)).toBe(10n ** 11n);
		expect(toScaledBigInt(-1.5)).toBe((-15n * SCALE_FACTOR) / 10n);
	});
});
