/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFileDiff,
  computeWorkingTreeChanges,
  createCommit,
  GitHubApiClient,
  GitHubApiError,
  sanitizeGitHubToken,
  isGitHubAuthError,
} from './gitService.ts';
import type { VFileRef } from './gitService.ts';
import type { VFile } from './fileSystem.ts';

test('computeFileDiff detects added files', () => {
  const diff = computeFileDiff('index.html', null, '<h1>Hello World</h1>\n<p>Welcome</p>');
  assert.equal(diff.status, 'added');
  assert.equal(diff.additions, 2);
  assert.equal(diff.deletions, 0);
  assert.equal(diff.lines[0].type, 'add');
});

test('computeFileDiff detects deleted files', () => {
  const diff = computeFileDiff('old.js', 'console.log(1);\nconsole.log(2);', null);
  assert.equal(diff.status, 'deleted');
  assert.equal(diff.additions, 0);
  assert.equal(diff.deletions, 2);
  assert.equal(diff.lines[0].type, 'delete');
});

test('computeFileDiff computes line modifications', () => {
  const oldText = 'const a = 1;\nconst b = 2;\nconsole.log(a);';
  const newText = 'const a = 1;\nconst b = 99;\nconsole.log(a);';
  const diff = computeFileDiff('app.js', oldText, newText);

  assert.equal(diff.status, 'modified');
  assert.ok(diff.additions > 0);
  assert.ok(diff.deletions > 0);
});

test('computeWorkingTreeChanges calculates delta across files', () => {
  const baseFiles: Record<string, VFile> = {
    'style.css': {
      path: 'style.css',
      name: 'style.css',
      content: 'body { color: red; }',
      isBinary: false,
      size: 20,
      lastModified: 100,
    },
    'deleted.txt': {
      path: 'deleted.txt',
      name: 'deleted.txt',
      content: 'gone',
      isBinary: false,
      size: 4,
      lastModified: 100,
    },
  };

  const currentFiles: Record<string, VFile> = {
    'style.css': {
      path: 'style.css',
      name: 'style.css',
      content: 'body { color: blue; }',
      isBinary: false,
      size: 21,
      lastModified: 200,
    },
    'newFile.ts': {
      path: 'newFile.ts',
      name: 'newFile.ts',
      content: 'export const x = 10;',
      isBinary: false,
      size: 20,
      lastModified: 200,
    },
  };

  const changes = computeWorkingTreeChanges(baseFiles, currentFiles);
  assert.equal(changes.length, 3); // 1 modified, 1 deleted, 1 added
  const modified = changes.find((c) => c.status === 'modified');
  const added = changes.find((c) => c.status === 'added');
  const deleted = changes.find((c) => c.status === 'deleted');

  assert.ok(modified);
  assert.ok(added);
  assert.ok(deleted);
});

test('createCommit generates valid commit object with shortId', () => {
  const commit = createCommit('Add Material 3 styles', 'main', 'Alice');
  assert.equal(commit.message, 'Add Material 3 styles');
  assert.equal(commit.branch, 'main');
  assert.equal(commit.author.name, 'Alice');
  assert.equal(commit.shortId.length, 7);
  assert.equal(commit.id.length, 40);
});

