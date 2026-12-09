import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Wallet } from "@ethersproject/wallet";
import { afterEach, describe, expect, it } from "vitest";
import { ClobClient } from "../../src/client.js";
import { END_CURSOR } from "../../src/constants.js";
import { GET_OPEN_ORDERS } from "../../src/endpoints.js";
import { Chain, type OpenOrderParams } from "../../src/types/index.js";

// From December 14, 2026 the CLOB answers 400 to GET /data/orders with asset_id but no
// market, so the client refuses such a request before it sends it.

let server: Server | undefined;

afterEach(async () => {
	const running = server;
	if (!running) return;
	server = undefined;
	running.closeAllConnections();
	await new Promise(resolve => running.close(resolve));
});

const serve = async () => {
	const requests: { path: string; query: Record<string, string> }[] = [];
	server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://localhost");
		requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ data: [], next_cursor: END_CURSOR, limit: 300, count: 0 }));
	});
	await new Promise<void>(resolve => server?.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	return { host: `http://127.0.0.1:${port}`, requests };
};

const makeClient = (host: string) =>
	new ClobClient({
		host,
		chain: Chain.AMOY,
		signer: new Wallet("0x0000000000000000000000000000000000000000000000000000000000000001"),
		creds: { key: "key", secret: "c2VjcmV0LXNlY3JldC1zZWNyZXQ=", passphrase: "passphrase" },
	});

describe("getOpenOrders params", () => {
	it("rejects asset_id without market and sends no request", async () => {
		const { host, requests } = await serve();
		// @ts-expect-error asset_id requires market
		const params: OpenOrderParams = { asset_id: "123" };

		await expect(makeClient(host).getOpenOrders(params)).rejects.toThrow(
			"getOpenOrders requires market when asset_id is set",
		);
		await expect(
			makeClient(host).getOpenOrders({ asset_id: "123", market: " " }),
		).rejects.toThrow("getOpenOrders requires market when asset_id is set");
		expect(requests).toHaveLength(0);
	});

	it("sends asset_id together with market", async () => {
		const { host, requests } = await serve();

		await makeClient(host).getOpenOrders({ market: "0xmarket", asset_id: "123" });

		expect(requests).toHaveLength(1);
		expect(requests[0].path).toBe(GET_OPEN_ORDERS);
		expect(requests[0].query).toMatchObject({ market: "0xmarket", asset_id: "123" });
	});

	it("still allows market-only and unfiltered queries", async () => {
		const { host, requests } = await serve();
		const client = makeClient(host);

		await client.getOpenOrders({ market: "0xmarket" });
		await client.getOpenOrders();

		expect(requests).toHaveLength(2);
		expect(requests[0].query).toMatchObject({ market: "0xmarket" });
		expect(requests[1].query.asset_id).toBeUndefined();
	});
});
