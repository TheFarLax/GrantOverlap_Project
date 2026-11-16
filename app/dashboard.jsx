import { useEffect, useRef, useState } from "react";
import { balanceTotals, contractUrl, creditsText, shortHex, txUrl, verdictMeta } from "./domain.js";
import { fetchPatch } from "./github.js";
import { demoPatches } from "./demo.js";

export function External({ href, children, className = "" }) {
  return <a className={className} href={href} target="_blank" rel="noopener noreferrer">{children}<span className="external-icon" aria-hidden="true" /></a>;
}

export function Verdict({ value }) {
  const entry = verdictMeta[value];
  return <span className={`verdict ${entry?.tone ?? ""}`}><i />{entry?.label ?? value}</span>;
}

function CreditStatistics({ data }) {
  const totals = balanceTotals(data.programs);
  const metrics = [
    { label: "Claims reviewed", count: data.claims.length, caption: `${data.funded.length} funded`, mark: "≡" },
    { label: "Demo credits awarded", count: totals.awarded, caption: "Across loaded programs", mark: "↗" },
    { label: "Credits remaining", count: totals.remaining, caption: `${data.programs.length} grant programs`, mark: "◫" },
  ];
  return <div className="metrics">{metrics.map((metric) =>
    <section className="metric" key={metric.label}>
      <div className="metric-head"><span>{metric.label}</span><span className="metric-mark" aria-hidden="true">{metric.mark}</span></div>
      <strong>{creditsText(metric.count)}</strong>
      <span className="metric-caption">{metric.caption}</span>
    </section>,
  )}</div>;
}

export function Programs({ data, demo, onAdd, onFind }) {
  return <section className="panel program-panel">
    <div className="panel-heading">
      <h2>Grant programs</h2>
      {!demo && <div className="actions">
        <button className="button small subtle" onClick={onFind}>Find program</button>
        <button className="button small" onClick={onAdd}>Add program</button>
      </div>}
    </div>
    {data.programs.length ? <div className="programs">
      {data.programs.map((item) => {
        const budget = BigInt(item.budget);
        const remaining = BigInt(item.remaining);
        const used = budget > 0n ? Number(100n * (budget - remaining) / budget) : 0;
        return <div className="program" key={item.id}>
          <div className="program-top"><strong>{item.id}</strong><span>{creditsText(remaining)} of {creditsText(budget)} left</span></div>
          <progress value={used} max="100" aria-label={`${item.id} credits awarded`} />
          <div className="program-footer"><span>Reviewer</span><span className="mono" title={item.reviewer}>{shortHex(item.reviewer)}</span></div>
        </div>;
      })}
    </div> : <p className="muted empty-note">Add a program or load one by ID to view its budget.</p>}
  </section>;
}

function DiffPanel({ claim, repo, heading, isDemo }) {
  const seed = isDemo && demoPatches[claim.id]?.hash === claim.patch_sha256 ? demoPatches[claim.id] : null;
  const [result, setResult] = useState(seed);
  const [status, setStatus] = useState(seed ? "" : "Loading GitHub diff…");

  useEffect(() => {
    if (!claim.patch_sha256) {
      setResult(null);
      setStatus("The submitted commit did not contain a supported diff for this file.");
      return;
    }
    const controller = new AbortController();
    fetchPatch(repo, claim, controller.signal).then((patch) => {
      setResult(patch);
      setStatus(patch.verified ? "" : "The fetched diff hash differs from the contract record.");
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setStatus(seed ? "Showing the saved, verified diff." : error.message);
      }
    });
    return () => controller.abort();
  }, [claim, repo, seed]);

  const sha = claim.commit_url.split("/").pop();
  return <section className="diff">
    <div className="diff-heading">
      <div><span className="diff-role">{heading}</span><strong className="diff-file" title={claim.file_path}>{claim.file_path}</strong></div>
      <External className="commit-link mono" href={claim.commit_url}>{sha.slice(0, 8)}</External>
    </div>
    <div className="patch-body" tabIndex={0} aria-label={`${heading} GitHub diff`}>
      {result ? <pre>{result.patch.split("\n").map((line, index) =>
        <span key={index} className={line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : line.startsWith("@@") ? "hunk" : "context"}>{line || " "}</span>,
      )}</pre> : <p>{status}</p>}
    </div>
    <div className="diff-foot">
      {result?.verified ? <span className="hash-ok"><i /> SHA-256 verified</span> : <span>{result ? status : claim.patch_sha256 ? status : "Evidence unavailable"}</span>}
      {result?.verified && <code title={result.hash}>{shortHex(result.hash, 8, 4)}</code>}
    </div>
  </section>;
}

