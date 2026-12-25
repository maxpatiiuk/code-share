import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ignoredRepos } from './ignoredRepos.ts';

const execFileAsync = promisify(execFile);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));

export type IgnoredRepos = Readonly<
  Record<string, readonly `${string}/${string}`[]>
>;

// Less activity, and smaller API limit
const githubSearchLimit = 100;
// GitHub Enterprise has no API limit. 300 wasn't enough some weeks
const fallbackSearchLimit = 400;
const subscriptionBatchSize = 80;
const SHOW_DAYS_AGO = true;

// Accept one or two hostnames; default to github.com
const HOSTS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['github.com'];

for (const host of HOSTS) {
  await runForHost(host);
}

async function runForHost(host: string): Promise<void> {
  const SEARCH_LIMIT =
    host === 'github.com' ? githubSearchLimit : fallbackSearchLimit;
  console.error(`🔍 Scanning ${host} for activity (Limit: ${SEARCH_LIMIT})...`);

  const stateFilePath = path.join(scriptDir, `activity-state.${host}.json`);

  const currentUser = await getCurrentUser(host);
  const history = await loadHistory(stateFilePath);

  // 1. "Same Day" Logic
  // We reset today's entry so we can re-run the script multiple times a day
  const today = new Date().toISOString().split('T')[0]!;
  if (history[0]?.date === today) {
    console.error(
      `   Found existing run for today (${today}). Refreshing data...`
    );
    history.shift();
  }

  // 2. Build Set of Known Keys
  const seenKeys = new Set<string>();
  for (const run of history) {
    for (const key of run.items) {
      seenKeys.add(key);
    }
  }

  // 3. Fetch Data
  const items = await fetchSearchResults(currentUser, host, SEARCH_LIMIT);

  if (items.length === 0) {
    console.log('No activity found.');
    return;
  }

  // 4. Identify New vs Updated Items
  const newItems: GithubItem[] = [];
  const potentialUpdates: { item: GithubItem; index: number }[] = [];
  let lastNewItemIndex = -1;

  items.forEach((item, index) => {
    const { org, repo } = parseRepoInfo(item);
    const key = createKey(org, repo, item.number);

    if (!seenKeys.has(key)) {
      newItems.push(item);
      lastNewItemIndex = index;
    } else {
      potentialUpdates.push({ item, index });
    }
  });

  // Filter updates: Only keep seen items that appeared *before* the last new item.
  // This implies they have been active recently (since they sort higher than a new item).
  const recentUpdates = potentialUpdates
    .filter((p) => p.index < lastNewItemIndex)
    .map((p) => p.item);

  // 5. Truncation Warning
  if (items.length >= SEARCH_LIMIT) {
    const oldestFetched = items[items.length - 1]!;
    const { org, repo } = parseRepoInfo(oldestFetched);
    const oldestKey = createKey(org, repo, oldestFetched.number);

    if (!seenKeys.has(oldestKey)) {
      console.warn(`\n⚠️  WARNING: Reached limit of ${SEARCH_LIMIT} items.`);
      console.warn(
        `   The oldest item fetched (${oldestFetched.title}) is still 'new'.`
      );
      console.warn(
        `   You may have missed activity. Run with a higher limit manually.\n`
      );
    }
  }

  const updatedItems = await filterSubscribedUpdates(recentUpdates, host);
  if (newItems.length === 0 && updatedItems.length === 0) {
    console.log('No new or updated activity found since last run.');
    return;
  }

  // 6. Output
  printReport(newItems, updatedItems, currentUser, host);

  // 7. Save History (Only new items are added to state)
  const runRecord: RunRecord = {
    date: today,
    items: newItems.map((item) => {
      const { org, repo } = parseRepoInfo(item);
      return createKey(org, repo, item.number);
    }),
  };

  // Store most recent first
  history.unshift(runRecord);
  await saveHistory(stateFilePath, history);
}

