import { describe, expect, it } from "vitest";

import { calculateBuyMarketPrice } from "../../../src/order-builder/helpers";
import { type OrderSummary, OrderType } from "../../../src/types";

describe("calculateBuyMarketPrice FOK", () => {
	it("empty orderbook", () => {
		expect(() => calculateBuyMarketPrice([], 100, OrderType.FOK)).toThrow("no match");
	});
	it("not enough", () => {
		const positions = [
			{ price: "0.5", size: "100" },
			{ price: "0.4", size: "100" },
		] as OrderSummary[];
		expect(() => calculateBuyMarketPrice(positions, 100, OrderType.FOK)).toThrow("no match");
	});
	it("ok", () => {
		let positions = [
			{ price: "0.5", size: "100" },
			{ price: "0.4", size: "100" },
			{ price: "0.3", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 100, OrderType.FOK)).toBe(0.5);

		positions = [
			{ price: "0.5", size: "100" },
			{ price: "0.4", size: "200" },
			{ price: "0.3", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 100, OrderType.FOK)).toBe(0.4);

		positions = [
			{ price: "0.5", size: "120" },
			{ price: "0.4", size: "100" },
			{ price: "0.3", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 100, OrderType.FOK)).toBe(0.5);

		positions = [
			{ price: "0.5", size: "200" },
			{ price: "0.4", size: "100" },
			{ price: "0.3", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 100, OrderType.FOK)).toBe(0.5);
	});
});

describe("calculateBuyMarketPrice FAK", () => {
	it("empty orderbook", () => {
		expect(() => calculateBuyMarketPrice([], 100, OrderType.FAK)).toThrow("no match");
	});
	it("not enough", () => {
		let positions = [
			{ price: "0.5", size: "100" },
			{ price: "0.4", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 100, OrderType.FAK)).toBe(0.5);
		positions = [
			{ price: "0.6", size: "100" },
			{ price: "0.55", size: "100" },
			{ price: "0.5", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 200, OrderType.FAK)).toBe(0.6);
	});
	it("ok", () => {
		let positions = [
			{ price: "0.5", size: "100" },
			{ price: "0.4", size: "100" },
			{ price: "0.3", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 100, OrderType.FAK)).toBe(0.5);

		positions = [
			{ price: "0.5", size: "100" },
			{ price: "0.4", size: "200" },
			{ price: "0.3", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 100, OrderType.FAK)).toBe(0.4);

		positions = [
			{ price: "0.5", size: "120" },
			{ price: "0.4", size: "100" },
			{ price: "0.3", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 100, OrderType.FAK)).toBe(0.5);

		positions = [
			{ price: "0.5", size: "200" },
			{ price: "0.4", size: "100" },
			{ price: "0.3", size: "100" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 100, OrderType.FAK)).toBe(0.5);
	});
});

describe("calculateBuyMarketPrice exact liquidity", () => {
	it("FOK fills when the asks add up to exactly the amount", () => {
		// 321.4 * 0.5 + 336.2 * 0.5 = 328.8, but the float sum is 328.79999999999995
		const positions = [
			{ price: "0.5", size: "321.4" },
			{ price: "0.5", size: "336.2" },
		] as OrderSummary[];
		expect(calculateBuyMarketPrice(positions, 328.8, OrderType.FOK)).toBe(0.5);
	});
});