function ClaimDetails({ claim, previous, repo, isDemo }) {
  if (!claim) return <section className="panel blank-detail">
    <h2>Select a claim</h2><p>Evidence, decisions and credit changes appear here.</p>
  </section>;
  return <article className="panel case-panel">
    <div className="case-header">
      <div className="case-top">
        <span className="case-id mono">{claim.id}</span>
        <Verdict value={claim.verdict} />
      </div>
      <h2>{claim.title ?? claim.description}</h2>
      <p>{claim.reason}</p>
    </div>
    <div className="case-facts">
      <div><span>Program</span><strong>{claim.program_id}</strong></div>
      <div><span>Requested</span><strong>{creditsText(claim.requested_credits)} credits</strong></div>
      <div><span>Awarded</span><strong className={BigInt(claim.awarded_credits) ? "awarded" : ""}>{creditsText(claim.awarded_credits)} credits</strong></div>
    </div>
    <div className="evidence">
      <div className="evidence-heading">
        <div>
          <h3>{previous ? "Compare GitHub evidence" : "GitHub evidence"}</h3>
          {previous && <p>Matched funded claim <code>{previous.id}</code></p>}
        </div>
        {claim.tx && <External href={txUrl(claim.tx)} className="text-link">Finalized receipt</External>}
      </div>
      <div className={`diff-grid ${previous ? "paired" : ""}`}>
        {previous && <DiffPanel key={`${claim.id}:${previous.id}`} claim={previous} repo={repo} heading="Previously funded" isDemo={isDemo} />}
        <DiffPanel key={claim.id} claim={claim} repo={repo} heading="Submitted claim" isDemo={isDemo} />
      </div>
    </div>
  </article>;
}

export function Dashboard({ data, demo, selected, onSelect, onFindClaim, onFindProgram, onAdd }) {
  const [filter, setFilter] = useState("all");
  const claims = data.claims.filter((claim) => filter === "all" || claim.verdict === filter);
  const selectedClaim = data.claims.find((claim) => claim.id === selected);
  const previous = data.claims.find((claim) => claim.id === selectedClaim?.matched_claim_id);
  return <>
    <CreditStatistics data={data} />
    <div className="review-grid">
      <section className="panel inbox">
        <div className="panel-heading inbox-heading"><h2>Claims <span>{data.claims.length}</span></h2></div>
        <div className="filter">
          <label className="screen-reader" htmlFor="verdict-filter">Filter claims by verdict</label>
          <select id="verdict-filter" value={filter} onChange={(event) => {
            const next = event.target.value;
            setFilter(next);
            if (next !== "all" && selectedClaim?.verdict !== next) {
              onSelect(data.claims.find((claim) => claim.verdict === next)?.id ?? "");
            }
          }}>
            <option value="all">All verdicts</option>
            <option value="DUPLICATE">Duplicate</option>
            <option value="APPROVED">Approved</option>
            <option value="NEEDS_EVIDENCE">Needs evidence</option>
          </select>
        </div>
        <div className="claim-list">
          {claims.length ? claims.map((claim) => <button key={claim.id} aria-pressed={selected === claim.id}
            className={`claim-item ${selected === claim.id ? "selected" : ""}`} onClick={() => onSelect(claim.id)}>
            <strong>{claim.title || claim.description}</strong>
            <div><span className="mono">{claim.program_id}</span><Verdict value={claim.verdict} /></div>
          </button>) : <p className="muted empty-note">{filter === "all" ? "Claims will appear after finalization." : "No claims with this verdict."}</p>}
        </div>
        {!demo && <button className="button small find-claim" onClick={onFindClaim}>Find claim by ID</button>}
      </section>
      <ClaimDetails claim={selectedClaim} previous={previous} repo={data.repository} isDemo={demo} />
    </div>
    <Programs data={data} demo={demo} onAdd={onAdd} onFind={onFindProgram} />
  </>;
}

export function RegistryLinks({ data }) {
  return <div className="registry-links">
    <External href={contractUrl(data.address)} className="text-link">View contract</External>
    {data.deployTx && <External href={txUrl(data.deployTx)} className="text-link">Deployment</External>}
  </div>;
}

export function Modal({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return <dialog ref={ref} aria-labelledby="modal-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="modal-header"><h2 id="modal-title">{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose}>×</button></header>
    {children}
  </dialog>;
}
