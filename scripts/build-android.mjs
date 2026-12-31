#!/usr/bin/env node

/**
 * Cross-platform Android release/debug build.
 *
 * Works on Linux and Windows. Uses the same Tauri pipeline and produces one
 * universal APK with arm64-v8a and armeabi-v7a.
 *
 *   corepack pnpm build:android
 *   corepack pnpm build:android -- --debug
 */
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
let debug = false;
let rawTargets = null;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--debug') {
    debug = true;
  } else if (arg === '--targets') {
    rawTargets = args[i + 1];
    if (!rawTargets || rawTargets.startsWith('--')) {
      console.error('--targets requires a value; use aarch64,armv7');
      process.exit(1);
    }
    i += 1;
  } else if (arg.startsWith('--targets=')) {
    rawTargets = arg.slice('--targets='.length);
  } else {
    console.error(`unknown argument: ${arg}`);
    process.exit(1);
  }
}
const targets =
  rawTargets === null ? ['aarch64', 'armv7'] : rawTargets.split(',').filter(Boolean);

if (targets.length === 0) {
  console.error('no targets given; use aarch64,armv7');
  process.exit(1);
}

const androidHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!androidHome) {
  console.warn(
    'ANDROID_HOME is not set. Tauri will use the SDK it finds, but the ' +
      'Android build usually needs it.',
  );
}

const command = process.platform === 'win32' ? 'corepack.cmd' : 'corepack';
const commandArgs = [
  'pnpm',
  '--filter',
  '@nuclearplayer/player',
  'tauri',
  'android',
  'build',
  '--apk',
  '--target',
  ...targets,
  ...(debug ? ['--debug'] : []),
];

console.log(
  `building ${debug ? 'debug' : 'release'} APK for ${targets.join(', ')}`,
);

const result = spawnSync(command, commandArgs, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
