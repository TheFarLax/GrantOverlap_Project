import assert from "node:assert/strict";
import test from "node:test";
import { buildClaimAudit, defaultClaimFilters, encodeClaimAudit, filterClaims } from "../app/audit.js";

const funded = { id: "funded", program_id: "grant-a", verdict: "APPROVED", awarded_credits: 9007199254740993n };
const duplicate = { id: "repeat", program_id: "grant-b", description: "Add a celery ignore rule",
  file_path: "Python.gitignore", commit_url: "https://github.com/github/gitignore/commit/abc123",
  verdict: "DUPLICATE", matched_claim_id: funded.id, awarded_credits: 0 };
const data = { address: "registry", repository: "github/gitignore", claims: [funded, duplicate] };

test("matches search terms across fields together with verdict and program", () => {
  const filters = { query: "  CELERY abc123\t", program: "grant-b", verdict: "DUPLICATE" };
  assert.deepEqual(filterClaims(data.claims, filters), [duplicate]);
  assert.deepEqual(filterClaims(data.claims, { ...filters, program: "grant-a" }), []);
});

test("exports filtered claims and includes the funded match without duplicating it", () => {
  const report = buildClaimAudit(data, { ...defaultClaimFilters, program: "grant-b" });
  assert.deepEqual(report.claims, [duplicate]);
  assert.deepEqual(report.linked_claims, [funded]);
  assert.deepEqual(buildClaimAudit(data, defaultClaimFilters).linked_claims, []);
  const json = JSON.parse(encodeClaimAudit(report));
  assert.equal(json.linked_claims[0].awarded_credits, "9007199254740993");
  assert.equal(json.claims[0].awarded_credits, "0");
});

test("identifies linked claim IDs missing from the loaded registry", () => {
  const report = buildClaimAudit({ ...data, claims: [duplicate] }, defaultClaimFilters);
  assert.deepEqual(report.unavailable_linked_claim_ids, ["funded"]);
});