test('GitHubApiClient.fetchRepoTree aborts remaining batches immediately on AbortSignal', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  const controller = new AbortController();

  // Mock 12 blobs (> 1 batch of 8) so abort after tree or batch 1 stops batch 2
  const tree = Array.from({ length: 12 }, (_, idx) => ({
    path: `file${idx}.txt`,
    type: 'blob',
    sha: `sha-${idx}`,
    mode: '100644',
  }));

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    fetchCount++;
    if (init?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const u = String(url);
    if (u.includes('/git/trees/')) {
      return new Response(JSON.stringify({ tree }), { status: 200 });
    }
    // Abort on the 2nd blob request so batch 2 never runs
    if (fetchCount >= 3) {
      controller.abort();
    }
    return new Response(
      JSON.stringify({ encoding: 'base64', content: btoa('hello'), size: 5 }),
      { status: 200 }
    );
  }) as typeof fetch;

  try {
    const client = new GitHubApiClient('test-token');
    await assert.rejects(
      () => client.fetchRepoTree('owner', 'repo', 'main', undefined, controller.signal),
      (err: any) => err?.name === 'AbortError'
    );
    // Should have stopped after batch 1 (1 tree + <= 8 blobs = <= 9 fetches, never all 13)
    assert.ok(fetchCount <= 9, `Expected <= 9 fetches after abort, got ${fetchCount}`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('sanitizeGitHubToken strips quotes, prefixes, and stray whitespace', () => {
  assert.equal(sanitizeGitHubToken('  "Bearer ghp_abc123" \n'), 'ghp_abc123');
  assert.equal(sanitizeGitHubToken("Authorization: token github_pat_xyz\u200B"), 'github_pat_xyz');
  assert.equal(sanitizeGitHubToken('`ghp_clean_token`'), 'ghp_clean_token');
  assert.equal(sanitizeGitHubToken('   '), '');
});

test('GitHubApiClient surfaces structured 401 GitHubApiError for Bad credentials', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({ message: 'Bad credentials' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const client = new GitHubApiClient('expired-token');
    await assert.rejects(
      () => client.getAuthenticatedUser(),
      (err: any) =>
        err instanceof GitHubApiError &&
        err.status === 401 &&
        err.isAuthError === true &&
        isGitHubAuthError(err) &&
        err.message.includes('Bad credentials')
    );

    const emptyClient = new GitHubApiClient('   ');
    await assert.rejects(
      () => emptyClient.getAuthenticatedUser(),
      (err: any) => err instanceof GitHubApiError && err.status === 401 && isGitHubAuthError(err)
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GitHubApiClient Issues and Comments methods filter PRs and map comments cleanly', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/issues?state=all')) {
      return new Response(
        JSON.stringify([
          {
            id: 101,
            number: 12,
            title: 'Real Issue',
            body: 'Details here',
            state: 'open',
            user: { login: 'alice', avatar_url: 'https://example.com/a.png' },
            labels: [{ id: 1, name: 'bug', color: 'ba1a1a' }],
            comments: 2,
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-02T00:00:00Z',
          },
          {
            id: 102,
            number: 13,
            title: 'Pull Request masked as issue',
            body: 'PR',
            state: 'open',
            pull_request: { url: 'https://api.github.com/repos/o/r/pulls/13' },
            user: { login: 'bob' },
            labels: [],
            comments: 0,
            created_at: '2026-12-01T00:00:00Z',
          },
        ]),
        { status: 200 }
      );
    }
    if (u.includes('/issues/12/comments') && init?.method === 'POST') {
      const payload = JSON.parse(String(init.body || '{}'));
      return new Response(
        JSON.stringify({
          id: 5001,
          body: payload.body,
          user: { login: 'tester' },
          created_at: '2026-12-03T00:00:00Z',
        }),
        { status: 201 }
      );
    }
    if (u.includes('/issues/12/comments')) {
      return new Response(
        JSON.stringify([
          {
            id: 4001,
            body: 'Reproduced locally',
            user: { login: 'bob' },
            created_at: '2026-12-02T01:00:00Z',
          },
        ]),
        { status: 200 }
      );
    }
    if (u.includes('/pulls/7/comments')) {
      return new Response(
        JSON.stringify([
          {
            id: 6001,
            body: 'Check null guard',
            user: { login: 'reviewer' },
            path: 'app.js',
            line: 4,
            diff_hunk: '@@ -1,4 +1,5 @@',
            created_at: '2026-12-02T02:00:00Z',
          },
        ]),
        { status: 200 }
      );
    }
    if (u.includes('/commits/abc1234/comments')) {
      return new Response(
        JSON.stringify([
          {
            id: 7001,
            body: 'Clean refactor',
            user: { login: 'lead' },
            path: 'index.ts',
            line: 10,
            created_at: '2026-12-02T03:00:00Z',
          },
        ]),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;

  try {
    const client = new GitHubApiClient('valid-token');
    const issues = await client.getIssues('o', 'r', 'all');
    assert.equal(issues.length, 1);
    assert.equal(issues[0].number, 12);
    assert.equal(issues[0].labels[0].name, 'bug');

    const issueComments = await client.getIssueComments('o', 'r', 12);
    assert.equal(issueComments.length, 1);
    assert.equal(issueComments[0].body, 'Reproduced locally');

    const createdComment = await client.createIssueComment('o', 'r', 12, 'Fixed now');
    assert.equal(createdComment.body, 'Fixed now');

    const prComments = await client.getPullRequestReviewComments('o', 'r', 7);
    assert.equal(prComments[0].path, 'app.js');
    assert.equal(prComments[0].line, 4);

    const commitComments = await client.getCommitComments('o', 'r', 'abc1234');
    assert.equal(commitComments[0].body, 'Clean refactor');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GitHubApiClient retries transient Failed to fetch network errors and surfaces clear error if exhausted', async () => {
  const originalFetch = globalThis.fetch;
  let attempts = 0;

  // 1. Transient failure twice, succeeds on 3rd attempt
  globalThis.fetch = (async () => {
    attempts++;
    if (attempts < 3) {
      throw new TypeError('Failed to fetch');
    }
    return new Response(
      JSON.stringify({ login: 'octocat', name: 'Octo', avatar_url: '', html_url: '', public_repos: 1 }),
      { status: 200 }
    );
  }) as typeof fetch;

  try {
    const client = new GitHubApiClient('valid-token');
    const user = await client.getAuthenticatedUser();
    assert.equal(user.login, 'octocat');
    assert.equal(attempts, 3);

    // 2. Always fails -> descriptive GitHubApiError(0, ...)
    attempts = 0;
    globalThis.fetch = (async () => {
      attempts++;
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    await assert.rejects(
      () => client.getAuthenticatedUser(),
      (err: any) =>
        err instanceof GitHubApiError &&
        err.status === 0 &&
        err.message.includes('Network error contacting GitHub API') &&
        err.message.includes('Failed to fetch')
    );
    assert.equal(attempts, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GitHubApiClient.commitAndPushFiles reuses unchanged base SHAs and offloads large text blobs', async () => {
  const originalFetch = globalThis.fetch;
  const blobUploads: Array<{ encoding: string; size: number }> = [];
  let postedTree: any = null;
  let patchedRef: any = null;

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/git/ref/heads/main') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ object: { sha: 'parent-commit-sha' } }), { status: 200 });
    }
    if (u.endsWith('/git/commits/parent-commit-sha')) {
      return new Response(JSON.stringify({ tree: { sha: 'base-tree-sha' } }), { status: 200 });
    }
    if (u.endsWith('/git/blobs') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      blobUploads.push({ encoding: body.encoding, size: String(body.content || '').length });
      return new Response(JSON.stringify({ sha: `uploaded-sha-${blobUploads.length}` }), { status: 201 });
    }
    if (u.endsWith('/git/trees') && init?.method === 'POST') {
      postedTree = JSON.parse(String(init.body || '{}'));
      return new Response(JSON.stringify({ sha: 'new-tree-sha' }), { status: 201 });
    }
    if (u.endsWith('/git/commits') && init?.method === 'POST') {
      return new Response(JSON.stringify({ sha: 'new-commit-sha-1234567' }), { status: 201 });
    }
    if (u.endsWith('/git/refs/heads/main') && init?.method === 'PATCH') {
      patchedRef = JSON.parse(String(init.body || '{}'));
      return new Response(JSON.stringify({ object: { sha: patchedRef.sha } }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;

  try {
    const unchangedVideo: VFileRef = {
      path: 'albums/track.mp4',
      name: 'track.mp4',
      content: 'data:video/mp4;base64,AAAA',
      isBinary: true,
      size: 10800000,
      lastModified: 100,
      sha: 'existing-video-sha-999',
    };
    const bigText = 'x'.repeat(140 * 1024); // > 128 KB inline threshold
    const bigTextFile: VFileRef = {
      path: 'docs/large.json',
      name: 'large.json',
      content: bigText,
      isBinary: false,
      size: bigText.length,
      lastModified: 200,
    };
    const smallFile: VFileRef = {
      path: 'src/index.ts',
      name: 'index.ts',
      content: 'export const ok = true;',
      isBinary: false,
      size: 23,
      lastModified: 200,
    };

    const client = new GitHubApiClient('valid-token');
    const commitSha = await client.commitAndPushFiles(
      'owner',
      'repo',
      'main',
      'Fast commit',
      {
        'albums/track.mp4': unchangedVideo,
        'docs/large.json': bigTextFile,
        'src/index.ts': smallFile,
      },
      true,
      [],
      undefined,
      false,
      { existingBaseFiles: { 'albums/track.mp4': unchangedVideo } }
    );

    assert.equal(commitSha, 'new-commit-sha-1234567');
    // Unchanged 10.8MB video was NOT re-uploaded; only bigTextFile was offloaded to /git/blobs
    assert.equal(blobUploads.length, 1);
    assert.equal(blobUploads[0].encoding, 'utf-8');
    assert.equal(blobUploads[0].size, 140 * 1024);

    const videoTreeEntry = postedTree.tree.find((t: any) => t.path === 'albums/track.mp4');
    const bigTreeEntry = postedTree.tree.find((t: any) => t.path === 'docs/large.json');
    const smallTreeEntry = postedTree.tree.find((t: any) => t.path === 'src/index.ts');
    assert.equal(videoTreeEntry.sha, 'existing-video-sha-999');
    assert.equal(bigTreeEntry.sha, 'uploaded-sha-1');
    assert.equal(smallTreeEntry.content, 'export const ok = true;');
    assert.equal(patchedRef.sha, 'new-commit-sha-1234567');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GitHubApiClient.fetchRepoTree decodes UTF-8 cleanly and reuses blob cache on repeat SHA', async () => {
  const originalFetch = globalThis.fetch;
  let blobFetchCount = 0;

  const utf8Sample = 'console.log("🎵 Café 日本語");';
  const utf8Bytes = new TextEncoder().encode(utf8Sample);
  let binStr = '';
  for (const b of utf8Bytes) binStr += String.fromCharCode(b);
  const utf8Base64 = btoa(binStr);

  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('/git/trees/')) {
      return new Response(
        JSON.stringify({
          tree: [
            { path: 'greet.js', type: 'blob', sha: 'unique-utf8-sha-v1', mode: '100644', size: utf8Bytes.length },
          ],
        }),
        { status: 200 }
      );
    }
    if (u.includes('/git/blobs/unique-utf8-sha-v1')) {
      blobFetchCount++;
      return new Response(
        JSON.stringify({ encoding: 'base64', content: utf8Base64, size: utf8Bytes.length }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;

  try {
    const client = new GitHubApiClient('valid-token');
    const first = await client.fetchRepoTree('owner', 'repo', 'main');
    assert.equal(first['greet.js'].content, utf8Sample);
    assert.equal(first['greet.js'].isBinary, false);
    assert.equal(blobFetchCount, 1);

    // Second tree fetch with same SHA serves directly from in-memory blobCache (0 additional blob fetches)
    const second = await client.fetchRepoTree('owner', 'repo', 'dev');
    assert.equal(second['greet.js'].content, utf8Sample);
    assert.equal(blobFetchCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('createCommit and GitHubApiClient.getRepoCommits parse title and extended description', async () => {
  const localCommit = createCommit('feat(ui): header link\n\nOpen active repo on GitHub.', 'main', 'Alex');
  assert.equal(localCommit.message, 'feat(ui): header link');
  assert.equal(localCommit.description, 'Open active repo on GitHub.');

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    return new Response(
      JSON.stringify([
        {
          sha: '1234567890abcdef1234567890abcdef12345678',
          commit: {
            message: 'fix(git): support commit descriptions\n\nKeep commit body intact in history.',
            author: { name: 'cgens67', email: 'c@example.com', date: '2026-12-25T00:00:00Z' },
          },
          stats: { total: 2 },
        },
      ]),
      { status: 200 }
    );
  }) as typeof fetch;

  try {
    const client = new GitHubApiClient('valid-token');
    const commits = await client.getRepoCommits('cgens67', 'avidtune', 'main', 10);
    assert.equal(commits.length, 1);
    assert.equal(commits[0].message, 'fix(git): support commit descriptions');
    assert.equal(commits[0].description, 'Keep commit body intact in history.');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GitHubApiClient.updateRepoVisibility patches repository private flag on GitHub', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method?: string; body: any }> = [];

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ url: String(url), method: init?.method, body });
    return new Response(
      JSON.stringify({
        id: 42,
        name: 'avidtune',
        full_name: 'cgens67/avidtune',
        description: 'Audio app',
        default_branch: 'main',
        private: Boolean(body.private),
        html_url: 'https://github.com/cgens67/avidtune',
        updated_at: '2026-12-25T01:00:00Z',
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  try {
    const client = new GitHubApiClient('valid-token');
    const privRepo = await client.updateRepoVisibility('cgens67', 'avidtune', true);
    assert.equal(calls[0].method, 'PATCH');
    assert.equal(calls[0].url, 'https://api.github.com/repos/cgens67/avidtune');
    assert.equal(calls[0].body.private, true);
    assert.equal(privRepo.private, true);
    assert.equal(privRepo.htmlUrl, 'https://github.com/cgens67/avidtune');

    const pubRepo = await client.updateRepoVisibility('cgens67', 'avidtune', false);
    assert.equal(calls[1].body.private, false);
    assert.equal(pubRepo.private, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('commitAndPushFiles reuses matching remote blob SHAs after ZIP import, deduplicates duplicates, and uploads serially', async () => {
  const originalFetch = globalThis.fetch;

  // Compute genuine Git blob SHA-1 for "UNCHANGED_ICON" so mock remote tree matches it
  const crypto = await import('node:crypto');
  const unchangedText = 'UNCHANGED_ASSET_CONTENT';
  const unchangedBytes = Buffer.from(unchangedText, 'utf8');
  const unchangedSha = crypto
    .createHash('sha1')
    .update(Buffer.concat([Buffer.from(`blob ${unchangedBytes.length}\0`), unchangedBytes]))
    .digest('hex');

  let inFlightBlobPosts = 0;
  let maxInFlightBlobPosts = 0;
  const blobPostPayloads: string[] = [];
  let postedTree: any = null;

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/git/ref/heads/main')) {
      return new Response(JSON.stringify({ object: { sha: 'parent-sha' } }), { status: 200 });
    }
    if (u.endsWith('/git/commits/parent-sha')) {
      return new Response(JSON.stringify({ tree: { sha: 'remote-tree-sha' } }), { status: 200 });
    }
    if (u.includes('/git/trees/remote-tree-sha?recursive=1')) {
      return new Response(
        JSON.stringify({
          tree: [{ path: 'res/icon.png', type: 'blob', sha: unchangedSha, mode: '100644' }],
        }),
        { status: 200 }
      );
    }
    if (u.endsWith('/git/blobs') && init?.method === 'POST') {
      inFlightBlobPosts++;
      maxInFlightBlobPosts = Math.max(maxInFlightBlobPosts, inFlightBlobPosts);
      await new Promise((r) => setTimeout(r, 15));
      inFlightBlobPosts--;
      const body = JSON.parse(String(init.body || '{}'));
      blobPostPayloads.push(body.content);
      return new Response(JSON.stringify({ sha: `new-blob-sha-${blobPostPayloads.length}` }), { status: 201 });
    }
    if (u.endsWith('/git/trees') && init?.method === 'POST') {
      postedTree = JSON.parse(String(init.body || '{}'));
      return new Response(JSON.stringify({ sha: 'uploaded-tree-sha' }), { status: 201 });
    }
    if (u.endsWith('/git/commits') && init?.method === 'POST') {
      return new Response(JSON.stringify({ sha: 'final-commit-sha' }), { status: 201 });
    }
    if (u.endsWith('/git/refs/heads/main') && init?.method === 'PATCH') {
      return new Response(JSON.stringify({ object: { sha: 'final-commit-sha' } }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;

  try {
    const client = new GitHubApiClient('valid-token', { rateLimitBaseDelayMs: 0 });
    const dupBase64 = Buffer.from('DUPLICATE_NEW_BINARY_BYTES').toString('base64');
    const unchangedBase64 = unchangedBytes.toString('base64');

    const progressEvents: any[] = [];
    const sha = await client.commitAndPushFiles(
      'owner',
      'repo',
      'main',
      'Import zip cleanly',
      {
        // Note: no .sha property at all (simulating fresh ZIP extract with baseFiles = {})
        'res/icon.png': {
          path: 'res/icon.png',
          name: 'icon.png',
          content: `data:image/png;base64,${unchangedBase64}`,
          isBinary: true,
          size: unchangedBytes.length,
          lastModified: 1,
        },
        'assets/dup-a.png': {
          path: 'assets/dup-a.png',
          name: 'dup-a.png',
          content: `data:image/png;base64,${dupBase64}`,
          isBinary: true,
          size: 26,
          lastModified: 1,
        },
        'assets/dup-b.png': {
          path: 'assets/dup-b.png',
          name: 'dup-b.png',
          content: `data:image/png;base64,${dupBase64}`,
          isBinary: true,
          size: 26,
          lastModified: 1,
        },
      },
      true,
      [],
      undefined,
      false,
      {
        existingBaseFiles: {},
        minBlobDelayMs: 0,
        onProgress: (p) => progressEvents.push(p),
      }
    );

    assert.equal(sha, 'final-commit-sha');
    // Only 1 POST /git/blobs (unchanged reused via SHA-1, 2 identical files deduplicated into 1 upload)
    assert.equal(blobPostPayloads.length, 1);
    assert.equal(maxInFlightBlobPosts, 1);
    assert.equal(postedTree.tree.find((t: any) => t.path === 'res/icon.png')?.sha, unchangedSha);
    assert.equal(postedTree.tree.find((t: any) => t.path === 'assets/dup-a.png')?.sha, 'new-blob-sha-1');
    assert.equal(postedTree.tree.find((t: any) => t.path === 'assets/dup-b.png')?.sha, 'new-blob-sha-1');
    assert.ok(progressEvents.some((p) => p.reusedCount >= 1));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GitHubApiClient retries 403 secondary rate limit and labels exhausted rate limit errors without repo-scope confusion', async () => {
  const originalFetch = globalThis.fetch;
  let blobAttempts = 0;

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/git/ref/heads/main')) {
      return new Response(JSON.stringify({ object: { sha: 'p-sha' } }), { status: 200 });
    }
    if (u.endsWith('/git/commits/p-sha')) {
      return new Response(JSON.stringify({ tree: { sha: 't-sha' } }), { status: 200 });
    }
    if (u.endsWith('/git/blobs') && init?.method === 'POST') {
      blobAttempts++;
      if (blobAttempts <= 2) {
        return new Response(
          JSON.stringify({ message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' }),
          { status: 403, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ sha: 'ok-blob-sha' }), { status: 201 });
    }
    if (u.endsWith('/git/trees') && init?.method === 'POST') {
      return new Response(JSON.stringify({ sha: 'new-tree' }), { status: 201 });
    }
    if (u.endsWith('/git/commits') && init?.method === 'POST') {
      return new Response(JSON.stringify({ sha: 'recovered-commit-sha' }), { status: 201 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;

  try {
    const client = new GitHubApiClient('valid-token', { rateLimitBaseDelayMs: 5 });
    const progressPhases: string[] = [];
    const sha = await client.commitAndPushFiles(
      'owner',
      'repo',
      'main',
      'Recover from rate limit',
      {
        'bin/app.bin': {
          path: 'bin/app.bin',
          name: 'app.bin',
          content: 'data:application/octet-stream;base64,AQID',
          isBinary: true,
          size: 3,
          lastModified: 1,
        },
      },
      true,
      [],
      undefined,
      false,
      {
        minBlobDelayMs: 0,
        onProgress: (p) => progressPhases.push(p.phase),
      }
    );

    assert.equal(sha, 'recovered-commit-sha');
    assert.equal(blobAttempts, 3);
    assert.ok(progressPhases.includes('rate_limit'));

    // Also verify exhausted 403 secondary rate limit surfaces isRateLimitError=true & no misleading "repo" scope message
    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }),
        { status: 403, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    await assert.rejects(
      () => client.createIssue('owner', 'repo', 'Test', 'Body'),
      (err: any) =>
        err instanceof GitHubApiError &&
        err.isRateLimitError === true &&
        err.isPermissionError === false &&
        !err.message.includes('repo')
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

