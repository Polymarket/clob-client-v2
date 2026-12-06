import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Wallet } from "@ethersproject/wallet";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClobClient } from "../../src/client.js";
import { ApiError } from "../../src/errors.js";
import type { SignedOrderV1 } from "../../src/order-utils/index.js";
import type { OrderResponse, Trade } from "../../src/types/index.js";
import { Chain, OrderType, Side } from "../../src/types/index.js";

const makeClient = (host = "http://localhost:8080", throwOnError = false) =>
	new ClobClient({
		host,
		chain: Chain.AMOY,
		signer: new Wallet("0x0000000000000000000000000000000000000000000000000000000000000001"),
		creds: { key: "key", secret: "c2VjcmV0LXNlY3JldC1zZWNyZXQ=", passphrase: "passphrase" },
		throwOnError,
	});

const makeSignedOrder = (): SignedOrderV1 =>
	({
		salt: "1000",
		maker: "0xmaker",
		signer: "0xsigner",
		taker: "0xtaker",
		tokenId: "123",
		makerAmount: "50",
		takerAmount: "100",
		side: Side.BUY,
		expiration: "0",
		nonce: "0",
		feeRateBps: "0",
		signatureType: 0,
		signature: "0xsig",
	}) as unknown as SignedOrderV1;

const makeOrderResponse = (overrides: Partial<OrderResponse> = {}): OrderResponse => ({
	success: true,
	errorMsg: "",
	orderID: "0xorder",
	status: "matched",
	takingAmount: "100",
	makingAmount: "50",
	...overrides,
});

const makeTrade = (overrides: Partial<Trade> = {}): Trade => ({
	id: "trade-1",
	taker_order_id: "0xorder",
	market: "0xmarket",
	asset_id: "123",
	side: Side.BUY,
	size: "100",
	fee_rate_bps: "0",
	price: "0.5",
	status: "MATCHED",
	match_time: "1752500000",
	last_update: "1752500000",
	outcome: "YES",
	bucket_index: 0,
	owner: "owner",
	maker_address: "0xmaker",
	maker_orders: [],
	trader_side: "TAKER",
	transaction_hash: "",
	...overrides,
});

// reaches into the private http layer so tests exercise the real postOrder flow
const mockRawPostResponse = (client: ClobClient, response: unknown) =>
	vi.spyOn(client as any, "post").mockResolvedValue(response);

// Serves the given trade snapshots for each id, one per poll, repeating the last.
const mockTrades = (client: ClobClient, snapshots: Record<string, Trade[]>) =>
	vi.spyOn(client, "getTrades").mockImplementation(async params => {
		const queue = snapshots[params?.id ?? ""] ?? [];
		return queue.length > 1 ? [queue.shift() as Trade] : queue;
	});

let server: Server | undefined;

afterEach(async () => {
	vi.restoreAllMocks();
	const running = server;
	server = undefined;
	if (running) await new Promise(resolve => running.close(resolve));
});

