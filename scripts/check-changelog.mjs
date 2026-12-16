#!/usr/bin/env node
/**
 * Read-only consistency lint for CHANGELOG.md and the in-app Sonarium
 * changelog feed (packages/player/sonarium-changelog.json).
 *
 * Validates structure and catches drift between the two files without
 * rewriting either of them.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MARKDOWN_PATH = resolve(ROOT, 'CHANGELOG.md');
const JSON_PATH = resolve(ROOT, 'packages/player/sonarium-changelog.json');

const ENTRY_TYPES = new Set([
  'feature',
  'feat',
  'fix',
  'improvement',
  'security',
  'chore',
  'docs',
  'plugin',
]);
const TAG_COLORS = new Set([
  'green',
  'cyan',
  'orange',
  'red',
  'yellow',
  'purple',
  'blue',
  'gray',
]);
const ENTRY_KEYS = new Set([
  'date',
  'description',
  'type',
  'author',
  'contributors',
  'tags',
]);
const AUTHOR_VALUES = new Set(['sonarium', 'nukeop']);
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

const errors = [];

const fail = (message) => {
  errors.push(message);
};

const isValidDateString = (value, allowDateTime) => {
  if (typeof value !== 'string') {
    return false;
  }
  if (allowDateTime ? !ISO_DATE_RE.test(value) : !YMD_RE.test(value)) {
    return false;
  }

  const match = YMD_RE.exec(value.slice(0, 10));
  if (!match) {
    return false;
  }
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

const toTimestamp = (value) => {
  if (YMD_RE.test(value)) {
    return Date.parse(`${value}T00:00:00Z`);
  }
  return Date.parse(value);
};

// The in-app feed historically shortens 1.0.0-beta.N to beta.N.
const normalizeVersion = (label) => {
  if (/^beta\.\d+(?:\.\d+)*$/.test(label)) {
    return `1.0.0-${label}`;
  }
  if (SEMVER_RE.test(label)) {
    return label;
  }
  return null;
};

const parseMarkdown = () => {
  const source = readFileSync(MARKDOWN_PATH, 'utf8');
  const lines = source.split(/\r?\n/);

  const firstContent = lines.find((line) => line.trim().length > 0);
  if (!firstContent || !/^#\s+changelog\s*$/i.test(firstContent.trim())) {
    fail('CHANGELOG.md: expected "# changelog" title');
  }

  const releases = [];
  const seenVersions = new Map();
  const seenLinkRefs = new Map();

  lines.forEach((line, index) => {
    const lineNumber = index + 1;

    const linkMatch = /^\[([^\]]+)\]:\s*(\S+)\s*$/.exec(line);
    if (linkMatch) {
      const [, ref, url] = linkMatch;
      if (seenLinkRefs.has(ref)) {
        fail(
          `CHANGELOG.md:${lineNumber}: duplicate link reference [${ref}] (first at line ${seenLinkRefs.get(ref)})`,
        );
      } else {
        seenLinkRefs.set(ref, lineNumber);
      }
      if (!/^https?:\/\//.test(url)) {
        fail(`CHANGELOG.md:${lineNumber}: link [${ref}] is not an HTTP(S) URL`);
      }
      return;
    }

    if (!line.startsWith('## ')) {
      return;
    }

    const headingMatch = /^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?\s*$/.exec(
      line,
    );
    if (!headingMatch) {
      fail(
        `CHANGELOG.md:${lineNumber}: malformed release heading (expected "## [version] - YYYY-MM-DD")`,
      );
      return;
    }

    const [, version, date] = headingMatch;

    if (version === 'Unreleased') {
      if (date) {
        fail(`CHANGELOG.md:${lineNumber}: [Unreleased] must not have a date`);
      }
      releases.push({ version, date: null, line: lineNumber });
      return;
    }

    if (!SEMVER_RE.test(version)) {
      fail(`CHANGELOG.md:${lineNumber}: invalid release version "${version}"`);
    }
    if (!date) {
      fail(
        `CHANGELOG.md:${lineNumber}: release [${version}] is missing a date`,
      );
    } else if (!isValidDateString(date, false)) {
      fail(`CHANGELOG.md:${lineNumber}: invalid release date "${date}"`);
    }
    if (seenVersions.has(version)) {
      fail(
        `CHANGELOG.md:${lineNumber}: duplicate release [${version}] (first at line ${seenVersions.get(version)})`,
      );
    } else {
      seenVersions.set(version, lineNumber);
    }

    releases.push({ version, date: date ?? null, line: lineNumber });
  });

  const dated = releases.filter((release) => release.date);
  if (dated.length === 0) {
    fail('CHANGELOG.md: no dated release sections found');
  }

  for (let i = 1; i < dated.length; i += 1) {
    const previous = dated[i - 1];
    const current = dated[i];
    if (current.date > previous.date) {
      fail(
        `CHANGELOG.md:${current.line}: release [${current.version}] (${current.date}) is newer than [${previous.version}] (${previous.date}) above it`,
      );
    }
  }

  releases.forEach((release, index) => {
    const startLine = release.line;
    const nextHeadingLine =
      index + 1 < releases.length ? releases[index + 1].line : lines.length + 1;
    const body = lines
      .slice(startLine, nextHeadingLine - 1)
      .filter((line) => !/^\[[^\]]+\]:\s*\S+/.test(line));

    if (release.version === 'Unreleased') {
      return;
    }
    if (!body.some((line) => line.trim().length > 0)) {
      fail(
        `CHANGELOG.md:${startLine}: release [${release.version}] has no content`,
      );
    } else if (!body.some((line) => /^\s*[-*]\s+\S/.test(line))) {
      fail(
        `CHANGELOG.md:${startLine}: release [${release.version}] has no changelog entries`,
      );
    }
  });

  return {
    versions: new Set(dated.map((release) => release.version)),
    dates: new Map(dated.map((release) => [release.version, release.date])),
    latest: dated[0]?.version ?? null,
  };
};

const parseJson = () => {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
  } catch (error) {
    fail(`sonarium-changelog.json: invalid JSON (${error.message})`);
    return { versions: new Set(), entries: 0, latest: null };
  }

  if (!Array.isArray(parsed)) {
    fail('sonarium-changelog.json: expected a top-level array');
    return { versions: new Set(), entries: 0, latest: null };
  }
  if (parsed.length === 0) {
    fail('sonarium-changelog.json: expected at least one entry');
    return { versions: new Set(), entries: 0, latest: null };
  }

  const seenDescriptions = new Map();
  const versionGroups = new Map();
  let previousTimestamp = Infinity;
  let previousVersion = null;
  let firstVersion = null;
  const closedVersions = new Set();

  parsed.forEach((entry, index) => {
    const where = `sonarium-changelog.json[${index}]`;

    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(`${where}: entry must be an object`);
      return;
    }

    for (const key of Object.keys(entry)) {
      if (!ENTRY_KEYS.has(key)) {
        fail(`${where}: unknown field "${key}"`);
      }
    }

    if (!isValidDateString(entry.date, true)) {
      fail(`${where}: invalid date "${entry.date}"`);
    } else {
      const timestamp = toTimestamp(entry.date);
      if (timestamp > previousTimestamp) {
        fail(
          `${where}: date ${entry.date} is newer than the previous entry; entries must be in descending date order`,
        );
      }
      previousTimestamp = timestamp;
    }

    if (typeof entry.description !== 'string') {
      fail(`${where}: description must be a string`);
    } else {
      const description = entry.description.trim();
      if (description.length === 0) {
        fail(`${where}: description must not be empty`);
      } else if (/[\r\n]/.test(entry.description)) {
        fail(`${where}: description must be a single line`);
      } else {
        const normalized = description.toLowerCase().replace(/\s+/g, ' ');
        if (seenDescriptions.has(normalized)) {
          fail(
            `${where}: duplicate description (first at index ${seenDescriptions.get(normalized)})`,
          );
        } else {
          seenDescriptions.set(normalized, index);
        }
      }
    }

    if (!ENTRY_TYPES.has(entry.type)) {
      fail(`${where}: invalid type "${entry.type}"`);
    }

    if (entry.author !== undefined && !AUTHOR_VALUES.has(entry.author)) {
      fail(`${where}: invalid author "${entry.author}"`);
    }

    if (entry.contributors !== undefined) {
      if (!Array.isArray(entry.contributors)) {
        fail(`${where}: contributors must be an array`);
      } else {
        const seenContributors = new Set();
        entry.contributors.forEach((contributor, contributorIndex) => {
          if (
            typeof contributor !== 'string' ||
            contributor.trim().length === 0
          ) {
            fail(
              `${where}: contributors[${contributorIndex}] must be a non-empty string`,
            );
          } else if (seenContributors.has(contributor)) {
            fail(`${where}: duplicate contributor "${contributor}"`);
          } else {
            seenContributors.add(contributor);
          }
        });
      }
    }

    if (entry.tags !== undefined) {
      if (!Array.isArray(entry.tags)) {
        fail(`${where}: tags must be an array`);
      } else {
        const seenLabels = new Set();
        const versionTags = [];
        entry.tags.forEach((tag, tagIndex) => {
          const tagWhere = `${where}.tags[${tagIndex}]`;
          if (!tag || typeof tag !== 'object' || Array.isArray(tag)) {
            fail(`${tagWhere}: tag must be an object`);
            return;
          }
          for (const key of Object.keys(tag)) {
            if (key !== 'label' && key !== 'color') {
              fail(`${tagWhere}: unknown field "${key}"`);
            }
          }
          if (typeof tag.label !== 'string' || tag.label.trim().length === 0) {
            fail(`${tagWhere}: label must be a non-empty string`);
          } else {
            const normalizedLabel = normalizeVersion(tag.label);
            if (normalizedLabel) {
              versionTags.push(normalizedLabel);
            }
            if (seenLabels.has(tag.label)) {
              fail(`${tagWhere}: duplicate tag label "${tag.label}"`);
            } else {
              seenLabels.add(tag.label);
            }
          }
          if (!TAG_COLORS.has(tag.color)) {
            fail(`${tagWhere}: invalid color "${tag.color}"`);
          }
        });

        if (versionTags.length !== 1) {
          fail(
            `${where}: expected exactly one version tag, found ${versionTags.length}`,
          );
        } else {
          const version = versionTags[0];
          if (firstVersion === null) {
            firstVersion = version;
          }
          if (tagIndexFirstIsVersion(entry.tags[0]) === false) {
            fail(`${where}: version tag must be the first tag`);
          }

          const group = versionGroups.get(version);
          const groupTimestamp = isValidDateString(entry.date, true)
            ? toTimestamp(entry.date)
            : null;

          if (group) {
            group.count += 1;
            if (groupTimestamp !== null) {
              group.maxTimestamp = Math.max(group.maxTimestamp, groupTimestamp);
            }
          } else {
            if (previousVersion !== null && !closedVersions.has(version)) {
              closedVersions.add(previousVersion);
            }
            versionGroups.set(version, {
              count: 1,
              maxTimestamp: groupTimestamp ?? -Infinity,
            });
          }

          if (previousVersion !== null && previousVersion !== version) {
            if (closedVersions.has(version)) {
              fail(
                `${where}: entries for version ${version} are not contiguous`,
              );
            }
          }
          previousVersion = version;
        }
      }
    } else {
      fail(`${where}: tags must contain a version tag`);
    }
  });

  if (firstVersion === null) {
    fail(
      'sonarium-changelog.json: entries must include a version tag (for example 1.0.5 or beta.1)',
    );
  }

  return {
    versions: new Set(versionGroups.keys()),
    groups: versionGroups,
    entries: parsed.length,
    latest: firstVersion,
  };
};

function tagIndexFirstIsVersion(tag) {
  return (
    !!tag &&
    typeof tag === 'object' &&
    typeof tag.label === 'string' &&
    normalizeVersion(tag.label) !== null
  );
}

const main = () => {
  const markdown = parseMarkdown();
  const json = parseJson();

  if (markdown.versions.size > 0 && json.versions.size > 0) {
    for (const version of markdown.versions) {
      if (!json.versions.has(version)) {
        fail(
          `CHANGELOG.md has release [${version}] but sonarium-changelog.json has no entries tagged for it`,
        );
      }
    }
    for (const version of json.versions) {
      if (!markdown.versions.has(version)) {
        fail(
          `sonarium-changelog.json has entries for ${version} but CHANGELOG.md has no matching release section`,
        );
      }
    }

    if (markdown.latest !== json.latest) {
      fail(
        `latest release mismatch: CHANGELOG.md is ${markdown.latest}, sonarium-changelog.json is ${json.latest}`,
      );
    }

    for (const [version, group] of json.groups) {
      const releaseDate = markdown.dates.get(version);
      if (!releaseDate) {
        continue;
      }
      const releaseTimestamp = toTimestamp(releaseDate);
      if (group.maxTimestamp < releaseTimestamp) {
        fail(
          `sonarium-changelog.json entries for ${version} are all older than its CHANGELOG.md release date ${releaseDate}`,
        );
      }
    }
  }

  if (errors.length > 0) {
    console.error(`Changelog check failed with ${errors.length} error(s):`);
    for (const error of errors) {
      console.error(`  - ${error}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `Changelog check passed: ${markdown.versions.size} releases, ${json.entries} sonarium entries, latest ${markdown.latest}`,
  );
};

main();
