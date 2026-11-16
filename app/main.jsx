import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import source from "../contracts/grant_overlap.py?raw";
import { calldataAddress, loadRegistry, read, sign, waitFinalized } from "./chain.js";
import { demoAddress, demoIds, demoSnapshot } from "./demo.js";
import {
  address, amount, claimArgs, errorText, identifier, repository, sameAddress, shortHex, txUrl, useStudionet,
} from "./domain.js";
import { Dashboard, External, Modal, RegistryLinks } from "./dashboard.jsx";
import "./style.css";

const pendingKey = "grant-overlap.pending.v1";
const demoKnown = { claims: demoIds, programs: demoSnapshot.programs.map(({ id }) => id) };
const demoExtras = Object.fromEntries(demoSnapshot.claims.map(({ id, tx, title }) => [id, { tx, title }]));
const field = (form, key) => String(form[key] ?? "");

function getStored(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function setStored(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Requests still work when the browser restricts local storage.
  }
}

function registryKey(registry) {
  return `grant-overlap.registry.${registry.toLowerCase()}`;
}

function knownRegistry(registry) {
  return getStored(registryKey(registry), { claims: [], programs: [], txs: {} });
}

function setRegistryUrl(registry) {
  const url = new URL(location.href);
  if (registry) url.searchParams.set("registry", registry);
  else url.searchParams.delete("registry");
  history.replaceState(null, "", url);
}

