import {
	encodeFunctionData,
	type Hex,
	maxUint256,
	type PublicClient,
	parseAbi,
	type WalletClient,
} from "viem";
import { getContractConfig } from "./config.js";

const abi = parseAbi([
	"function allowance(address owner, address spender) view returns (uint256)",
	"function approve(address spender, uint256 value) returns (bool)",
	"function isApprovedForAll(address owner, address operator) view returns (bool)",
	"function setApprovalForAll(address operator, bool approved)",
]);

/** A missing approval, as the call that grants it: send `data` to `to` from the wallet. */
export interface TradingApproval {
	/** The id the trading gateway lists in a "missing approvals" order rejection. */
	id: string;
	to: Hex;
	data: Hex;
}

/**
 * Returns the approvals `wallet` lacks to trade on CTF Exchange V2, NegRisk CTF
 * Exchange V2 and Exchange V3. Per exchange, buys need a pUSD allowance of
 * `maxUint256` (a smaller allowance counts as missing) and sells need
 * `setApprovalForAll` on the exchange's position token.
 */
export const getMissingTradingApprovals = async (
	publicClient: PublicClient,
	wallet: Hex,
	chainId: number,
): Promise<TradingApproval[]> => {
	const c = getContractConfig(chainId);
	const pusd = c.collateral as Hex;
	// [pUSD approval id, position token approval id, exchange, position token]
	const exchanges = [
		["UsdcExchange", "CtfExchangeIsApprovedForAll", c.exchangeV2, c.conditionalTokens],
		[
			"UsdcNegRiskExchange",
			"CtfNegRiskExchangeIsApprovedForAll",
			c.negRiskExchangeV2,
			c.conditionalTokens,
		],
		[
			"PusdV2Exchange",
			"V2PositionManagerExchangeIsApprovedForAll",
			c.exchangeV3,
			c.positionManager,
		],
	] as [string, string, Hex, Hex][];

	const ifMissing = async (granted: Promise<boolean>, approval: TradingApproval) =>
		(await granted) ? [] : [approval];

	const checks = exchanges.flatMap(([pusdId, tokenId, exchange, token]) => [
		ifMissing(
			publicClient
				.readContract({
					address: pusd,
					abi,
					functionName: "allowance",
					args: [wallet, exchange],
				})
				.then(allowance => allowance === maxUint256),
			{
				id: pusdId,
				to: pusd,
				data: encodeFunctionData({
					abi,
					functionName: "approve",
					args: [exchange, maxUint256],
				}),
			},
		),
		ifMissing(
			publicClient.readContract({
				address: token,
				abi,
				functionName: "isApprovedForAll",
				args: [wallet, exchange],
			}),
			{
				id: tokenId,
				to: token,
				data: encodeFunctionData({
					abi,
					functionName: "setApprovalForAll",
					args: [exchange, true],
				}),
			},
		),
	]);
	return (await Promise.all(checks)).flat();
};

/**
 * Sends a transaction for each approval the wallet client's account lacks (see
 * {@link getMissingTradingApprovals}) and waits for it to be mined. Returns the
 * transaction hashes, none when nothing was missing.
 */
export const approveTradingAllowances = async (
	publicClient: PublicClient,
	walletClient: WalletClient,
	chainId: number,
): Promise<Hex[]> => {
	const account = walletClient.account;
	if (!account) throw new Error("walletClient needs an account");

	const missing = await getMissingTradingApprovals(publicClient, account.address, chainId);
	const hashes: Hex[] = [];
	for (const { to, data } of missing) {
		const hash = await walletClient.sendTransaction({
			account,
			chain: walletClient.chain,
			to,
			data,
		});
		const receipt = await publicClient.waitForTransactionReceipt({ hash });
		if (receipt.status !== "success") throw new Error(`approval transaction ${hash} reverted`);
		hashes.push(hash);
	}
	return hashes;
};
