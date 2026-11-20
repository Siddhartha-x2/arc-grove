// Read-only GitHub connector: recent commits and open pull requests for the
// repositories you list. Uses your own fine-grained token (read-only access to
// contents/metadata and pull requests), kept DPAPI-protected in the ARC profile;
// public repositories work without one. Commit text is shown as data only.
import fs from 'node:fs';
import path from 'node:path';

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
export function createGithubConnector({ dataDir, secrets, fetchImpl = fetch, now = Date.now }) {
  const file = path.join(dataDir, 'github.json');
  const repos = () => {
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(list) ? list.filter((r) => typeof r === 'string' && REPO.test(r)) : [];
    } catch {
      return [];
    }
  };
  async function api(route, token) {
    let r;
    try {
      r = await fetchImpl('https://api.github.com' + route, {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'ARC-local-agent',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch {
      throw Object.assign(new Error('GitHub is unavailable right now.'), { code: 'unavailable' });
    }
    if (r.status === 401) throw Object.assign(new Error('GitHub rejected ARC’s token. Replace it with: node arc/cli.mjs github-token'), { code: 'unauthorized' });
    if (r.status === 403 || r.status === 429) throw Object.assign(new Error('GitHub refused or rate-limited the request. Try again later.'), { code: 'rate-limited' });
    if (r.status === 404) throw Object.assign(new Error('Repository not found (or the token can’t see it).'), { code: 'not-found' });
    if (!r.ok) throw Object.assign(new Error('GitHub is unavailable right now.'), { code: 'unavailable' });
    return r.json();
  }
  return {
    name: 'github',
    capabilities: [{ tool: 'github.recent_activity', scope: 'listed repositories, read-only', effect: 'read' }],
    async status() {
      const list = repos();
      return list.length
        ? { state: 'connected', repositories: list.length, token: !!(await secrets.get('github')) }
        : { state: 'not-connected', message: 'No GitHub repositories added to ARC yet.' };
    },
    repos,
    async activity(repo, days = 7) {
      const token = await secrets.get('github');
      const since = new Date(now() - days * 86400000).toISOString();
      const [commits, pulls] = await Promise.all([
        api(`/repos/${repo}/commits?since=${encodeURIComponent(since)}&per_page=20`, token),
        api(`/repos/${repo}/pulls?state=open&per_page=10`, token),
      ]);
      if (!Array.isArray(commits) || !Array.isArray(pulls)) throw new Error('GitHub returned an unexpected response.');
      return {
        repo,
        days,
        commits: commits.map((c) => ({
          sha: String(c.sha ?? '').slice(0, 7),
          message: String(c.commit?.message ?? '').split('\n')[0].slice(0, 120),
          date: String(c.commit?.author?.date ?? '').slice(0, 10),
        })),
        pulls: pulls.map((p) => ({ number: p.number, title: String(p.title ?? '').slice(0, 120) })),
      };
    },
    add(repo) {
      if (!REPO.test(String(repo))) throw new Error('Use owner/name, for example Siddhartha-x2/arc-grove.');
      const list = [...new Set([...repos(), repo])];
      fs.writeFileSync(file, JSON.stringify(list, null, 2), { mode: 0o600 });
      return list;
    },
    remove(repo) {
      const list = repos().filter((r) => r !== repo);
      fs.writeFileSync(file, JSON.stringify(list, null, 2), { mode: 0o600 });
      return list;
    },
    setToken: (token) => {
      if (!/^(github_pat_|ghp_)[\w]{20,255}$/.test(String(token ?? ''))) throw new Error('That does not look like a GitHub token.');
      return secrets.set('github', token);
    },
    removeToken: () => secrets.remove('github'),
  };
}