function App() {
  const initialRegistry = new URLSearchParams(location.search).get("registry");
  const [tab, setTab] = useState(initialRegistry ? "workspace" : "demo");
  const [demo, setDemo] = useState({ data: demoSnapshot, status: "checking" });
  const [workspace, setWorkspace] = useState({ address: "", data: null, loading: false });
  const [selectedDemo, setSelectedDemo] = useState("duplicate-work");
  const [selected, setSelected] = useState("");
  const [wallet, setWallet] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [modal, setModal] = useState("");
  const [notice, setNotice] = useState(null);
  const [formError, setFormError] = useState("");
  const [running, setRunning] = useState(false);
  const [tx, setTx] = useState(() => getStored(pendingKey, null));
  const workspaceTicket = useRef(0);

  const isDemo = tab === "demo";
  const data = isDemo ? demo.data : workspace.data;
  const provider = window.ethereum;

  useEffect(() => {
    refreshDemo();
    if (initialRegistry) openRegistry(initialRegistry);
    if (!provider) return;
    const accountsChanged = (accounts) => setWallet(accounts?.[0] || "");
    provider.request({ method: "eth_accounts" }).then(accountsChanged).catch(() => {});
    provider.on?.("accountsChanged", accountsChanged);
    return () => provider.removeListener?.("accountsChanged", accountsChanged);
  }, []);

  function message(text, isError = false) {
    setNotice({ text, isError });
  }

  async function connectWallet() {
    if (!provider) {
      showModal("wallet");
      return;
    }
    setConnecting(true);
    try {
      const accounts = await provider.request({ method: "eth_requestAccounts" });
      if (!accounts?.length) throw new Error("Select an account in your wallet.");
      setWallet(address(accounts[0]));
      await useStudionet(provider);
      message("Wallet connected to Studionet.");
    } catch (error) {
      message(errorText(error), true);
    } finally {
      setConnecting(false);
    }
  }

  async function refreshDemo() {
    setDemo((current) => ({ ...current, status: "checking" }));
    try {
      const data = await loadRegistry(demoAddress, demoKnown, demoExtras);
      setDemo({ data: { ...data, deployTx: demoSnapshot.deployTx }, status: "live" });
    } catch (error) {
      setDemo({ data: demoSnapshot, status: "snapshot" });
    }
  }

  async function openRegistry(input, preferClaim, keepSelection = true) {
    let registry;
    try {
      registry = address(input);
    } catch (error) {
      message(errorText(error), true);
      return false;
    }
    if (sameAddress(registry, demoAddress)) {
      ++workspaceTicket.current;
      setWorkspace((current) => ({ ...current, loading: false }));
      setTab("demo");
      setRegistryUrl(null);
      return true;
    }
    const ticket = ++workspaceTicket.current;
    setTab("workspace");
    setWorkspace((current) => ({
      address: registry,
      data: sameAddress(current.address, registry) ? current.data : null,
      loading: true,
    }));
    try {
      const index = knownRegistry(registry);
      const extras = Object.fromEntries(Object.entries(index.txs).map(([id, hash]) => [id, { tx: hash }]));
      const result = await loadRegistry(registry, index, extras);
      repository(result.repository);
      if (ticket !== workspaceTicket.current) return false;
      setWorkspace({ address: registry, data: { ...result, deployTx: index.deployTx }, loading: false });
      setSelected((current) => preferClaim ||
        (keepSelection && result.claims.some((claim) => claim.id === current) ? current : result.claims.at(-1)?.id ?? ""));
      setRegistryUrl(registry);
      return true;
    } catch (error) {
      if (ticket !== workspaceTicket.current) return false;
      setWorkspace((current) => ({ ...current, loading: false }));
      message(errorText(error), true);
      return false;
    }
  }

  function switchTab(next) {
    setTab(next);
    setNotice(null);
    setRegistryUrl(next === "workspace" && workspace.data ? workspace.address : null);
  }

  function showModal(name) {
    setFormError("");
    setModal(name);
  }

  function closeModal() {
    setFormError("");
    setModal("");
  }

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(data.address);
      message("Contract address copied.");
    } catch {
      message(data.address);
    }
  }

  async function settle(transaction) {
    const result = await waitFinalized(transaction.hash, (progress) => {
      setTx({ ...transaction, ...progress, terminal: false });
    });
    setStored(pendingKey, null);
    setTx({ ...transaction, ...result, terminal: true });
    if (result.error) {
      message(result.error, true);
      return;
    }
    if (transaction.kind === "deploy") {
      const registry = address(result.address);
      setStored(registryKey(registry), { ...knownRegistry(registry), deployTx: result.hash });
      if (await openRegistry(registry)) message("Registry deployed. Add a grant program to start reviewing claims.");
      return;
    }
    const index = knownRegistry(transaction.registry);
    if (transaction.kind === "program") {
      index.programs = [...new Set([...index.programs, transaction.id])];
    } else {
      index.claims = [...new Set([...index.claims, transaction.id])];
      index.txs[transaction.id] = result.hash;
    }
    setStored(registryKey(transaction.registry), index);
    const preferred = transaction.kind === "claim" ? transaction.id : "";
    if (await openRegistry(transaction.registry, preferred)) {
      message(transaction.kind === "claim" ? "Claim finalized. The verdict and balances are up to date." : "Grant program added.");
    }
  }

  async function submit(operation) {
    if (!wallet || !provider) throw new Error("Connect your wallet before signing a Studionet transaction.");
    if (tx && !tx.terminal) throw new Error("Check your pending transaction before submitting another.");
    setRunning(true);
    let transaction;
    try {
      const hash = await sign(provider, wallet, operation, source);
      transaction = { kind: operation.kind, registry: operation.registry, id: operation.id, hash, status: "SUBMITTED", terminal: false };
      setStored(pendingKey, transaction);
      setTx(transaction);
      closeModal();
      await settle(transaction);
    } catch (error) {
      if (transaction) message(errorText(error), true);
      else throw error;
    } finally {
      setRunning(false);
    }
  }

  async function resume() {
    if (!tx || tx.terminal || running) return;
    setRunning(true);
    try {
      await settle(tx);
    } catch (error) {
      message(errorText(error), true);
    } finally {
      setRunning(false);
    }
  }

  async function onForm(event) {
    event.preventDefault();
    if (running) return;
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setFormError("");
    try {
      if (modal === "open") {
        if (await openRegistry(field(form, "registry"), "", false)) closeModal();
      } else if (modal === "deploy") {
        await submit({ kind: "deploy", repo: repository(field(form, "repo")) });
      } else if (modal === "program") {
        const id = identifier(field(form, "program"), "Program ID");
        const args = [id, calldataAddress(field(form, "reviewer")), amount(field(form, "budget"))];
        await submit({ kind: "program", registry: workspace.address, id, args });
      } else if (modal === "submit") {
        const program = workspace.data.programs.find((item) => item.id === form.program);
        if (!program) throw new Error("Add or find a program before submitting a claim.");
        if (!sameAddress(program.reviewer, wallet)) throw new Error("Connect the reviewer wallet assigned to this grant program.");
        const values = claimArgs(form, workspace.data.repository, program.remaining);
        const args = [
          values.program, values.claimId, calldataAddress(values.recipient), values.credits,
          values.description, values.commit, values.file,
        ];
        await submit({ kind: "claim", registry: workspace.address, id: values.claimId, args });
      } else if (modal === "find-claim" || modal === "find-program") {
        const findClaim = modal === "find-claim";
        const id = identifier(field(form, "id"), findClaim ? "Claim ID" : "Program ID");
        await read(workspace.address, findClaim ? "get_claim" : "get_program", id);
        const index = knownRegistry(workspace.address);
        const key = findClaim ? "claims" : "programs";
        index[key] = [...new Set([...index[key], id])];
        setStored(registryKey(workspace.address), index);
        if (await openRegistry(workspace.address, findClaim ? id : "")) closeModal();
      }
    } catch (error) {
      setFormError(errorText(error));
    }
  }

  const modalTitles = {
    open: "Open a registry",
    deploy: "Deploy a registry",
    program: "Add a grant program",
    submit: "Submit a claim",
    "find-claim": "Find a claim",
    "find-program": "Find a program",
    wallet: "Connect a wallet",
  };
  const refreshing = isDemo ? demo.status === "checking" : workspace.loading;
  const selectedId = isDemo ? selectedDemo : selected;
  const workspaceEmpty = !isDemo && !data;

  return <>
    <header className="topbar">
      <div className="shell topbar-inner">
        <button className="brand" aria-label="GrantOverlap demo" onClick={() => switchTab("demo")}>
          <span className="brand-icon"><i /><i /></span>
          <span>Grant<span className="brand-accent">Overlap</span></span>
        </button>
        <nav className="tabs" aria-label="Registry view">
          <button aria-current={isDemo ? "page" : undefined} onClick={() => switchTab("demo")}>Demo</button>
          <button aria-current={!isDemo ? "page" : undefined} onClick={() => switchTab("workspace")}>My registry</button>
        </nav>
        <div className="header-actions">
          <span className="network"><i /> Studionet</span>
          <button className={`button wallet ${wallet ? "connected" : ""}`} onClick={connectWallet} disabled={connecting} title={wallet || undefined}>
            {connecting ? "Connecting…" : wallet ? shortHex(wallet, 6, 4) : "Connect wallet"}
          </button>
        </div>
      </div>
    </header>
    <main className="shell">
      <section className="page-heading">
        <div>
          {data && <a className="repo-path mono" href={`https://github.com/${data.repository}`} target="_blank" rel="noopener noreferrer">{data.repository}<span className="external-icon" aria-hidden="true" /></a>}
          <h1>{workspaceEmpty ? "My registry" : "Grant review"}</h1>
          <p>{workspaceEmpty ? "Open a GrantOverlap registry or create one on Studionet." : "Inspect GitHub evidence, grant decisions and program balances."}</p>
        </div>
        {data && <div className="heading-actions">
          {!isDemo && <button className="button" onClick={() => showModal("open")}>Open registry</button>}
          <button className="button" disabled={refreshing} onClick={() => isDemo ? refreshDemo() : openRegistry(workspace.address)}>{refreshing ? "Refreshing…" : "Refresh"}</button>
          {isDemo ? <button className="button primary" onClick={() => switchTab("workspace")}>Use my registry <span aria-hidden="true">→</span></button>
            : <button className="button primary" onClick={() => showModal("submit")}>Submit claim <span aria-hidden="true">+</span></button>}
        </div>}
      </section>
      {notice && <div className={`notice ${notice.isError ? "notice-error" : ""}`} role={notice.isError ? "alert" : "status"}>
        <span>{notice.text}</span><button className="icon-button" aria-label="Dismiss message" onClick={() => setNotice(null)}>×</button>
      </div>}
      {tx && <div className="transaction" role="status">
        <div><strong>{tx.kind === "deploy" ? "Registry deployment" : tx.kind === "program" ? "Program registration" : "Claim submission"}</strong>
          <span className="mono">{tx.status}</span></div>
        <External href={txUrl(tx.hash)} className="text-link">Explorer</External>
        {tx.terminal ? <button className="icon-button" aria-label="Dismiss receipt" onClick={() => setTx(null)}>×</button>
          : !running && <button className="button small" onClick={resume}>Check status</button>}
      </div>}
      {workspaceEmpty && <div className="setup-grid">
        <section className="panel setup-card"><h2>Open an existing registry</h2><p>Load finalized claims and program balances from a Studionet contract address.</p><button className="button" disabled={workspace.loading} onClick={() => showModal("open")}>{workspace.loading ? "Loading…" : "Open registry"}</button></section>
        <section className="panel setup-card"><h2>Deploy a registry</h2><p>Bind a new registry to a public GitHub repository and assign your program reviewers.</p><button className="button primary" onClick={() => showModal("deploy")}>Deploy registry <span aria-hidden="true">→</span></button></section>
      </div>}
      {data && <>
        <div className="registry-bar">
          <div className="registry-id">
            <span className={`live-state ${isDemo && demo.status === "snapshot" ? "cached" : ""}`}><i />{
              isDemo ? { checking: "Checking Studionet", live: "Finalized demo", snapshot: "Verified demo snapshot" }[demo.status] : "Finalized state"
            }</span>
            <button type="button" className="copy-address mono" onClick={copyAddress} title={data.address}>{shortHex(data.address, 10, 6)} <span aria-hidden="true">⧉</span></button>
          </div>
          <RegistryLinks data={data} />
        </div>
        <Dashboard key={isDemo ? "demo" : workspace.address} data={data} demo={isDemo} selected={selectedId}
          onSelect={isDemo ? setSelectedDemo : setSelected} onFindClaim={() => showModal("find-claim")}
          onFindProgram={() => showModal("find-program")} onAdd={() => showModal("program")} />
      </>}
      <footer><span>GrantOverlap on GenLayer Studionet</span><External href="https://github.com/TheFarLax/GrantOverlap">Contract source</External></footer>
    </main>
    {modal && <Modal title={modalTitles[modal]} onClose={closeModal}>
      {modal === "wallet" ? <div className="modal-body">
        <p>Open this page in a browser with an injected wallet, such as the MetaMask in-app browser.</p>
        <External className="button primary" href="https://metamask.io/download/">Get MetaMask</External>
      </div> : <form className="modal-body" onSubmit={onForm}>
        {modal === "open" && <label>Studionet contract address<input name="registry" required placeholder="0x…" defaultValue={workspace.address} autoComplete="off" /></label>}
        {modal === "deploy" && <>
          <p className="form-note">Your connected wallet becomes the deployer and can register grant programs.</p>
          <label>Public GitHub repository<input name="repo" required defaultValue="github/gitignore" placeholder="owner/repo" autoComplete="off" /></label>
        </>}
        {modal === "program" && <>
          <label>Program ID<input name="program" required placeholder="grant-a" maxLength={40} autoComplete="off" /></label>
          <label>Reviewer wallet<input name="reviewer" required defaultValue={wallet} placeholder="0x…" autoComplete="off" /></label>
          <label>Demo credit budget<input name="budget" required defaultValue="100" inputMode="numeric" autoComplete="off" /></label>
        </>}
        {modal === "submit" && <>
          <label>Grant program<select name="program" required defaultValue={workspace.data.programs.find((item) => sameAddress(item.reviewer, wallet))?.id ?? ""}>
            <option value="" disabled>Select a program</option>
            {workspace.data.programs.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
          </select></label>
          <div className="form-row">
            <label>Claim ID<input name="claimId" required maxLength={40} defaultValue={`claim-${crypto.randomUUID().slice(0, 8)}`} /></label>
            <label>Requested credits<input name="credits" inputMode="numeric" required defaultValue="10" /></label>
          </div>
          <label>Recipient wallet<input name="recipient" required placeholder="0x…" defaultValue={wallet} autoComplete="off" /></label>
          <label>GitHub commit SHA or URL<input name="commit" required placeholder="40-character SHA or commit URL" autoComplete="off" /></label>
          <label>Changed file path<input name="filePath" required placeholder="Python.gitignore" autoComplete="off" /></label>
          <label>Describe the delivered change<textarea name="description" required rows="3" placeholder="What does this diff deliver?" /></label>
        </>}
        {modal.startsWith("find-") && <label>{modal === "find-claim" ? "Claim ID" : "Program ID"}<input name="id" required maxLength={40} autoComplete="off" /></label>}
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <div className="modal-actions">
          <button type="button" className="button" onClick={closeModal}>Cancel</button>
          <button type="submit" className="button primary" disabled={running || workspace.loading}>{
            running ? "Waiting for wallet…" : workspace.loading ? "Loading…" : {
              open: "Open registry", deploy: "Deploy on Studionet", program: "Register program",
              submit: "Submit claim", "find-claim": "Find claim", "find-program": "Find program",
            }[modal]
          }</button>
        </div>
      </form>}
    </Modal>}
  </>;
}

createRoot(document.getElementById("app")).render(<App />);
