import { commitSha, repository } from "./domain.js";

export async function fetchPatch(repo, claim, signal) {
  const safeRepo = repository(repo);
  const sha = commitSha(claim.commit_url, safeRepo);
  const response = await fetch(`https://api.github.com/repos/${safeRepo}/commits/${sha}`, {
    headers: { Accept: "application/vnd.github+json" },
    signal,
  });
  if (!response.ok) {
    throw new Error(response.status === 403 || response.status === 429
      ? "GitHub rate limit reached. Open the source commit to inspect the diff."
      : `GitHub returned HTTP ${response.status} for the commit.`);
  }
  const commit = await response.json();
  if (commit.sha !== sha) throw new Error("GitHub returned a different commit.");
  const file = commit.files?.find((item) => item.filename === claim.file_path);
  if (!file?.patch) throw new Error("GitHub has no textual diff for this file in the selected commit.");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(file.patch));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { patch: file.patch, hash, verified: hash === claim.patch_sha256 };
}
