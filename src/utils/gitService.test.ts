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
import type { VFile } from './gitService.ts';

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

