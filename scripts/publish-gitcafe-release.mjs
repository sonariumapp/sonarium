const OWNER = 'sonariumapp';
const REPO = 'sonarium';
const API = `https://git.cafe/api/repos/${OWNER}/${REPO}`;

const token = process.env.GITCAFE_TOKEN;
const tag = process.env.RELEASE_TAG;

if (!token) {
  throw new Error('GITCAFE_TOKEN is not set; cannot publish the GitCafe release.');
}

if (!tag) {
  throw new Error('RELEASE_TAG is required.');
}

const request = async (method, path, body) => {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'sonarium-release',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(120000),
  });
  const text = await response.text();

  if (!response.ok) {
    const error = new Error(
      `${method} ${path}: HTTP ${response.status} ${text.slice(0, 400)}`,
    );
    error.status = response.status;
    throw error;
  }

  return text ? JSON.parse(text) : null;
};

const RELEASE_LOOKUP_ATTEMPTS = 6;
const RELEASE_LOOKUP_DELAY_MS = 10_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let release;
for (let attempt = 1; ; attempt += 1) {
  try {
    release = await request('GET', `/releases/tags/${encodeURIComponent(tag)}`);
    break;
  } catch (error) {
    if (error.status !== 404) {
      throw error;
    }
    if (attempt >= RELEASE_LOOKUP_ATTEMPTS) {
      throw new Error(
        `no GitCafe release exists for ${tag} after ${RELEASE_LOOKUP_ATTEMPTS} attempts; upload the draft release before publishing.`,
      );
    }
    console.log(
      `no GitCafe release exists for ${tag} yet (attempt ${attempt}/${RELEASE_LOOKUP_ATTEMPTS}); retrying in ${RELEASE_LOOKUP_DELAY_MS / 1000}s.`,
    );
    await sleep(RELEASE_LOOKUP_DELAY_MS);
  }
}

if (!release.draft) {
  console.log(`GitCafe release ${tag} is already published.`);
  process.exit(0);
}

await request('POST', `/releases/${release.id}/publish`, {
  expectedVersion: release.version ?? 0,
});
console.log(`published GitCafe release ${tag}.`);
