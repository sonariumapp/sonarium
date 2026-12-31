import assert from 'node:assert/strict';
import test from 'node:test';

import {
  analyzeElf,
  nativePageSizeAlignmentProblems,
  zipEntryDataOffset,
} from './check-apk.mjs';

const buildElf = ({
  elfClass,
  machine,
  align,
  pType = 1,
  offset = 0,
  vaddr = 0,
}) => {
  const buffer = Buffer.alloc(512);
  buffer.writeUInt32BE(0x7f454c46, 0);
  buffer[4] = elfClass;
  buffer[5] = 1;
  buffer.writeUInt16LE(machine, 18);
  if (elfClass === 2) {
    buffer.writeBigUInt64LE(64n, 32);
    buffer.writeBigUInt64LE(256n, 40);
    buffer.writeUInt16LE(56, 54);
    buffer.writeUInt16LE(1, 56);
    buffer.writeUInt16LE(64, 58);
    buffer.writeUInt16LE(2, 60);
    buffer.writeUInt16LE(1, 62);
    buffer.writeUInt32LE(pType, 64);
    buffer.writeBigUInt64LE(BigInt(offset), 64 + 8);
    buffer.writeBigUInt64LE(BigInt(vaddr), 64 + 16);
    buffer.writeBigUInt64LE(BigInt(align), 64 + 48);
    buffer.writeUInt32LE(3, 320 + 4);
    buffer.writeBigUInt64LE(480n, 320 + 24);
    buffer.writeBigUInt64LE(1n, 320 + 32);
  } else {
    buffer.writeUInt32LE(52, 28);
    buffer.writeUInt32LE(256, 32);
    buffer.writeUInt16LE(32, 42);
    buffer.writeUInt16LE(1, 44);
    buffer.writeUInt16LE(40, 46);
    buffer.writeUInt16LE(2, 48);
    buffer.writeUInt16LE(1, 50);
    buffer.writeUInt32LE(pType, 52);
    buffer.writeUInt32LE(offset, 52 + 4);
    buffer.writeUInt32LE(vaddr, 52 + 8);
    buffer.writeUInt32LE(align, 52 + 28);
    buffer.writeUInt32LE(3, 296 + 4);
    buffer.writeUInt32LE(480, 296 + 16);
    buffer.writeUInt32LE(1, 296 + 20);
  }
  buffer[480] = 0;
  return buffer;
};

const arm64Elf = (options = {}) =>
  buildElf({ elfClass: 2, machine: 183, align: 16384, ...options });

const armv7Elf = (options = {}) =>
  buildElf({ elfClass: 1, machine: 40, align: 4096, ...options });

test('arm64 16 KB LOAD segments pass alignment', () => {
  const analysis = analyzeElf(
    arm64Elf(),
    'arm64-v8a',
    'lib/arm64-v8a/libapp_lib.so',
  );
  assert.deepEqual(analysis.problems, []);
  assert.equal(analysis.loadSegments.length, 1);
  assert.equal(analysis.minLoadAlignmentBytes, 16384);
  assert.deepEqual(
    nativePageSizeAlignmentProblems(analysis, 'arm64-v8a'),
    [],
  );
});

test('arm64 4 KB LOAD segments fail the 16 KB check', () => {
  const analysis = analyzeElf(
    arm64Elf({ align: 4096 }),
    'arm64-v8a',
    'lib/arm64-v8a/libapp_lib.so',
  );
  const problems = nativePageSizeAlignmentProblems(analysis, 'arm64-v8a');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /below 16384/);
});

test('armv7 keeps its 4 KB LOAD alignment', () => {
  const analysis = analyzeElf(
    armv7Elf(),
    'armeabi-v7a',
    'lib/armeabi-v7a/libapp_lib.so',
  );
  assert.deepEqual(analysis.problems, []);
  assert.deepEqual(
    nativePageSizeAlignmentProblems(analysis, 'armeabi-v7a'),
    [],
  );
});

test('LOAD segment offset and vaddr must be congruent modulo align', () => {
  const analysis = analyzeElf(
    arm64Elf({ offset: 4096, vaddr: 0 }),
    'arm64-v8a',
    'lib/arm64-v8a/libapp_lib.so',
  );
  const problems = nativePageSizeAlignmentProblems(analysis, 'arm64-v8a');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /not congruent/);
});

test('missing PT_LOAD segment is reported', () => {
  const analysis = analyzeElf(
    arm64Elf({ pType: 2 }),
    'arm64-v8a',
    'lib/arm64-v8a/libapp_lib.so',
  );
  assert.ok(analysis.problems.includes('missing ELF PT_LOAD segments'));
  assert.deepEqual(
    nativePageSizeAlignmentProblems(analysis, 'arm64-v8a'),
    ['missing ELF PT_LOAD segments'],
  );
});

test('zipEntryDataOffset includes local name and extra lengths', () => {
  const buffer = Buffer.alloc(200);
  buffer.writeUInt32LE(0x04034b50, 100);
  buffer.writeUInt16LE(5, 100 + 26);
  buffer.writeUInt16LE(4, 100 + 28);
  assert.equal(
    zipEntryDataOffset(buffer, { localOffset: 100, name: 'lib/x' }),
    139,
  );
});
