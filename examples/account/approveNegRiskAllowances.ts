import { resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon, polygonAmoy } from "viem/chains";

import { Chain, getContractConfig, getMissingTradingApprovals } from "../../src";

dotenvConfig({ path: resolve(import.meta.dirname, "../../.env") });

/**
 * Sets only the approvals for trading NegRisk markets on the NegRisk CTF Exchange V2:
 * a maxUint256 pUSD allowance (buys) and setApprovalForAll on Conditional Tokens (sells).
 * Use approveAllowances.ts to set the approvals for every exchange at once.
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
	console.log(`NegRisk CTF Exchange V2: ${getContractConfig(chainId).negRiskExchangeV2}`);

	const missing = (await getMissingTradingApprovals(publicClient, account.address, chainId))
		.filter(approval => approval.id.includes("NegRisk"));

	for (const { id, to, data } of missing) {
		const hash = await walletClient.sendTransaction({ to, data });
		await publicClient.waitForTransactionReceipt({ hash });
		console.log(`${id}: ${hash}`);
	}
	console.log("Allowances set");
}

main();
