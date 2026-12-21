import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

const DEFAULT_PUBLISH_URL = 'https://public.neotica.id/publish';
const DEFAULT_REPOSITORY = 'sonariumapp/sonarium';
const MAX_APK_BYTES = 100 * 1024 * 1024;

const apkPath = process.env.APK_PATH;
const tag = process.env.RELEASE_TAG;
const publishUrl =
  process.env.HOLOMARKET_PUBLISH_URL || DEFAULT_PUBLISH_URL;
const repository = process.env.HOLOMARKET_REPOSITORY || DEFAULT_REPOSITORY;

if (!apkPath) {
  throw new Error('APK_PATH is required.');
}
if (!tag) {
  throw new Error('RELEASE_TAG is required.');
}
if (!existsSync(apkPath)) {
  throw new Error(`APK not found at ${apkPath}.`);
}

const size = statSync(apkPath).size;
if (size <= 0) {
  throw new Error(`APK at ${apkPath} is empty.`);
}
if (size > MAX_APK_BYTES) {
  throw new Error(
    `APK is ${(size / 1024 / 1024).toFixed(1)} MB; HoloMarket accepts at most 100 MB.`,
  );
}

const releaseNotes = (version) => {
  if (!existsSync('CHANGELOG.md')) {
    return '';
  }
  const lines = readFileSync('CHANGELOG.md', 'utf8').split('\n');
  const start = lines.findIndex((line) =>
    line.startsWith(`## [${version}]`),
  );
  if (start === -1) {
    return '';
  }
  let end = lines.findIndex(
    (line, index) => index > start && line.startsWith('## ['),
  );
  if (end === -1) {
    end = lines.length;
  }
  return lines.slice(start, end).join('\n').trim();
};

const apk = readFileSync(apkPath);
const notes = releaseNotes(tag.replace(/^v/, ''));

const buildForm = () => {
  const form = new FormData();
  form.append(
    'file',
    new Blob([apk], { type: 'application/vnd.android.package-archive' }),
    basename(apkPath),
  );
  form.append('repository', repository);
  form.append('tag', tag);
  form.append('title', 'Sonarium');
  form.append(
    'description',
    'sonarium is a private, android and desktop first music player with native Media3 playback, lossless FLAC streaming up to 24-bit/96 kHz (Monochrome, plus YouTube/SoundCloud/archive.org), local files, downloads, playlists, lyrics and plugins. No telemetry, accounts or Google Play; VPN/proxy-friendly; Android 8.1–17 on arm64 and armv7.',
  );
  form.append('developer', 'Sonarium');
  if (notes) {
    form.append('changelog', notes);
  }
  return form;
};

const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [5_000, 15_000];
let response;
let body;
for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
  response = await fetch(publishUrl, {
    method: 'POST',
    headers: { 'User-Agent': 'sonarium-release' },
    body: buildForm(),
    signal: AbortSignal.timeout(120000),
  });
  body = await response.text();
  if (response.status === 200 || response.status === 202) {
    console.log(`HoloMarket publish responded HTTP ${response.status}`);
    console.log(body.slice(0, 500));
    process.exit(0);
  }
  const retryable = response.status === 429 || response.status >= 500;
  if (!retryable || attempt === MAX_ATTEMPTS) {
    break;
  }
  const delay = RETRY_DELAYS_MS[attempt - 1] ?? 15_000;
  console.log(
    `HoloMarket publish returned HTTP ${response.status}; retrying in ${delay / 1000}s (attempt ${attempt}/${MAX_ATTEMPTS})`,
  );
  await new Promise((resolve) => setTimeout(resolve, delay));
}

if (response.status === 429 || response.status >= 500) {
  console.log(
    `::warning::HoloMarket publish returned HTTP ${response.status} after ${MAX_ATTEMPTS} attempts; submission skipped, retry later.`,
  );
  process.exit(0);
}

throw new Error(
  `HoloMarket publish returned HTTP ${response.status}: ${body.slice(0, 500)}`,
);
