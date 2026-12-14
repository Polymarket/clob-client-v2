import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Wallet } from "@ethersproject/wallet";
import { afterEach, describe, expect, it } from "vitest";
import { ClobClient } from "../../src/client.js";
import { Chain, OrderType, type SignedOrderV2 } from "../../src/types/index.js";

// A matched reply carries tradeIDs and no transactionsHashes; the hashes arrive later on the
// user feed, so posting must return without reading trades.

const matched = {
	success: true,
	errorMsg: "",
	orderID: "0x23b457271bce9fa09b4f79125c9ec09e968235a462de82e318ef4eb6fe0ffeb0",
	status: "matched",
	makingAmount: "50",
	takingAmount: "100",
	tradeIDs: ["trade-1"],
};

const order = {
	salt: "1",
	maker: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
	signer: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
	taker: "0x0000000000000000000000000000000000000000",
	tokenId: "1",
	makerAmount: "50",
	takerAmount: "100",
	side: 0,
	signatureType: 0,
	timestamp: "1",
	expiration: "0",
	metadata: `0x${"0".repeat(64)}`,
	builder: `0x${"0".repeat(64)}`,
	signature: "0x",
} as unknown as SignedOrderV2;

let server: Server | undefined;

afterEach(async () => {
	const running = server;
	if (!running) return;
	server = undefined;
	running.closeAllConnections();
	await new Promise(resolve => running.close(resolve));
});

const serve = async (body: unknown) => {
	const paths: string[] = [];
	server = createServer((req: IncomingMessage, res) => {
		const path = new URL(req.url ?? "/", "http://localhost").pathname;
		paths.push(path);
		const reply = path === "/data/trades" ? { data: [], next_cursor: "LTE=" } : body;
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify(reply));
	});
	await new Promise<void>(resolve => server?.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	return { host: `http://127.0.0.1:${port}`, paths };
};

const makeClient = (host: string) =>
	new ClobClient({
		host,
		chain: Chain.AMOY,
		signer: new Wallet("0x0000000000000000000000000000000000000000000000000000000000000001"),
		creds: { key: "key", secret: "c2VjcmV0LXNlY3JldC1zZWNyZXQ=", passphrase: "passphrase" },
	});

describe("posting a matched order", () => {
	it("postOrder returns the reply without polling trades", async () => {
		const { host, paths } = await serve(matched);

		const response = await makeClient(host).postOrder(order, OrderType.FAK);

		expect(response).toEqual(matched);
		expect(paths).toEqual(["/order"]);
	});

	it("postOrders returns the replies without polling trades", async () => {
		const { host, paths } = await serve([matched]);

		const responses = await makeClient(host).postOrders([{ order, orderType: OrderType.FAK }]);

		expect(responses).toEqual([matched]);
		expect(paths).toEqual(["/orders"]);
	});
});
