import { createClient } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { CalldataAddress, TransactionHashVariant } from "genlayer-js/types";
import { decodeEventLog, hexToBytes, toEventSelector } from "viem";
import { address, RPC_URL, sameAddress, useStudionet } from "./domain.js";

const readClient = createClient({ chain: studionet });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hashPattern = /^0x[a-f\d]{64}$/i;
let nextRequest = 0;

export function calldataAddress(value) {
  return new CalldataAddress(hexToBytes(address(value)));
}

export async function rpc(method, params) {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ jsonrpc: "2.0", id: ++nextRequest, method, params }),
  });
  if (!response.ok) throw new Error(`Studionet returned HTTP ${response.status}.`);
  const result = await response.json();
  if (result.error) throw new Error(result.error.message);
  return result.result;
}

export async function read(registry, method, ...args) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Studionet read timed out. Try refreshing.")), 22000);
  });
  try {
    return await Promise.race([
      readClient.readContract({
        address: address(registry),
        functionName: method,
        args,
        transactionHashVariant: TransactionHashVariant.LATEST_FINAL,
      }),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function loadRegistry(registry, known, extras = {}) {
  const [repository, funded] = await Promise.all([
    read(registry, "get_repository"),
    read(registry, "get_funded_claim_ids"),
  ]);
  if (typeof repository !== "string" || !Array.isArray(funded)) {
    throw new Error("This address does not expose the GrantOverlap registry views.");
  }
  const ids = Array.from(new Set([...known.claims, ...funded]));
  const claims = await Promise.all(ids.map(async (id) => ({
    id, ...await read(registry, "get_claim", id), ...extras[id],
  })));
  const programIds = Array.from(new Set([...known.programs, ...claims.map((claim) => claim.program_id)]));
  const programs = await Promise.all(programIds.map(async (id) => ({
    id, ...await read(registry, "get_program", id),
  })));
  return { address: registry, repository, funded, claims, programs };
}

export async function sign(provider, wallet, operation, code) {
  await useStudionet(provider);
  const active = (await provider.request({ method: "eth_accounts" }))[0];
  if (!sameAddress(wallet, active)) throw new Error("Select the connected wallet in your wallet app.");
  const sdk = createClient({ chain: studionet, provider, account: address(wallet) });
  if (operation.kind === "deploy") {
    return sdk.deployContract({ code, args: [operation.repo], leaderOnly: false });
  }
  return sdk.writeContract({
    address: address(operation.registry),
    functionName: operation.kind === "program" ? "register_program" : "submit_claim",
    args: operation.args,
    leaderOnly: false,
  });
}

export function consensusId(receipt) {
  if (!receipt?.logs) return null;
  const abi = studionet.consensusMainContract.abi;
  for (const log of receipt.logs) {
    for (const event of abi.filter((item) => item.type === "event" && item.name === "NewTransaction")) {
      if (toEventSelector(event) !== log.topics?.[0]) continue;
      const decoded = decodeEventLog({ abi: [event], data: log.data, topics: log.topics });
      const value = decoded.args?.txId;
      if (hashPattern.test(value)) return value;
    }
  }
  return null;
}

export function executionError(receipt) {
  const raw = receipt.consensus_data?.leader_receipt;
  const leader = Array.isArray(raw) ? raw.at(-1) : raw;
  if (leader?.execution_result === "SUCCESS") return null;
  const vm = leader?.genvm_result;
  if (vm?.error_code === "CONSENSUS_VALIDATOR_QUORUM_REACHED" && /AGREE/.test(receipt.result_name ?? "")) {
    return null;
  }
  return vm?.error_description || vm?.error_code || "GenVM did not report successful execution.";
}

export async function waitFinalized(submittedHash, onProgress, timeoutMs = 240000) {
  if (!hashPattern.test(submittedHash)) throw new Error("The wallet did not return a valid transaction hash.");
  const deadline = Date.now() + timeoutMs;
  let hash = submittedHash;
  while (Date.now() < deadline) {
    let receipt;
    try {
      receipt = await rpc("eth_getTransactionByHash", [hash]);
      if (!receipt || typeof receipt.status !== "string" || receipt.status.startsWith("0x")) {
        const evmReceipt = await rpc("eth_getTransactionReceipt", [submittedHash]);
        if (evmReceipt?.status === "0x0") {
          return { hash: submittedHash, status: "REVERTED", error: "The wallet transaction reverted." };
        }
        const id = consensusId(evmReceipt);
        if (id && id !== hash) {
          hash = id;
          receipt = await rpc("eth_getTransactionByHash", [hash]);
        }
      }
    } catch {
      onProgress({ hash, status: "Checking Studionet" });
      await delay(3500);
      continue;
    }
    const status = receipt?.status ?? "SUBMITTED";
    onProgress({ hash, status });
    if (status === "FINALIZED") {
      return { hash, status, address: receipt.to_address, error: executionError(receipt) };
    }
    if (status === "CANCELED") return { hash, status, error: "The consensus transaction was canceled." };
    await delay(3500);
  }
  throw new Error("This transaction is still pending. Check its status again before submitting another.");
}
