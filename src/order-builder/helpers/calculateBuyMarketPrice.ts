import { type OrderSummary, OrderType } from "../../types/index.js";
import { SCALE_FACTOR, toScaledBigInt } from "./exactDecimal.js";

/**
 * calculateBuyMarketPrice calculates the market price to buy a $$ amount
 * @param positions
 * @param amountToMatch worth to buy
 * @returns
 */
export const calculateBuyMarketPrice = (
	positions: OrderSummary[],
	amountToMatch: number,
	orderType: OrderType,
) => {
	if (!positions.length) {
		throw new Error("no match");
	}
	// Sum as exact fixed-point (size * price carries two scale factors): float sums like
	// 160.7 + 168.1 land just below the real total and would make an exactly fillable
	// FOK order look unfillable.
	const target = toScaledBigInt(amountToMatch) * SCALE_FACTOR;
	let sum = 0n;
	/*
    Asks:
    [
        { price: '0.6', size: '100' },
        { price: '0.55', size: '100' },
        { price: '0.5', size: '100' }
    ]
    So, if the amount to match is $150 that will be reached at first position so price will be 0.6
    */
	for (let i = positions.length - 1; i >= 0; i--) {
		const p = positions[i];
		sum += toScaledBigInt(p.size) * toScaledBigInt(p.price);
		if (sum >= target) {
			return parseFloat(p.price);
		}
	}
	if (orderType === OrderType.FOK) {
		throw new Error("no match");
	}
	return parseFloat(positions[0].price);
};
