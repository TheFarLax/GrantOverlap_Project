import { CHAIN_ID } from "./domain.js";

export const defaultClaimFilters = { query: "", program: "", verdict: "all" };

export function filterClaims(claims, { query, program, verdict }) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return claims.filter((claim) => {
    if ((program && claim.program_id !== program) || (verdict !== "all" && claim.verdict !== verdict)) {
      return false;
    }
    const text = [
      claim.id, claim.title, claim.description, claim.program_id, claim.file_path,
      claim.commit_url, claim.matched_claim_id,
    ].join(" ").toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function buildClaimAudit(data, filters) {
  const claims = filterClaims(data.claims, filters);
  const selectedIds = new Set(claims.map(({ id }) => id));
  const loadedClaims = new Map(data.claims.map((claim) => [claim.id, claim]));
  const linkedIds = new Set(claims.map(({ matched_claim_id }) => matched_claim_id).filter(Boolean));
  const linkedClaims = [];
  const unavailableLinkedClaimIds = [];
  for (const id of linkedIds) {
    const claim = loadedClaims.get(id);
    if (!claim) unavailableLinkedClaimIds.push(id);
    else if (!selectedIds.has(id)) linkedClaims.push(claim);
  }
  return {
    schema: "grant-overlap/claim-audit/1",
    chain_id: CHAIN_ID,
    registry: data.address,
    repository: data.repository,
    scope: "loaded_claims",
    filters,
    claims,
    linked_claims: linkedClaims,
    unavailable_linked_claim_ids: unavailableLinkedClaimIds,
  };
}

export function encodeClaimAudit(report) {
  return JSON.stringify(report, (key, value) => {
    if (typeof value === "bigint" || (typeof value === "number" && key.endsWith("_credits"))) {
      return String(value);
    }
    return value;
  }, 2) + "\n";
}
