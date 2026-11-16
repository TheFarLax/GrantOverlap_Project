import deployment from "../deployment_info.json";
import report from "../test_report.json";

export const demoAddress = deployment.contract_address;
export const demoIds = Object.keys(report.claims);
export const demoLabels = {
  "funded-celery": "Celery Beat ignore rule",
  "duplicate-commit": "Same commit submitted again",
  "duplicate-work": "Same change in a different commit",
  "funded-coverage": "LCOV coverage ignore rule",
  "missing-file": "File missing from commit",
};

export const demoSnapshot = {
  address: demoAddress,
  repository: deployment.repository,
  programs: Object.entries(report.finalized_balances.programs).map(([id, program]) => ({ id, ...program })),
  claims: Object.entries(report.claims).map(([id, claim]) => ({
    id,
    ...claim,
    tx: report.transactions[id].tx_hash,
    title: demoLabels[id],
  })),
  funded: report.finalized_balances.funded_ids,
  deployTx: deployment.deploy_tx.tx_hash,
};

export { default as demoPatches } from "./demo-patches.json";