async function fetchSearchResults(
  currentUser: string,
  host: string,
  SEARCH_LIMIT: number
): Promise<GithubItem[]> {
  const fields =
    'id,number,title,url,repository,author,assignees,createdAt,state';
  const reposToIgnore = ignoredRepos[host] ?? [];
  const excludeQuery =
    reposToIgnore.length > 0
      ? ['--', ...reposToIgnore.map((repo) => `-repo:${repo}`)]
      : [];

  try {
    const { stdout } = await execFileAsync(
      'gh',
      [
        'search',
        'issues',
        '--involves',
        currentUser,
        '--sort',
        'updated',
        '--include-prs',
        '--limit',
        String(SEARCH_LIMIT),
        '--json',
        fields,
        ...excludeQuery,
      ],
      { env: { ...process.env, GH_HOST: host } }
    );
    const items = JSON.parse(stdout) as GithubItem[];
    if (reposToIgnore.length === 0) {
      return items;
    }
    const ignoredSet = new Set(reposToIgnore.map((repo) => repo.toLowerCase()));
    return items.filter(
      (item) => !ignoredSet.has(item.repository.nameWithOwner.toLowerCase())
    );
  } catch (err) {
    console.error(`Failed to fetch search results`, err);
    return [];
  }
}

async function filterSubscribedUpdates(
  items: GithubItem[],
  host: string
): Promise<GithubItem[]> {
  const batches: Promise<GithubItem[]>[] = [];
  for (let start = 0; start < items.length; start += subscriptionBatchSize) {
    batches.push(
      filterSubscriptionBatch(
        items.slice(start, start + subscriptionBatchSize),
        host
      )
    );
  }
  return (await Promise.all(batches)).flat();
}

/**
 * Ignore unsubscribed already reported items from activity report
 */
async function filterSubscriptionBatch(
  items: GithubItem[],
  host: string
): Promise<GithubItem[]> {
  const ids = JSON.stringify(items.map((item) => item.id));
  const query = `query {
    nodes(ids: ${ids}) {
      id
      ... on Issue { viewerSubscription }
      ... on PullRequest { viewerSubscription }
    }
  }`;

  try {
    const { stdout } = await execFileAsync('gh', [
      'api',
      'graphql',
      '--hostname',
      host,
      '--method',
      'POST',
      '-f',
      `query=${query}`,
    ]).catch((error: unknown) => {
      // gh exits nonzero on GraphQL errors even when some nodes succeeded.
      if (
        error instanceof Error &&
        'stdout' in error &&
        typeof error.stdout === 'string' &&
        error.stdout
      ) {
        return { stdout: error.stdout };
      }
      throw error;
    });
    const response: SubscriptionResponse = JSON.parse(stdout);
    const nodes = response.data?.nodes;
    if (!nodes) {
      throw new Error(
        response.errors?.[0]?.message ?? 'No subscription nodes returned'
      );
    }

    const subscriptions = new Map(
      nodes.flatMap((node) =>
        node ? [[node.id, node.viewerSubscription] as const] : []
      )
    );
    return items.filter((item) => {
      switch (subscriptions.get(item.id)) {
        case 'SUBSCRIBED':
          return true;
        case 'UNSUBSCRIBED':
        case 'IGNORED':
        case null:
          return false;
        default:
          console.warn(
            `Could not verify subscription for ${item.url}; keeping it in the report.`
          );
          return true;
      }
    });
  } catch (error) {
    console.warn(
      `Could not check subscriptions on ${host}; keeping affected updates.`,
      error
    );
    return items;
  }
}

