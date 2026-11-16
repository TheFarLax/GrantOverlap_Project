import { getAddress } from "viem";

export const RPC_URL = "https://studio.genlayer.com/api";
export const EXPLORER = "https://explorer-studio.genlayer.com";
export const CHAIN_ID = 61999;
const CHAIN_HEX = "0x" + CHAIN_ID.toString(16);
const MAX_CREDITS = (1n << 64n) - 1n;

export function address(value) {
  const text = String(value ?? "").trim();
  if (!/^0x[\da-f]{40}$/i.test(text) || /^0x0{40}$/i.test(text)) {
    throw new Error("Enter a nonzero 0x wallet or contract address.");
  }
  return getAddress(text.toLowerCase());
}

export function sameAddress(a, b) {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

export function repository(value) {
  const name = value.trim().toLowerCase();
  if (!/^[a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100}$/.test(name) || /\/\.{1,2}$/.test(name)) {
    throw new Error("Use a public GitHub repository in owner/repo format.");
  }
  return name;
}

export function identifier(value, label = "ID") {
  const text = value.trim();
  if (!/^[a-z\d_-]{1,40}$/i.test(text)) {
    throw new Error(`${label} needs 1–40 letters, digits, underscores or hyphens.`);
  }
  return text;
}

export function amount(value) {
  if (!/^\d{1,20}$/.test(String(value))) throw new Error("Enter a positive whole number of credits.");
  const credits = BigInt(value);
  if (credits < 1n || credits > MAX_CREDITS) throw new Error("Enter a positive amount within the uint64 range.");
  return credits;
}

export function commitSha(value, repo) {
  const text = value.trim();
  if (/^[\da-f]{40}$/i.test(text)) return text.toLowerCase();
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/commit\/([\da-f]{40})\/?$/i.exec(text);
  if (match?.[1].toLowerCase() === repo) return match[2].toLowerCase();
  throw new Error("Use a full Git commit SHA or a commit URL from this registry’s repository.");
}

export function claimArgs(form, repo, programRemaining) {
  const description = form.description.trim();
  const file = form.filePath.trim();
  const byteCount = (value) => new TextEncoder().encode(value).length;
  if (!description || byteCount(description) > 320) {
    throw new Error("Describe the change in 1–320 UTF-8 bytes.");
  }
  if (!file || file.startsWith("/") || byteCount(file) > 400) {
    throw new Error("Use the repository-relative file path shown in the GitHub commit.");
  }
  const credits = amount(form.credits);
  if (programRemaining !== undefined && credits > BigInt(programRemaining)) {
    throw new Error("The request exceeds the program’s remaining credit budget.");
  }
  return {
    program: identifier(form.program, "Program ID"),
    claimId: identifier(form.claimId, "Claim ID"),
    recipient: address(form.recipient),
    credits,
    description,
    commit: commitSha(form.commit, repo),
    file,
  };
}

export function creditsText(value) {
  return new Intl.NumberFormat("en-US").format(BigInt(value ?? 0));
}

export function balanceTotals(programs) {
  return programs.reduce((counts, program) => {
    const remaining = BigInt(program.remaining);
    counts.remaining += remaining;
    counts.awarded += BigInt(program.budget) - remaining;
    return counts;
  }, { remaining: 0n, awarded: 0n });
}

export function shortHex(value, start = 8, end = 4) {
  return value.length > start + end + 2 ? `${value.slice(0, start)}…${value.slice(-end)}` : value;
}

export function contractUrl(value) {
  return `${EXPLORER}/address/${value}`;
}

export function txUrl(hash) {
  return `${EXPLORER}/tx/${hash}`;
}

export const verdictMeta = {
  APPROVED: { label: "Approved", tone: "approved" },
  DUPLICATE: { label: "Duplicate", tone: "duplicate" },
  NEEDS_EVIDENCE: { label: "Needs evidence", tone: "review" },
};

export async function useStudionet(provider) {
  const request = (method, params = []) => provider.request({ method, params });
  const onNetwork = (id) => /^0x[\da-f]+$/i.test(id) && Number(id) === CHAIN_ID;
  if (onNetwork(await request("eth_chainId"))) return;
  const change = [{ chainId: CHAIN_HEX }];
  try {
    await request("wallet_switchEthereumChain", change);
  } catch (error) {
    if (Number(error.code ?? error.data?.originalError?.code) !== 4902) throw error;
    await request("wallet_addEthereumChain", [{
      chainId: CHAIN_HEX,
      chainName: "GenLayer Studionet",
      nativeCurrency: { name: "GEN Token", symbol: "GEN", decimals: 18 },
      rpcUrls: [RPC_URL],
      blockExplorerUrls: [EXPLORER],
    }]);
    if (!onNetwork(await request("eth_chainId"))) await request("wallet_switchEthereumChain", change);
  }
  if (!onNetwork(await request("eth_chainId"))) throw new Error("Switch your wallet to GenLayer Studionet.");
}

export function errorText(error) {
  if (Number(error?.code) === 4001 || /user rejected|user denied/i.test(error?.shortMessage || error?.message || "")) {
    return "Wallet request declined.";
  }
  return String(error?.shortMessage || error?.message || "The request could not be completed.").split("\n\n")[0];
}
