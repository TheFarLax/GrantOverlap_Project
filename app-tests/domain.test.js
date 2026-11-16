import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { executionError } from "../app/chain.js";
import { address, amount, balanceTotals, claimArgs, commitSha, useStudionet } from "../app/domain.js";

const registry = "0x3C8349789a311Fa354A6b241ac871df6FB3468b5";
const commit = "2a4ac93e7906d35e962cdf70fea80f92f98da1ed";
const repo = "github/gitignore";

test("preserves the checksum address required by Studionet reads", () => {
  assert.equal(address(registry.toLowerCase()), registry);
  assert.throws(() => address("0x" + "0".repeat(40)), /nonzero/);
});

test("matches GitHub commit URLs to the selected repository", () => {
  assert.equal(commitSha(`https://github.com/${repo}/commit/${commit}`, repo), commit);
  assert.throws(() => commitSha(`https://github.com/elsewhere/other/commit/${commit}`, repo));
});

test("uses exact credits across the uint64 range", () => {
  const max = "18446744073709551615";
  assert.equal(amount(max), 18446744073709551615n);
  assert.throws(() => amount("18446744073709551616"));
  assert.deepEqual(balanceTotals([{ budget: max, remaining: "4" }]), {
    remaining: 4n, awarded: 18446744073709551611n,
  });
});

test("checks byte limits and the remaining budget before building a claim", () => {
  const form = { program: "grant-a", claimId: "claim-1", recipient: registry, credits: "30", description: "Ignore a generated file.", commit, filePath: ".gitignore" };
  assert.equal(claimArgs(form, repo, "30").credits, 30n);
  assert.throws(() => claimArgs(form, repo, "29"), /remaining/);
  assert.throws(() => claimArgs({ ...form, description: "é".repeat(161) }, repo, "30"), /UTF-8/);
});

test("adds Studionet to a wallet that does not know the chain", async () => {
  const methods = [];
  let chain = "0x1";
  await useStudionet({ async request({ method, params }) {
    methods.push(method);
    if (method === "eth_chainId") return chain;
    if (method === "wallet_switchEthereumChain") throw Object.assign(new Error("Unknown chain"), { code: 4902 });
    if (method === "wallet_addEthereumChain") chain = params[0].chainId;
  } });
  assert.equal(chain, "0xf22f");
  assert.deepEqual(methods, ["eth_chainId", "wallet_switchEthereumChain", "wallet_addEthereumChain", "eth_chainId", "eth_chainId"]);
});

test("distinguishes successful execution from a finalized error", () => {
  const receipt = (execution_result, genvm_result) => ({
    status: "FINALIZED",
    result_name: "MAJORITY_AGREE",
    consensus_data: { leader_receipt: { execution_result, genvm_result } },
  });
  assert.equal(executionError(receipt("SUCCESS")), null);
  assert.equal(executionError(receipt("ERROR", { error_code: "CONSENSUS_VALIDATOR_QUORUM_REACHED" })), null);
  assert.equal(executionError(receipt("ERROR", { error_description: "Reviewer only" })), "Reviewer only");
});

test("bundled evidence matches every finalized claim digest", () => {
  const report = JSON.parse(readFileSync(new URL("../test_report.json", import.meta.url)));
  const patches = JSON.parse(readFileSync(new URL("../app/demo-patches.json", import.meta.url)));
  for (const [id, claim] of Object.entries(report.claims)) {
    if (!claim.patch_sha256) {
      assert.equal(patches[id], undefined);
      continue;
    }
    const sha = createHash("sha256").update(patches[id].patch).digest("hex");
    assert.equal(sha, claim.patch_sha256);
    assert.equal(sha, patches[id].hash);
  }
  assert.notEqual(patches["funded-celery"].hash, patches["duplicate-work"].hash);
});