function printReport(
  newItems: GithubItem[],
  updatedItems: GithubItem[],
  currentUser: string,
  host: string
): void {
  const repoMap = new Map<string, RepoGroup>();

  // Helper to process items into groups
  const processItem = (
    item: GithubItem,
    category: 'direct' | 'participated' | 'updated'
  ) => {
    const isAuthor = item.author.login === currentUser;
    const isAssignee = item.assignees.some((a) => a.login === currentUser);
    const isDependabotPr =
      item.url.includes('/pull/') && item.author.login === 'dependabot[bot]';

    if (category !== 'updated' && !isAuthor && !isAssignee && isDependabotPr) {
      return;
    }

    const fullName = item.repository.nameWithOwner;
    if (!repoMap.has(fullName)) {
      repoMap.set(fullName, {
        name: fullName,
        direct: [],
        participated: [],
        updated: [],
      });
    }
    const group = repoMap.get(fullName)!;

    if (category === 'updated') {
      group.updated.push(item);
      return;
    }

    if (isAuthor || isAssignee) {
      group.direct.push(item);
    } else {
      group.participated.push(item);
    }
  };

  // Process lists
  newItems.forEach((item) => processItem(item, 'direct')); // 'direct' logic handles splitting inside
  updatedItems.forEach((item) => processItem(item, 'updated'));

  // Output Loop
  console.log(
    `\n# Activity Report (${new Date().toLocaleDateString()}) — Host: ${host}\n`
  );

  for (const group of repoMap.values()) {
    console.log(`**${group.name}**`);

    if (group.direct.length > 0) {
      console.log(`- **Directly Worked On**`);
      group.direct.forEach((item) => printItem(item, currentUser));
    }

    if (group.participated.length > 0) {
      console.log(`- **Participated In**`);
      group.participated.forEach((item) => printItem(item, currentUser));
    }

    if (group.updated.length > 0) {
      console.log(`- **Previously Reported (Updated Recently)**`);
      group.updated.forEach((item) => printItem(item, currentUser));
    }
    console.log('');
  }
}

function printItem(item: GithubItem, currentUser: string): void {
  const type = item.url.includes('/pull/') ? 'PR' : 'Issue';

  if (
    type === 'PR' &&
    item.title.endsWith('- backport') &&
    item.author.login === 'webgis-sdk-bot[bot]'
  ) {
    return;
  }

  let daysSuffix = '';
  if (SHOW_DAYS_AGO) {
    const date = new Date(item.createdAt);
    const diffTime = Math.abs(Date.now() - date.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    daysSuffix = ` (${diffDays} days ago)`;
  }

  let authorSuffix = '';
  if (item.author.login !== currentUser) {
    authorSuffix = ` (by @${item.author.login})`;
  }

  // Format: - [PR](url) Title (by @user) (x days ago)
  console.log(
    `  - [\\[${type}\\]](${item.url}) ${item.title}${authorSuffix}${daysSuffix}`
  );
}

async function getCurrentUser(host: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      'gh',
      ['api', '--method', 'GET', 'user', '--jq', '.login'],
      { env: { ...process.env, GH_HOST: host } }
    );
    return stdout.trim();
  } catch (e) {
    console.error('Could not get current user. Are you logged in?');
    process.exit(1);
  }
}

function parseRepoInfo(item: GithubItem): { org: string; repo: string } {
  const parts = item.repository.nameWithOwner.split('/');
  return {
    org: parts[0]!,
    repo: parts[1]!,
  };
}

function createKey(org: string, repo: string, number: number): string {
  return `${org}/${repo}#${number}`;
}

async function loadHistory(stateFilePath: string): Promise<RunRecord[]> {
  try {
    const data = JSON.parse(await readFile(stateFilePath, 'utf8'));
    return Array.isArray(data) ? (data as RunRecord[]) : [];
  } catch (e) {
    return [];
  }
}

async function saveHistory(
  stateFilePath: string,
  history: RunRecord[]
): Promise<void> {
  await writeFile(stateFilePath, JSON.stringify(history, null, 2));
}

// --- Interfaces ---

interface GithubItem {
  id: string;
  number: number;
  title: string;
  url: string;
  state: string;
  createdAt: string;
  author: { login: string };
  assignees: { login: string }[];
  repository: {
    name: string;
    nameWithOwner: string;
  };
}

interface SubscriptionResponse {
  data?: {
    nodes:
      | ({
          id: string;
          viewerSubscription?: 'SUBSCRIBED' | 'UNSUBSCRIBED' | 'IGNORED' | null;
        } | null)[]
      | null;
  } | null;
  errors?: { message: string }[];
}

interface RunRecord {
  date: string;
  items: string[]; // Compact format: "org/repo#number"
}

interface RepoGroup {
  name: string;
  direct: GithubItem[];
  participated: GithubItem[];
  updated: GithubItem[];
}
