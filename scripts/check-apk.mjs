#!/usr/bin/env node
/**
 * Verify a release APK against Sonarium's packaging and size budgets.
 *
 * Checks:
 * - universal APK contains arm64-v8a and armeabi-v7a native libraries in ELF
 *   shape and ABI layout;
 * - no native debug sections/symbol tables and no debug-only Kotlin artifacts
 *   are shipped in the release APK;
 * - the merged Baseline Profile and profileinstaller runtime are packaged;
 * - APK size stays inside the hard budget and growth limits recorded in
 *   scripts/apk-budget.json.
 *
 * Usage:
 *   node scripts/check-apk.mjs path/to/Sonarium-release.apk
 *   node scripts/check-apk.mjs path/to/apk --budget scripts/apk-budget.json --report apk-report.json
 *   node scripts/check-apk.mjs path/to/apk --no-budget
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BUDGET = path.join(SCRIPT_DIR, 'apk-budget.json');
const EXPECTED_ABIS = ['arm64-v8a', 'armeabi-v7a'];
const REQUIRED_LIBRARY = 'libapp_lib.so';
const DISALLOWED_ARTIFACTS = [
  'DebugProbesKt.bin',
  'kotlin-tooling-metadata.json',
];
const BASELINE_PROFILE_PATH = 'assets/dexopt/baseline.prof';
const PROFILEINSTALLER_MARKER =
  'META-INF/androidx.profileinstaller_profileinstaller.version';
const ELF_PT_LOAD = 1;
const REQUIRED_NATIVE_PAGE_SIZE = 16384;
const LEGACY_NATIVE_PAGE_SIZE = 4096;
// 16 KB page-size devices are 64-bit only; armeabi-v7a stays 4 KB aligned.
const PAGE_SIZE_16K_ABIS = new Set(['arm64-v8a', 'x86_64']);

const usage = `Usage: node scripts/check-apk.mjs <apk> [options]

Options:
  --budget <path>     Budget file (default: scripts/apk-budget.json)
  --no-budget         Skip size budget checks (still checks ABI/trimming)
  --report <path>     Write a JSON report to this path
  --fail-on-warning   Exit non-zero when a budget warning is emitted
  --help              Show this help
`;

const parseArgs = (argv) => {
  const options = {
    apk: null,
    budget: DEFAULT_BUDGET,
    noBudget: false,
    report: null,
    failOnWarning: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(usage);
      process.exit(0);
    } else if (arg === '--budget') {
      options.budget = argv[++i];
      if (!options.budget) {
        throw new Error('--budget needs a path');
      }
    } else if (arg === '--no-budget') {
      options.noBudget = true;
    } else if (arg === '--report') {
      options.report = argv[++i];
      if (!options.report) {
        throw new Error('--report needs a path');
      }
    } else if (arg === '--fail-on-warning') {
      options.failOnWarning = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`unknown option ${arg}`);
    } else if (options.apk) {
      throw new Error(`unexpected extra argument ${arg}`);
    } else {
      options.apk = arg;
    }
  }
  if (!options.apk) {
    throw new Error('missing APK path');
  }
  return options;
};

const formatBytes = (bytes) => {
  const sign = bytes < 0 ? '-' : '';
  const abs = Math.abs(bytes);
  const mib = abs / (1024 * 1024);
  return `${sign}${abs.toLocaleString('en-US')} bytes (${sign}${mib.toFixed(2)} MiB)`;
};

const markdownTableCell = (value) =>
  String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');

const sha256File = (buffer) =>
  createHash('sha256').update(buffer).digest('hex');

const readZipDirectory = (buffer) => {
  const EOCD_SIGNATURE = 0x06054b50;
  const CENTRAL_SIGNATURE = 0x02014b50;
  const minOffset = Math.max(0, buffer.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) !== EOCD_SIGNATURE) {
      continue;
    }
    const commentLength = buffer.readUInt16LE(i + 20);
    if (i + 22 + commentLength === buffer.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error('not a ZIP/APK file: end of central directory not found');
  }
  const diskNumber = buffer.readUInt16LE(eocd + 4);
  const centralDisk = buffer.readUInt16LE(eocd + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocd + 8);
  const entriesTotal = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entriesTotal) {
    throw new Error('multi-disk ZIP archives are not supported');
  }
  if (
    entriesTotal === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    throw new Error('ZIP64 APKs are not supported by this checker');
  }
  if (centralOffset + centralSize > buffer.length) {
    throw new Error('corrupt APK: central directory exceeds file size');
  }

  const entries = new Map();
  let pos = centralOffset;
  for (let i = 0; i < entriesTotal; i += 1) {
    if (
      pos + 46 > buffer.length ||
      buffer.readUInt32LE(pos) !== CENTRAL_SIGNATURE
    ) {
      throw new Error('corrupt APK: invalid central directory entry');
    }
    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const uncompressedSize = buffer.readUInt32LE(pos + 24);
    const nameLength = buffer.readUInt16LE(pos + 28);
    const extraLength = buffer.readUInt16LE(pos + 30);
    const commentLength = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      throw new Error('ZIP64 entries are not supported by this checker');
    }
    const name = buffer.toString('utf8', pos + 46, pos + 46 + nameLength);
    entries.set(name, {
      name,
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
    });
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
};

export const zipEntryDataOffset = (buffer, entry) => {
  const LOCAL_SIGNATURE = 0x04034b50;
  const offset = entry.localOffset;
  if (
    offset + 30 > buffer.length ||
    buffer.readUInt32LE(offset) !== LOCAL_SIGNATURE
  ) {
    throw new Error(`corrupt APK: invalid local header for ${entry.name}`);
  }
  const nameLength = buffer.readUInt16LE(offset + 26);
  const extraLength = buffer.readUInt16LE(offset + 28);
  return offset + 30 + nameLength + extraLength;
};

const readZipEntry = (buffer, entry) => {
  const dataStart = zipEntryDataOffset(buffer, entry);
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buffer.length) {
    throw new Error(
      `corrupt APK: compressed data for ${entry.name} is truncated`,
    );
  }
  const compressed = buffer.subarray(dataStart, dataEnd);
  let data;
  if (entry.method === 0) {
    data = Buffer.from(compressed);
  } else if (entry.method === 8) {
    data = inflateRawSync(compressed);
  } else {
    throw new Error(
      `unsupported ZIP compression method ${entry.method} for ${entry.name}`,
    );
  }
  if (data.length !== entry.uncompressedSize) {
    throw new Error(
      `corrupt APK: unexpected uncompressed size for ${entry.name}`,
    );
  }
  return data;
};

const readSectionHeader = (buffer, elfClass, offset) => {
  if (elfClass === 2) {
    return {
      nameOffset: buffer.readUInt32LE(offset),
      type: buffer.readUInt32LE(offset + 4),
      offset: Number(buffer.readBigUInt64LE(offset + 24)),
      size: Number(buffer.readBigUInt64LE(offset + 32)),
    };
  }
  return {
    nameOffset: buffer.readUInt32LE(offset),
    type: buffer.readUInt32LE(offset + 4),
    offset: buffer.readUInt32LE(offset + 16),
    size: buffer.readUInt32LE(offset + 20),
  };
};

const readCString = (buffer, start, end) => {
  let cursor = start;
  while (cursor < end && buffer[cursor] !== 0) {
    cursor += 1;
  }
  return buffer.toString('utf8', start, cursor);
};

const analyzeProgramHeaders = (buffer, elfClass, result) => {
  let programOffset;
  let programEntrySize;
  let programCount;
  if (elfClass === 2) {
    if (buffer.length < 64) {
      result.problems.push('truncated ELF64 header');
      return;
    }
    programOffset = Number(buffer.readBigUInt64LE(32));
    programEntrySize = buffer.readUInt16LE(54);
    programCount = buffer.readUInt16LE(56);
  } else {
    if (buffer.length < 52) {
      result.problems.push('truncated ELF32 header');
      return;
    }
    programOffset = buffer.readUInt32LE(28);
    programEntrySize = buffer.readUInt16LE(42);
    programCount = buffer.readUInt16LE(44);
  }
  if (programCount === 0) {
    result.problems.push('missing ELF program headers');
    return;
  }
  const minEntrySize = elfClass === 2 ? 56 : 32;
  if (programEntrySize < minEntrySize) {
    result.problems.push(
      `invalid ELF program header size ${programEntrySize}`,
    );
    return;
  }
  const tableEnd = programOffset + programCount * programEntrySize;
  if (tableEnd > buffer.length) {
    result.problems.push('ELF program header table is outside the file');
    return;
  }
  for (let i = 0; i < programCount; i += 1) {
    const offset = programOffset + i * programEntrySize;
    if (buffer.readUInt32LE(offset) !== ELF_PT_LOAD) {
      continue;
    }
    let segmentOffset;
    let segmentVaddr;
    let segmentAlign;
    if (elfClass === 2) {
      segmentOffset = Number(buffer.readBigUInt64LE(offset + 8));
      segmentVaddr = Number(buffer.readBigUInt64LE(offset + 16));
      segmentAlign = Number(buffer.readBigUInt64LE(offset + 48));
    } else {
      segmentOffset = buffer.readUInt32LE(offset + 4);
      segmentVaddr = buffer.readUInt32LE(offset + 8);
      segmentAlign = buffer.readUInt32LE(offset + 28);
    }
    result.loadSegments.push({
      offset: segmentOffset,
      vaddr: segmentVaddr,
      align: segmentAlign,
    });
  }
  if (result.loadSegments.length === 0) {
    result.problems.push('missing ELF PT_LOAD segments');
    return;
  }
  result.minLoadAlignmentBytes = result.loadSegments.reduce(
    (min, segment) => Math.min(min, segment.align),
    Number.POSITIVE_INFINITY,
  );
};

export const nativePageSizeAlignmentProblems = (analysis, abi) => {
  if (!analysis.loadSegments || analysis.loadSegments.length === 0) {
    return ['missing ELF PT_LOAD segments'];
  }
  const requiredBytes = PAGE_SIZE_16K_ABIS.has(abi)
    ? REQUIRED_NATIVE_PAGE_SIZE
    : LEGACY_NATIVE_PAGE_SIZE;
  const problems = [];
  for (const segment of analysis.loadSegments) {
    const alignHex = Number.isFinite(segment.align)
      ? `0x${segment.align.toString(16)}`
      : String(segment.align);
    if (!Number.isFinite(segment.align) || segment.align < requiredBytes) {
      problems.push(
        `LOAD align ${alignHex} is below ${requiredBytes} bytes (0x${requiredBytes.toString(16)})`,
      );
      continue;
    }
    if ((segment.align & (segment.align - 1)) !== 0) {
      problems.push(`LOAD align ${alignHex} is not a power of two`);
      continue;
    }
    if (
      segment.offset % segment.align !==
      segment.vaddr % segment.align
    ) {
      problems.push(
        `LOAD offset 0x${segment.offset.toString(16)} and vaddr 0x${segment.vaddr.toString(16)} are not congruent modulo ${alignHex}`,
      );
    }
  }
  return problems;
};

export const analyzeElf = (buffer, abi, entryName) => {
  const result = {
    entryName,
    abi,
    sizeBytes: buffer.length,
    machine: null,
    class: null,
    debugSections: [],
    loadSegments: [],
    minLoadAlignmentBytes: null,
    problems: [],
  };
  if (buffer.length < 52 || buffer.readUInt32BE(0) !== 0x7f454c46) {
    result.problems.push('not an ELF shared object');
    return result;
  }
  const elfClass = buffer[4];
  const endian = buffer[5];
  if (elfClass !== 1 && elfClass !== 2) {
    result.problems.push(`unknown ELF class ${elfClass}`);
    return result;
  }
  if (endian !== 1) {
    result.problems.push('not little-endian ELF');
    return result;
  }
  if (elfClass === 2 && buffer.length < 64) {
    result.problems.push('truncated ELF64 header');
    return result;
  }
  result.class = elfClass === 2 ? 'ELF64' : 'ELF32';
  result.machine = buffer.readUInt16LE(18);

  const expectedAbi =
    abi === 'arm64-v8a'
      ? { elfClass: 2, machine: 183, label: 'AArch64' }
      : abi === 'armeabi-v7a'
        ? { elfClass: 1, machine: 40, label: 'ARM' }
        : null;
  if (expectedAbi) {
    if (
      elfClass !== expectedAbi.elfClass ||
      result.machine !== expectedAbi.machine
    ) {
      result.problems.push(
        `ABI mismatch: ${result.class} machine ${result.machine} is not ${abi} (${expectedAbi.label})`,
      );
    }
  }

  analyzeProgramHeaders(buffer, elfClass, result);

  let sectionOffset;
  let sectionEntrySize;
  let sectionCount;
  let stringTableIndex;
  if (elfClass === 2) {
    sectionOffset = Number(buffer.readBigUInt64LE(40));
    sectionEntrySize = buffer.readUInt16LE(58);
    sectionCount = buffer.readUInt16LE(60);
    stringTableIndex = buffer.readUInt16LE(62);
    if (sectionEntrySize < 64) {
      result.problems.push(
        `invalid ELF64 section header size ${sectionEntrySize}`,
      );
      return result;
    }
  } else {
    sectionOffset = buffer.readUInt32LE(32);
    sectionEntrySize = buffer.readUInt16LE(46);
    sectionCount = buffer.readUInt16LE(48);
    stringTableIndex = buffer.readUInt16LE(50);
    if (sectionEntrySize < 40) {
      result.problems.push(
        `invalid ELF32 section header size ${sectionEntrySize}`,
      );
      return result;
    }
  }
  if (sectionCount === 0 || sectionOffset === 0) {
    result.problems.push('missing ELF section table');
    return result;
  }
  const tableEnd = sectionOffset + sectionCount * sectionEntrySize;
  if (tableEnd > buffer.length) {
    result.problems.push('ELF section table is outside the file');
    return result;
  }
  if (stringTableIndex >= sectionCount) {
    result.problems.push('ELF section name table index is out of range');
    return result;
  }
  const stringSection = readSectionHeader(
    buffer,
    elfClass,
    sectionOffset + stringTableIndex * sectionEntrySize,
  );
  if (stringSection.offset + stringSection.size > buffer.length) {
    result.problems.push('ELF section name table is outside the file');
    return result;
  }
  const stringTableEnd = stringSection.offset + stringSection.size;

  const sectionNames = [];
  for (let i = 0; i < sectionCount; i += 1) {
    const header = readSectionHeader(
      buffer,
      elfClass,
      sectionOffset + i * sectionEntrySize,
    );
    if (header.nameOffset >= stringSection.size) {
      continue;
    }
    const name = readCString(
      buffer,
      stringSection.offset + header.nameOffset,
      stringTableEnd,
    );
    sectionNames.push(name);
    const isDebugName =
      name.startsWith('.debug') ||
      name.startsWith('.zdebug') ||
      name === '.symtab' ||
      name === '.strtab' ||
      name === '.gnu_debuglink' ||
      name === '.gnu_debugdata' ||
      name === '.gnu_debugaltlink';
    if (isDebugName || header.type === 2) {
      result.debugSections.push(name || `section-type-${header.type}`);
    }
  }
  result.sectionCount = sectionNames.length;
  return result;
};

const main = () => {
  const options = parseArgs(process.argv.slice(2));
  const checks = [];
  const failures = [];
  const warnings = [];

  const record = (status, name, detail) => {
    checks.push({ status, name, detail });
    const label =
      status === 'pass' ? 'PASS' : status === 'warn' ? 'WARN' : 'FAIL';
    console.log(`[${label}] ${name}: ${detail}`);
    if (status === 'fail') {
      failures.push(`${name}: ${detail}`);
    } else if (status === 'warn') {
      warnings.push(`${name}: ${detail}`);
    }
  };

  const apkPath = path.resolve(options.apk);
  if (!existsSync(apkPath)) {
    console.error(`APK not found: ${apkPath}`);
    process.exit(1);
  }
  const buffer = readFileSync(apkPath);
  const fileName = path.basename(apkPath);
  const sizeBytes = statSync(apkPath).size;

  let entries;
  try {
    entries = readZipDirectory(buffer);
  } catch (error) {
    console.error(`[FAIL] APK archive: ${error.message}`);
    process.exit(1);
  }

  const entryNames = [...entries.keys()].sort();

  // Native ABI layout and integrity.
  const libsByAbi = new Map();
  for (const name of entryNames) {
    const match = /^lib\/([^/]+)\/(.+)$/.exec(name);
    if (!match) {
      continue;
    }
    const [, abi, libName] = match;
    if (!libsByAbi.has(abi)) {
      libsByAbi.set(abi, []);
    }
    libsByAbi.get(abi).push({ name, libName, entry: entries.get(name) });
  }

  const actualAbis = [...libsByAbi.keys()].sort();
  const expectedAbisSorted = [...EXPECTED_ABIS].sort();
  const abiStatus =
    actualAbis.length === expectedAbisSorted.length &&
    actualAbis.every((abi, index) => abi === expectedAbisSorted[index]);
  record(
    abiStatus ? 'pass' : 'fail',
    'universal ABI set',
    `expected ${EXPECTED_ABIS.join(', ')}; found ${actualAbis.join(', ') || 'none'}`,
  );

  const nativeReport = {};
  let nativeBytes = 0;
  for (const abi of EXPECTED_ABIS) {
    const libs = libsByAbi.get(abi) ?? [];
    if (libs.length === 0) {
      continue;
    }
    const libNames = libs.map((item) => item.libName).sort();
    const hasAppLib = libNames.includes(REQUIRED_LIBRARY);
    record(
      hasAppLib ? 'pass' : 'fail',
      `${abi} required library`,
      hasAppLib
        ? `${REQUIRED_LIBRARY} present (${libNames.length} lib(s))`
        : `${REQUIRED_LIBRARY} missing`,
    );
    nativeReport[abi] = [];
    for (const lib of libs) {
      const data = readZipEntry(buffer, lib.entry);
      nativeBytes += lib.entry.uncompressedSize;
      const analysis = analyzeElf(data, abi, lib.name);
      nativeReport[abi].push(analysis);
      if (analysis.problems.length > 0) {
        record(
          'fail',
          `${abi} ELF integrity`,
          `${lib.libName}: ${analysis.problems.join('; ')}`,
        );
      } else {
        const alignmentProblems = nativePageSizeAlignmentProblems(
          analysis,
          abi,
        );
        const requiredBytes = PAGE_SIZE_16K_ABIS.has(abi)
          ? REQUIRED_NATIVE_PAGE_SIZE
          : LEGACY_NATIVE_PAGE_SIZE;
        record(
          alignmentProblems.length === 0 ? 'pass' : 'fail',
          `${abi} ELF page alignment`,
          alignmentProblems.length === 0
            ? `${lib.libName}: ${analysis.loadSegments.length} PT_LOAD segment(s) aligned to >= ${requiredBytes / 1024} KB`
            : `${lib.libName}: ${alignmentProblems.join('; ')}`,
        );
      }
      if (analysis.debugSections.length > 0) {
        record(
          'fail',
          `${abi} debug symbols`,
          `${lib.libName}: ${analysis.debugSections.join(', ')}`,
        );
      }
    }
  }
  for (const abi of EXPECTED_ABIS) {
    if ((libsByAbi.get(abi) ?? []).length === 0) {
      record('fail', `${abi} libraries`, `no libraries under lib/${abi}/`);
    }
  }
  const firstAbiLibs = (libsByAbi.get(EXPECTED_ABIS[0]) ?? [])
    .map((item) => item.libName)
    .sort();
  const secondAbiLibs = (libsByAbi.get(EXPECTED_ABIS[1]) ?? [])
    .map((item) => item.libName)
    .sort();
  if (
    firstAbiLibs.length > 0 &&
    secondAbiLibs.length > 0 &&
    firstAbiLibs.join(',') !== secondAbiLibs.join(',')
  ) {
    record(
      'fail',
      'ABI library parity',
      `${EXPECTED_ABIS[0]} [${firstAbiLibs.join(', ')}] != ${EXPECTED_ABIS[1]} [${secondAbiLibs.join(', ')}]`,
    );
  } else if (firstAbiLibs.length > 0 && secondAbiLibs.length > 0) {
    record(
      'pass',
      'ABI library parity',
      `both ABIs ship the same libraries (${firstAbiLibs.join(', ')})`,
    );
  }
  const unexpectedAbis = actualAbis.filter(
    (abi) => !EXPECTED_ABIS.includes(abi),
  );
  if (unexpectedAbis.length > 0) {
    record(
      'warn',
      'unexpected ABI directories',
      `found ${unexpectedAbis.join(', ')} in a universal release APK`,
    );
  }

  const nativeZipProblems = [];
  let nativeZipCount = 0;
  for (const abi of EXPECTED_ABIS) {
    for (const lib of libsByAbi.get(abi) ?? []) {
      nativeZipCount += 1;
      if (lib.entry.method !== 0) {
        nativeZipProblems.push(
          `${lib.name}: stored compressed (method ${lib.entry.method}); shared libraries must be uncompressed`,
        );
        continue;
      }
      const dataOffset = zipEntryDataOffset(buffer, lib.entry);
      if (dataOffset % REQUIRED_NATIVE_PAGE_SIZE !== 0) {
        nativeZipProblems.push(
          `${lib.name}: data offset ${dataOffset} is not 16 KB aligned`,
        );
      }
    }
  }
  if (nativeZipCount > 0) {
    record(
      nativeZipProblems.length === 0 ? 'pass' : 'fail',
      'native libraries 16 KB zip alignment',
      nativeZipProblems.length === 0
        ? `all ${nativeZipCount} uncompressed .so entries start on 16 KB zip boundaries`
        : nativeZipProblems.join('; '),
    );
  }

  // Native stripped check summary (per-library details already emitted).
  const allDebugSections = Object.values(nativeReport)
    .flat()
    .filter((item) => item.debugSections.length > 0);
  if (allDebugSections.length === 0 && nativeBytes > 0) {
    record(
      'pass',
      'native libraries stripped',
      `no .debug*/.symtab/.strtab sections in ${Object.values(nativeReport).flat().length} shared library file(s)`,
    );
  }

  // R8/resource trimming artifacts.
  const dexEntries = entryNames.filter((name) =>
    /^classes\d*\.dex$/.test(name),
  );
  const dexBytes = dexEntries.reduce(
    (sum, name) => sum + entries.get(name).uncompressedSize,
    0,
  );
  record(
    dexEntries.includes('classes.dex') && dexBytes > 0 ? 'pass' : 'fail',
    'dex output',
    `${dexEntries.length} dex file(s), ${formatBytes(dexBytes)} uncompressed`,
  );

  for (const artifact of DISALLOWED_ARTIFACTS) {
    if (entries.has(artifact)) {
      record(
        'fail',
        'debug artifact excluded',
        `${artifact} is packaged in the release APK`,
      );
    }
  }
  const presentDisallowed = DISALLOWED_ARTIFACTS.filter((name) =>
    entries.has(name),
  );
  if (presentDisallowed.length === 0) {
    record(
      'pass',
      'debug artifact excluded',
      `none of ${DISALLOWED_ARTIFACTS.join(', ')} are packaged`,
    );
  }

  const profileEntry = entries.get(BASELINE_PROFILE_PATH);
  const profileBytes = profileEntry?.uncompressedSize ?? 0;
  record(
    profileEntry && profileBytes > 0 ? 'pass' : 'fail',
    'baseline profile packaged',
    profileEntry
      ? `${BASELINE_PROFILE_PATH}: ${formatBytes(profileBytes)}`
      : `${BASELINE_PROFILE_PATH} is missing`,
  );

  const profileInstallerEntry = entries.get(PROFILEINSTALLER_MARKER);
  const profileInstallerVersion = profileInstallerEntry
    ? readZipEntry(buffer, profileInstallerEntry).toString('utf8').trim()
    : null;
  record(
    profileInstallerEntry && profileInstallerVersion ? 'pass' : 'fail',
    'profileinstaller runtime packaged',
    profileInstallerEntry
      ? `${PROFILEINSTALLER_MARKER}: ${profileInstallerVersion}`
      : `${PROFILEINSTALLER_MARKER} is missing`,
  );

  // Size budget against the last recorded release baseline.
  let budgetReport = null;
  if (!options.noBudget) {
    const budgetPath = path.resolve(options.budget);
    if (!existsSync(budgetPath)) {
      record('fail', 'APK size budget', `budget file not found: ${budgetPath}`);
    } else {
      try {
        const budget = JSON.parse(readFileSync(budgetPath, 'utf8'));
        const limits = budget.limits ?? {};
        const releases = Array.isArray(budget.releases) ? budget.releases : [];
        const baseline = releases.at(-1);
        const hardMaxBytes = Number(limits.hardMaxBytes);
        const warnGrowthBytes = Number(limits.warnGrowthBytes);
        const failGrowthBytes = Number(limits.failGrowthBytes);
        if (
          !baseline ||
          !Number.isFinite(Number(baseline.apkBytes)) ||
          Number(baseline.apkBytes) <= 0 ||
          !Number.isFinite(hardMaxBytes) ||
          hardMaxBytes <= 0 ||
          !Number.isFinite(warnGrowthBytes) ||
          warnGrowthBytes < 0 ||
          !Number.isFinite(failGrowthBytes) ||
          failGrowthBytes < warnGrowthBytes
        ) {
          throw new Error('invalid budget file shape');
        }
        const baselineBytes = Number(baseline.apkBytes);
        const deltaBytes = sizeBytes - baselineBytes;
        const deltaPercent = (deltaBytes / baselineBytes) * 100;
        budgetReport = {
          budgetFile: path.relative(process.cwd(), budgetPath) || budgetPath,
          baseline: {
            version: baseline.version ?? 'unknown',
            apkBytes: baselineBytes,
            sha256: baseline.sha256 ?? null,
          },
          hardMaxBytes,
          warnGrowthBytes,
          failGrowthBytes,
          sizeBytes,
          deltaBytes,
          deltaPercent,
        };

        if (sizeBytes > hardMaxBytes) {
          record(
            'fail',
            'APK hard size budget',
            `${formatBytes(sizeBytes)} exceeds ${formatBytes(hardMaxBytes)}`,
          );
        } else {
          record(
            'pass',
            'APK hard size budget',
            `${formatBytes(sizeBytes)} within ${formatBytes(hardMaxBytes)}`,
          );
        }
        if (deltaBytes > failGrowthBytes) {
          record(
            'fail',
            'APK size growth budget',
            `${formatBytes(deltaBytes)} (+${deltaPercent.toFixed(2)}%) over ${baseline.version} baseline, ` +
              `limit ${formatBytes(failGrowthBytes)}`,
          );
        } else if (deltaBytes > warnGrowthBytes) {
          record(
            'warn',
            'APK size growth budget',
            `${formatBytes(deltaBytes)} (+${deltaPercent.toFixed(2)}%) over ${baseline.version} baseline, ` +
              `warn limit ${formatBytes(warnGrowthBytes)}`,
          );
        } else {
          record(
            'pass',
            'APK size growth budget',
            `${formatBytes(deltaBytes)} (${deltaPercent >= 0 ? '+' : ''}${deltaPercent.toFixed(2)}%) ` +
              `vs ${baseline.version} baseline`,
          );
        }
      } catch (error) {
        record(
          'fail',
          'APK size budget',
          `could not evaluate budget: ${error.message}`,
        );
      }
    }
  }

  const annotationsEnabled = process.env.GITHUB_ACTIONS === 'true';
  if (annotationsEnabled) {
    const escape = (text) =>
      String(text)
        .replace(/%/g, '%25')
        .replace(/\r/g, '%0D')
        .replace(/\n/g, '%0A');
    for (const warning of warnings) {
      console.log(`::warning title=APK budget warning::${escape(warning)}`);
    }
    for (const failure of failures) {
      console.log(`::error title=APK check failed::${escape(failure)}`);
    }
  }

  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    apk: {
      file: fileName,
      sizeBytes,
      sha256: sha256File(buffer),
    },
    checks,
    warnings,
    failures,
    metrics: {
      abis: nativeReport,
      dexFiles: dexEntries.map((name) => ({
        name,
        uncompressedBytes: entries.get(name).uncompressedSize,
      })),
      nativeBytes,
      dexBytes,
      baselineProfile: {
        path: BASELINE_PROFILE_PATH,
        bytes: profileBytes || null,
      },
      profileInstallerVersion,
      budget: budgetReport,
    },
  };

  if (options.report) {
    const reportPath = path.resolve(options.report);
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`report written: ${reportPath}`);
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = [
      '## Android APK checks',
      '',
      `- APK: \`${fileName}\` (${formatBytes(sizeBytes)})`,
      `- SHA-256: \`${report.apk.sha256}\``,
      `- Result: ${failures.length === 0 ? 'PASS' : `FAIL (${failures.length})`}` +
        (warnings.length > 0 ? `, ${warnings.length} warning(s)` : ''),
      '',
      '| check | result | detail |',
      '| --- | --- | --- |',
      ...checks.map(
        (check) =>
          `| ${markdownTableCell(check.name)} | ${check.status.toUpperCase()} | ${markdownTableCell(check.detail)} |`,
      ),
      '',
    ];
    try {
      writeFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'), {
        flag: 'a',
      });
    } catch {
      // Step summary is best-effort; the check result is still on stdout.
    }
  }

  if (failures.length > 0 || (options.failOnWarning && warnings.length > 0)) {
    console.error(
      `APK check failed: ${failures.length} failure(s), ${warnings.length} warning(s)`,
    );
    process.exit(1);
  }
  console.log(
    `APK check passed: ${formatBytes(sizeBytes)}, ${checks.length} check(s)` +
      (warnings.length > 0 ? `, ${warnings.length} warning(s)` : ''),
  );
};

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
