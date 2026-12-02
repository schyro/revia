/** Commits files to a GitHub branch through the Git Data API (no clone needed). */

import { GitHubError, type GitHubClient } from "./github-app";

export interface CommitFile {
  path: string;
  content: Uint8Array;
}

export interface CommitFilesOptions {
  /** `owner/name` */
  fullName: string;
  branch: string;
  files: CommitFile[];
  message: string;
}

function toBase64(bytes: Uint8Array): string {
  // Chunked so large inputs do not exceed the argument limit of String.fromCharCode.
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Encodes each segment but keeps the slashes GitHub expects in repo and ref paths. */
const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

/** Creates one commit containing `files` on top of the branch head and returns its sha. */
export async function commitFiles(client: GitHubClient, token: string, options: CommitFilesOptions): Promise<string> {
  const repo = encodePath(options.fullName);
  const branch = encodePath(options.branch);

  let head: { commit: { sha: string; commit: { tree: { sha: string } } } };
  try {
    head = await client.request("GET", `/repos/${repo}/branches/${branch}`, { token });
  } catch (error) {
    if (error instanceof GitHubError && (error.status === 404 || error.status === 409)) {
      throw new GitHubError(
        error.status,
        error.method,
        error.path,
        `The data repo ${options.fullName} has no commits on branch ${options.branch}; create it with a README.`,
      );
    }
    throw error;
  }
  const headSha = head.commit.sha;

  const tree: { path: string; mode: "100644"; type: "blob"; sha: string }[] = [];
  for (const file of options.files) {
    const blob = await client.request<{ sha: string }>("POST", `/repos/${repo}/git/blobs`, {
      token,
      body: { content: toBase64(file.content), encoding: "base64" },
    });
    tree.push({ path: file.path, mode: "100644", type: "blob", sha: blob.sha });
  }

  const newTree = await client.request<{ sha: string }>("POST", `/repos/${repo}/git/trees`, {
    token,
    body: { base_tree: head.commit.commit.tree.sha, tree },
  });
  const commit = await client.request<{ sha: string }>("POST", `/repos/${repo}/git/commits`, {
    token,
    body: { message: options.message, tree: newTree.sha, parents: [headSha] },
  });
  await client.request("PATCH", `/repos/${repo}/git/refs/heads/${branch}`, {
    token,
    body: { sha: commit.sha, force: false },
  });
  return commit.sha;
}
