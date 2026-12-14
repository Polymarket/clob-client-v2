import { describe, expect, it } from "vitest";
import { MarketBookSync } from "../../src/book-sync.js";
import type { OrderBookSummary } from "../../src/types/clob.js";
import { generateOrderBookSummaryHash } from "../../src/utilities.js";

const EPOCH_1 = "11111111-2222-4333-8444-555555555555";
const EPOCH_2 = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("MarketBookSync", () => {
	it("anchors quiet markets at seq 0 and applies seq 1", () => {
		const sync = new MarketBookSync("0xmarket1");
		const res = sync.onBook({
			market: "0xmarket1",
			asset_id: "100",
			bids: [{ price: "0.45", size: "10" }],
			asks: [],
			epoch: EPOCH_1,
			seq: 0,
		});
		expect(res.action).toBe("applied");
		expect(sync.seq).toBe(0);

		const delta = sync.onPriceChange({
			market: "0xmarket1",
			price_changes: [
				{ asset_id: "100", price: "0.46", size: "20", side: "BUY", epoch: EPOCH_1, seq: 1 },
				{
					asset_id: "101",
					price: "0.54",
					size: "20",
					side: "SELL",
					epoch: EPOCH_1,
					seq: 1,
				},
			],
		});
		expect(delta.action).toBe("applied");
		expect(sync.seq).toBe(1);
		expect(sync.getBook("100")?.bids.get("0.46")).toBe("20");
	});

	it("buffers deltas, drops <= snapshot.seq, and replays contiguous deltas", () => {
		const sync = new MarketBookSync("0xmarket1");
		expect(
			sync.onPriceChange({
				market: "0xmarket1",
				price_changes: [
					{
						asset_id: "100",
						price: "0.40",
						size: "5",
						side: "BUY",
						epoch: EPOCH_1,
						seq: 9,
					},
				],
			}).action,
		).toBe("buffered");
		sync.onPriceChange({
			market: "0xmarket1",
			price_changes: [
				{
					asset_id: "100",
					price: "0.41",
					size: "15",
					side: "BUY",
					epoch: EPOCH_1,
					seq: 10,
				},
			],
		});
		sync.onPriceChange({
			market: "0xmarket1",
			price_changes: [
				{
					asset_id: "100",
					price: "0.42",
					size: "25",
					side: "BUY",
					epoch: EPOCH_1,
					seq: 11,
				},
			],
		});

		const res = sync.onBook({
			market: "0xmarket1",
			asset_id: "100",
			bids: [{ price: "0.41", size: "15" }],
			asks: [],
			epoch: EPOCH_1,
			seq: 10,
		});
		expect(res.action).toBe("applied");
		expect(sync.seq).toBe(11);
		expect(sync.getBook("100")?.bids.get("0.40")).toBeUndefined();
		expect(sync.getBook("100")?.bids.get("0.42")).toBe("25");
	});

	it("signals snapshot_lagged when first buffered delta skips past snapshot.seq + 1", () => {
		const sync = new MarketBookSync("0xmarket1");
		sync.onPriceChange({
			market: "0xmarket1",
			price_changes: [
				{
					asset_id: "100",
					price: "0.50",
					size: "10",
					side: "BUY",
					epoch: EPOCH_1,
					seq: 15,
				},
			],
		});
		const res = sync.onBook({
			market: "0xmarket1",
			asset_id: "100",
			bids: [],
			asks: [],
			epoch: EPOCH_1,
			seq: 10,
		});
		expect(res.action).toBe("needs_resync");
		expect(res.reason).toBe("snapshot_lagged");
	});

	it("allows equal seq on trade book frames and resyncs on gaps or epoch change", () => {
		const sync = new MarketBookSync("0xmarket1");
		sync.onBook({
			market: "0xmarket1",
			asset_id: "100",
			bids: [],
			asks: [],
			epoch: EPOCH_1,
			seq: 5,
		});
		sync.onPriceChange({
			market: "0xmarket1",
			price_changes: [
				{ asset_id: "100", price: "0.50", size: "0", side: "BUY", epoch: EPOCH_1, seq: 6 },
			],
		});

		expect(
			sync.onBook({
				market: "0xmarket1",
				asset_id: "100",
				bids: [],
				asks: [],
				epoch: EPOCH_1,
				seq: 6,
			}).action,
		).toBe("applied");

		const gap = sync.onPriceChange({
			market: "0xmarket1",
			price_changes: [
				{ asset_id: "100", price: "0.50", size: "1", side: "BUY", epoch: EPOCH_1, seq: 8 },
			],
		});
		expect(gap.action).toBe("needs_resync");
		expect(gap.reason).toBe("sequence_gap");

		const rollover = sync.onPriceChange({
			market: "0xmarket1",
			price_changes: [
				{ asset_id: "100", price: "0.50", size: "1", side: "BUY", epoch: EPOCH_2, seq: 1 },
			],
		});
		expect(rollover.action).toBe("needs_resync");
		expect(rollover.reason).toBe("epoch_changed");
	});

	it("keeps legacy SHA-1 orderbook hash identical when epoch and seq are present", async () => {
		const base: OrderBookSummary = {
			market: "0xmarket1",
			asset_id: "100",
			timestamp: "1700000000000",
			bids: [{ price: "0.5", size: "10" }],
			asks: [{ price: "0.6", size: "10" }],
			min_order_size: "5",
			tick_size: "0.01",
			neg_risk: false,
			hash: "",
			last_trade_price: "0.55",
		};
		const withSeq: OrderBookSummary = { ...base, epoch: EPOCH_1, seq: 0 };
		expect(await generateOrderBookSummaryHash({ ...withSeq })).toBe(
			await generateOrderBookSummaryHash({ ...base }),
		);
	});
});