// Answers every request with the given status and body.
const serve = async (status: number, body: unknown) => {
	server = createServer((_req, res) => {
		res.writeHead(status, { "Content-Type": "application/json" });
		res.end(JSON.stringify(body));
	});
	await new Promise<void>(resolve => server?.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	return `http://127.0.0.1:${port}`;
};

describe("postOrder / postOrders", () => {
	it("returns a matched order's reply without polling its trades", async () => {
		const client = makeClient();
		const reply = makeOrderResponse({ tradeIDs: ["trade-1"] });
		mockRawPostResponse(client, reply);
		const getTrades = vi.spyOn(client, "getTrades");

		expect(await client.postOrder(makeSignedOrder(), OrderType.FOK)).toEqual(reply);
		expect(await client.postOrder(makeSignedOrder(), OrderType.GTC)).toEqual(reply);
		expect(getTrades).not.toHaveBeenCalled();
	});

	it("returns a batch reply without polling its trades", async () => {
		const client = makeClient();
		const replies = [
			makeOrderResponse({ orderID: "0xorder-1", tradeIDs: ["trade-1"] }),
			makeOrderResponse({ orderID: "0xorder-2", status: "live" }),
		];
		mockRawPostResponse(client, replies);
		const getTrades = vi.spyOn(client, "getTrades");

		const res = await client.postOrders([
			{ order: makeSignedOrder(), orderType: OrderType.FOK },
			{ order: makeSignedOrder(), orderType: OrderType.GTC },
		]);

		expect(res).toEqual(replies);
		expect(getTrades).not.toHaveBeenCalled();
	});

	it("rejects with the gateway's missing-approvals 400 unchanged", async () => {
		const error =
			"not enough balance / allowance: the allowance is not enough -> spender: " +
			"0xE111180000d2663C0091e4f400237545B87B996B, missing approvals: UsdcExchange";
		const host = await serve(400, { error });

		const rejection = makeClient(host, true).postOrder(makeSignedOrder(), OrderType.GTC);

		await expect(rejection).rejects.toThrow(ApiError);
		await expect(rejection).rejects.toMatchObject({ status: 400, message: error });
		expect(await makeClient(host).postOrder(makeSignedOrder())).toEqual({ error, status: 400 });
	});

	it("rejects with the gateway's retryable 503 unchanged", async () => {
		const error = "approvals verification unavailable; order rejected, please retry";
		const host = await serve(503, { error });

		const rejection = makeClient(host, true).postOrders([
			{ order: makeSignedOrder(), orderType: OrderType.GTC },
		]);

		await expect(rejection).rejects.toMatchObject({
			name: "ApiError",
			status: 503,
			message: error,
		});
	});
});

describe("waitForTradeSettlement", () => {
	const fast = { pollIntervalMs: 1 };

	it("waits until every trade is CONFIRMED, tolerating empty hashes", async () => {
		const client = makeClient();
		const getTrades = mockTrades(client, {
			"trade-1": [
				makeTrade(),
				makeTrade({ status: "MINED" }),
				makeTrade({ status: "CONFIRMED" }),
			],
			"trade-2": [makeTrade({ id: "trade-2", status: "CONFIRMED", transaction_hash: "0x2" })],
		});

		const trades = await client.waitForTradeSettlement(["trade-1", "trade-2", "trade-1"], fast);

		expect(trades.map(t => [t.id, t.status])).toEqual([
			["trade-1", "CONFIRMED"],
			["trade-2", "CONFIRMED"],
		]);
		// trade-2 is not polled again once confirmed
		expect(getTrades.mock.calls.filter(([p]) => p?.id === "trade-2")).toHaveLength(1);
	});

	it("keeps waiting through FAILED, which can still turn CONFIRMED", async () => {
		const client = makeClient();
		mockTrades(client, {
			"trade-1": [makeTrade({ status: "FAILED" }), makeTrade({ status: "CONFIRMED" })],
		});

		const [trade] = await client.waitForTradeSettlement(["trade-1"], fast);

		expect(trade?.status).toBe("CONFIRMED");
	});

	it("retries failed polls", async () => {
		const client = makeClient();
		vi.spyOn(client, "getTrades")
			.mockRejectedValueOnce(new Error("unavailable"))
			.mockResolvedValue([makeTrade({ status: "CONFIRMED" })]);

		const [trade] = await client.waitForTradeSettlement(["trade-1"], fast);

		expect(trade?.status).toBe("CONFIRMED");
	});

	it("returns the latest state of each trade on timeout", async () => {
		const client = makeClient();
		mockTrades(client, { "trade-1": [makeTrade({ status: "FAILED" })] });

		const trades = await client.waitForTradeSettlement(["trade-1", "unknown"], {
			timeoutMs: 20,
			pollIntervalMs: 5,
		});

		expect(trades.map(t => [t.id, t.status])).toEqual([["trade-1", "FAILED"]]);
	});
});
