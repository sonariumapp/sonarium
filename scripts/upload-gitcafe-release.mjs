import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const OWNER = 'sonariumapp';
const REPO = 'sonarium';
const API = `https://git.cafe/api/repos/${OWNER}/${REPO}`;

const token = process.env.GITCAFE_TOKEN;
const tag = process.env.RELEASE_TAG;
const version = process.env.RELEASE_VERSION;
const apkPath = process.env.APK_PATH;
const notesPath = process.env.RELEASE_NOTES;

if (!token) {
  console.log('GITCAFE_TOKEN is not set; skipping the GitCafe release upload.');
  process.exit(0);
}

if (!tag || !version || !apkPath || !notesPath) {
  throw new Error(
    'RELEASE_TAG, RELEASE_VERSION, APK_PATH and RELEASE_NOTES are required.',
  );
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const request = async (method, path, body, contentType = 'application/json') => {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'sonarium-release',
  };
  if (body !== undefined) {
    headers['Content-Type'] = contentType;
  }

  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(300000),
  });
  const text = await response.text();

  if (!response.ok) {
    throw new HttpError(
      response.status,
      `${method} ${path}: HTTP ${response.status} ${text.slice(0, 400)}`,
    );
  }

  return text ? JSON.parse(text) : null;
};

const notes = readFileSync(notesPath, 'utf8').trim();
const apk = readFileSync(apkPath);
const assetName = basename(apkPath);
const sha256 = createHash('sha256').update(apk).digest('hex');
const replaceRelease = process.env.GITCAFE_REPLACE_RELEASE === '1';

let release;
try {
  release = await request(
    'GET',
    `/releases/tags/${encodeURIComponent(tag)}`,
  );

  if (replaceRelease) {
    await request(
      'DELETE',
      `/releases/${release.id}`,
      JSON.stringify({ expectedVersion: release.version ?? 0 }),
    );
    console.log(`deleted GitCafe release ${release.id} for replacement`);
    release = undefined;
  } else {
    console.log(`using existing GitCafe release ${release.id}`);
  }
} catch (error) {
  if (!(error instanceof HttpError) || error.status !== 404) {
    throw error;
  }
}

if (!release) {
  release = await request(
    'POST',
    '/releases',
    JSON.stringify({
      tagName: tag,
      targetCommitish: process.env.GITHUB_SHA ?? 'master',
      name: `Sonarium ${version}`,
      body: notes,
      draft: true,
      prerelease: false,
    }),
  );
  console.log(`created draft GitCafe release ${release.id}`);
}

const existing = (release.assets ?? []).find(
  (asset) => asset.name === assetName,
);

if (existing?.state === 'uploaded') {
  console.log(`asset ${assetName} is already uploaded; skipping the upload.`);
} else {
  const asset =
    existing ??
    (await request(
      'POST',
      `/releases/${release.id}/assets`,
      JSON.stringify({
        name: assetName,
        label: '',
        contentType: 'application/vnd.android.package-archive',
        size: apk.length,
        sha256,
      }),
    ));

  console.log(`reserved asset ${asset.id} (${apk.length} bytes)`);

  const uploaded = await request(
    'PUT',
    `/releases/${release.id}/assets/${asset.id}`,
    apk,
    'application/octet-stream',
  );

  if (uploaded.state !== 'uploaded') {
    throw new Error(`asset upload did not complete: ${uploaded.state}`);
  }

  console.log(
    `uploaded ${assetName} to GitCafe: ${API}/releases/${release.id}/assets/${asset.id}/download`,
  );
}

if (process.env.GITCAFE_PUBLISH === '1') {
  // GitCafe uses optimistic concurrency on release updates; the asset upload
  // advances the release version, so read it back before publishing.
  const current = await request('GET', `/releases/${release.id}`);
  await request(
    'PATCH',
    `/releases/${release.id}`,
    JSON.stringify({
      draft: false,
      expectedVersion: current.version ?? release.version ?? 0,
    }),
  );
  console.log(`published GitCafe release ${release.id}`);
}
