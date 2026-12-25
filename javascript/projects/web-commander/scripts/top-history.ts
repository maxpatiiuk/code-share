// List top history entries to determine bookmarks to define
import { readFileSync, writeFileSync } from 'node:fs';

type HistoryTree = {
  __count?: number;
  [segment: string]: HistoryTree | number | undefined;
};

const directory = '/Users/mak13180/d/Takeout/Chrome';
const history: { 'Browser History': { url: string }[] } = JSON.parse(
  readFileSync(`${directory}/History.json`, 'utf8')
);
const tree: HistoryTree = Object.create(null);

for (let { url } of history['Browser History']) {
  if (url.startsWith('https://qawebgis.esri.com')) {
    url = url.replace('https://qawebgis.esri.com', 'https://webgis.esri.com');
  }
  let parent = tree;
  for (const segment of url.split('/').flatMap((part) => part.split('?'))) {
    if (segment === '__count') {
      throw new Error('History path segment conflicts with the visit count.');
    }
    const child = (parent[segment] ??= createNode());
    if (typeof child !== 'object') throw new Error('Invalid history tree node.');
    child.__count = (child.__count ?? 0) + 1;
    parent = child;
  }
}

const https = tree['https:'];
const root = typeof https === 'object' ? https[''] : undefined;
if (typeof root !== 'object') throw new Error('No HTTPS history entries found.');
writeFileSync(
  `${directory}/HistoryTree.json`,
  JSON.stringify(deepSort(root), null, 2)
);

function deepSort(tree: HistoryTree): HistoryTree {
  return Object.fromEntries(
    Object.entries(tree)
      .sort(([, first], [, second]) =>
        typeof first === 'object' && typeof second === 'object'
          ? (second.__count ?? 0) - (first.__count ?? 0)
          : 0
      )
      .map(([key, value]) => [
        key,
        typeof value === 'object' ? deepSort(value) : value,
      ])
  );
}

function createNode(): HistoryTree {
  const node: HistoryTree = Object.create(null);
  node.__count = 0;
  return node;
}