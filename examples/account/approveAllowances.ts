import { resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon, polygonAmoy } from "viem/chains";

import { approveTradingAllowances, Chain, getMissingTradingApprovals } from "../../src";

dotenvConfig({ path: resolve(import.meta.dirname, "../../.env") });

/**
 * Sets every approval the trading gateway requires on CTF Exchange V2, NegRisk CTF
 * Exchange V2 and Exchange V3: a maxUint256 pUSD allowance (buys) and setApprovalForAll
 * on the position token (sells). A partial pUSD allowance is raised to maxUint256.
 */

function getClients(chainId: Chain) {
	const pk = process.env.PK as `0x${string}`;
	const rpcToken = process.env.RPC_TOKEN as string;
	const rpcUrl = chainId === Chain.POLYGON
		? `https://polygon-mainnet.g.alchemy.com/v2/${rpcToken}`
		: `https://polygon-amoy.g.alchemy.com/v2/${rpcToken}`;
	const chain = chainId === Chain.POLYGON ? polygon : polygonAmoy;
	const account = privateKeyToAccount(pk);
	const walletClient = createWalletClient({ account, chain, transport: http(rpcUrl) });
	const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
	return { account, walletClient, publicClient };
}

async function main() {
	const chainId = parseInt(`${process.env.CHAIN_ID || Chain.AMOY}`) as Chain;
	const { account, walletClient, publicClient } = getClients(chainId);
	console.log(`Address: ${account.address}, chainId: ${chainId}`);

	const missing = await getMissingTradingApprovals(publicClient, account.address, chainId);
	console.log(`Missing approvals: ${missing.map(a => a.id).join(", ") || "none"}`);

	const hashes = await approveTradingAllowances(publicClient, walletClient, chainId);
	for (const hash of hashes) console.log(`Approval tx: ${hash}`);
	console.log("Allowances set");
}

main();
