import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const projectDir = fileURLToPath(new URL('../', import.meta.url));
const outputDir = join(homedir(), 'Library/Application Support/Web Commander/Focus Helper');
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sources = [
  'src/ui/vscode-tabs.js',
  'src/ui/focus-helper/focus-controller.js',
  'src/ui/focus-helper/background.js',
];

await main();

async function main() {
  const controllerId = process.argv[2];
  if (process.platform !== 'darwin' || !/^[a-p]{32}$/.test(controllerId ?? '')) {
    throw new Error('Usage on macOS: node scripts/package-focus-helper.js <Web Commander extension ID>');
  }

  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  const keyPath = join(outputDir, 'signing-key.pem');
  const privateKey = await loadOrCreateKey(keyPath);
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const helperId = extensionId(publicKey);
  const updatePath = join(outputDir, 'update.xml');
  const packagePath = join(outputDir, 'focus-helper.crx');
  const profilePath = join(outputDir, 'web-commander-focus-helper.mobileconfig');
  const metadataPath = join(outputDir, 'package-metadata.json');
  const updateUrl = pathToFileURL(updatePath).href;
  const template = JSON.parse(await readFile(join(projectDir, 'src/ui/focus-helper/manifest.json'), 'utf8'));
  const manifest = {
    ...template,
    key: publicKey.toString('base64'),
    update_url: updateUrl,
    externally_connectable: { ids: [controllerId] },
  };
  const contents = await Promise.all(sources.map((source) => readFile(join(projectDir, source))));
  const hash = createHash('sha256').update(JSON.stringify(manifest));
  for (const content of contents) hash.update(content);
  const sourceHash = hash.digest('hex');
  const previousMetadata = await readOptional(metadataPath);
  if (previousMetadata) {
    const previous = JSON.parse(previousMetadata);
    const comparison = compareVersions(manifest.version, previous.version);
    if (comparison < 0 || (comparison === 0 && sourceHash !== previous.sourceHash)) {
      throw new Error('Increase the focus helper version in its manifest before packaging changed code');
    }
  }

  const stage = await mkdtemp(join(outputDir, '.package-'));
  try {
    const extensionDir = join(stage, 'extension');
    await mkdir(extensionDir);
    await writeFile(join(extensionDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    for (const source of sources) {
      const destination = join(extensionDir, source);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(join(projectDir, source), destination);
    }
    await promisify(execFile)(chromePath, [
      `--user-data-dir=${join(stage, 'chrome-profile')}`,
      `--pack-extension=${extensionDir}`,
      `--pack-extension-key=${keyPath}`,
    ]);
    await writeFile(join(stage, 'update.xml'), updateManifest(helperId, pathToFileURL(packagePath).href, manifest.version));
    await writeFile(join(stage, 'profile.mobileconfig'), configurationProfile(helperId, updateUrl));
    await writeFile(join(stage, 'metadata.json'), JSON.stringify({ version: manifest.version, sourceHash }, null, 2));
    await rename(`${extensionDir}.crx`, packagePath);
    await rename(join(stage, 'update.xml'), updatePath);
    await rename(join(stage, 'profile.mobileconfig'), profilePath);
    await rename(join(stage, 'metadata.json'), metadataPath);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }

  console.log(`Web Commander extension ID: ${controllerId}`);
  console.log(`Helper extension ID: ${helperId}`);
  console.log(`Profile (not installed): ${profilePath}`);
  console.log(`Local update manifest: ${updatePath}`);
  console.log(`Private signing key (do not share): ${keyPath}`);
  console.log(`After installing the profile, run in Web Commander's service worker console:\nawait chrome.storage.local.set({ focusEmulationHelperId: '${helperId}' });`);
}

/** @param {string} keyPath */
async function loadOrCreateKey(keyPath) {
  let key = await readOptional(keyPath);
  if (!key) {
    const generated = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    key = generated.privateKey;
    await writeFile(keyPath, key, { flag: 'wx', mode: 0o600 });
  }
  if ((await stat(keyPath)).mode & 0o077) {
    throw new Error(`Restrict permissions on the private signing key: ${keyPath}`);
  }
  return key;
}

/** @param {Buffer} publicKey */
function extensionId(publicKey) {
  const digest = createHash('sha256').update(publicKey).digest().subarray(0, 16);
  return Array.from(digest, (byte) =>
    String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))
  ).join('');
}

/**
 * @param {string} id
 * @param {string} codebase
 * @param {string} version
 */
function updateManifest(id, codebase, version) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="${id}">
    <updatecheck codebase="${escapeXml(codebase)}" version="${escapeXml(version)}"/>
  </app>
</gupdate>
`;
}

/** @param {string} id @param {string} updateUrl */
function configurationProfile(id, updateUrl) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key><string>com.google.Chrome</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>uk.patii.web-commander.focus-helper.chrome</string>
      <key>PayloadUUID</key><string>${stableUuid(`chrome:${id}`)}</string>
      <key>PayloadDisplayName</key><string>Web Commander Focus Helper for Chrome</string>
      <key>ExtensionSettings</key>
      <dict>
        <key>${id}</key>
        <dict>
          <key>installation_mode</key><string>force_installed</string>
          <key>update_url</key><string>${escapeXml(updateUrl)}</string>
          <key>override_update_url</key><true/>
        </dict>
      </dict>
    </dict>
  </array>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>uk.patii.web-commander.focus-helper</string>
  <key>PayloadUUID</key><string>${stableUuid(`profile:${id}`)}</string>
  <key>PayloadDisplayName</key><string>Web Commander Focus Helper</string>
  <key>PayloadDescription</key><string>Force-installs the locally signed focus helper in Google Chrome.</string>
  <key>PayloadOrganization</key><string>Web Commander</string>
  <key>PayloadScope</key><string>System</string>
  <key>PayloadRemovalDisallowed</key><false/>
</dict>
</plist>
`;
}

/** @param {string} value */
function stableUuid(value) {
  const bytes = createHash('sha256').update(value).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex').toUpperCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** @param {string} first @param {string} second */
function compareVersions(first, second) {
  const a = first.split('.').map(Number);
  const b = second.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/** @param {string} value */
function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/** @param {string} file */
async function readOptional(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}
