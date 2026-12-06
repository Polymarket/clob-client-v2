import { decodeFunctionData, maxUint256, parseAbi } from "viem";
import { describe, expect, it, vi } from "vitest";
import { approveTradingAllowances, getMissingTradingApprovals } from "../src/approvals.js";
import { getContractConfig } from "../src/config.js";
import { Chain } from "../src/types/index.js";

const WALLET = "0x1111111111111111111111111111111111111111";
const c = getContractConfig(Chain.POLYGON);
const abi = parseAbi([
	"function approve(address spender, uint256 value) returns (bool)",
	"function setApprovalForAll(address operator, bool approved)",
]);

// A chain where the wallet has granted the given (token, spender) pairs.
const fakePublicClient = (granted: Record<string, bigint | boolean> = {}) =>
	({
		readContract: vi.fn(async ({ address, functionName, args }: any) => {
			const value = granted[`${address}:${args[1]}`];
			return functionName === "allowance" ? (value ?? 0n) : (value ?? false);
		}),
		waitForTransactionReceipt: vi.fn(async () => ({ status: "success" })),
	}) as any;

const ALL = [
	["UsdcExchange", c.collateral, "approve", c.exchangeV2],
	["CtfExchangeIsApprovedForAll", c.conditionalTokens, "setApprovalForAll", c.exchangeV2],
	["UsdcNegRiskExchange", c.collateral, "approve", c.negRiskExchangeV2],
	[
		"CtfNegRiskExchangeIsApprovedForAll",
		c.conditionalTokens,
		"setApprovalForAll",
		c.negRiskExchangeV2,
	],
	["PusdV2Exchange", c.collateral, "approve", c.exchangeV3],
	[
		"V2PositionManagerExchangeIsApprovedForAll",
		c.positionManager,
		"setApprovalForAll",
		c.exchangeV3,
	],
];

describe("getMissingTradingApprovals", () => {
	it("lists every gateway approval for a fresh wallet, as the call that grants it", async () => {
		const missing = await getMissingTradingApprovals(fakePublicClient(), WALLET, Chain.POLYGON);

		expect(
			missing.map(({ id, to, data }) => {
				const call = decodeFunctionData({ abi, data });
				return [id, to, call.functionName, call.args[0]];
			}),
		).toEqual(ALL);
		for (const { data } of missing) {
			expect(decodeFunctionData({ abi, data }).args[1]).toSatisfy(
				v => v === maxUint256 || v === true,
			);
		}
	});

	it("counts a pUSD allowance below maxUint256 as missing", async () => {
		const granted = Object.fromEntries(
			ALL.map(([, token, fn, spender]) => [
				`${token}:${spender}`,
				fn === "approve" ? maxUint256 : true,
			]),
		);
		granted[`${c.collateral}:${c.exchangeV3}`] = maxUint256 - 1n;

		const missing = await getMissingTradingApprovals(
			fakePublicClient(granted),
			WALLET,
			Chain.POLYGON,
		);

		expect(missing.map(a => a.id)).toEqual(["PusdV2Exchange"]);
	});
});

describe("approveTradingAllowances", () => {
	it("sends each missing approval and waits for it to be mined", async () => {
		const publicClient = fakePublicClient({ [`${c.conditionalTokens}:${c.exchangeV2}`]: true });
		const sendTransaction = vi.fn(async ({ to }: any) => `0xhash-${to}`);
		const walletClient = { account: { address: WALLET }, sendTransaction } as any;

		const hashes = await approveTradingAllowances(publicClient, walletClient, Chain.POLYGON);

		expect(hashes).toHaveLength(5);
		expect(sendTransaction).toHaveBeenCalledTimes(5);
		expect(publicClient.waitForTransactionReceipt).toHaveBeenCalledTimes(5);
	});

	it("rejects when an approval reverts", async () => {
		const publicClient = fakePublicClient();
		publicClient.waitForTransactionReceipt.mockResolvedValue({ status: "reverted" });
		const walletClient = {
			account: { address: WALLET },
			sendTransaction: async () => "0x1",
		} as any;

		await expect(
			approveTradingAllowances(publicClient, walletClient, Chain.POLYGON),
		).rejects.toThrow("reverted");
	});
});
