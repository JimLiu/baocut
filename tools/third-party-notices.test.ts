import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { DISTRIBUTED_NOTICES, thirdPartyNotices } from './third-party-notices.ts';

const root = resolve(import.meta.dirname, '..');

describe('license and third-party notice distribution', () => {
  it('ships the complete notices and original license as readable, unchanged files', async () => {
    const directory = realpathSync(mkdtempSync(resolve(tmpdir(), 'baocut-notices-')));
    try {
      writeFileSync(resolve(directory, 'index.html'), '<html><body></body></html>');
      const output = resolve(directory, 'dist');
      await build({
        configFile: false, root: directory, logLevel: 'silent', plugins: [thirdPartyNotices(root)],
        build: { outDir: output },
      });
      for (const { source, fileName } of DISTRIBUTED_NOTICES) {
        expect(readFileSync(resolve(output, fileName))).toEqual(readFileSync(resolve(root, source)));
      }
      expect(readFileSync(resolve(output, 'LICENSE'))).toEqual(readFileSync(resolve(root, 'LICENSE')));
      const license = readFileSync(resolve(output, 'crates/model-runtime/licenses/speech-swift.txt'), 'utf8');
      const notices = readFileSync(resolve(output, 'THIRD_PARTY_NOTICES.md'), 'utf8');
      const licenseLink = notices.match(/\[上游 LICENSE 的原文副本\]\(([^)]+)\)/)?.[1];
      expect(licenseLink).toBeDefined();
      expect(readFileSync(resolve(output, licenseLink!), 'utf8')).toBe(license);
      expect(license).toContain('Copyright 2025 Ivan Digital');
      expect(license).toContain('4. Redistribution.');
      expect(license).toContain('8. Limitation of Liability.');
      // Haas-ja 的 Rust 移植：上游 Haas-ASR 的许可原文。
      const haasLink = notices.match(/\[Haas-ASR 上游 LICENSE 的原文副本\]\(([^)]+)\)/)?.[1];
      expect(haasLink).toBe('crates/model-runtime/licenses/haas-asr.txt');
      const haas = readFileSync(resolve(output, haasLink!), 'utf8');
      expect(haas).toContain('Apache License');
      expect(haas).toContain('4. Redistribution.');
      // GroovaMusic 的 Rust 移植：上游许可要求随改写件附上完整的许可文件。
      const groovaLink = notices.match(/\[上游 LICENSE\.txt 的原文副本\]\(([^)]+)\)/)?.[1];
      expect(groovaLink).toBe('crates/model-runtime/licenses/groovamusic.txt');
      const groova = readFileSync(resolve(output, groovaLink!), 'utf8');
      expect(groova).toContain('Copyright (c) 2026 Ant Group. All rights reserved.');
      expect(groova).toContain('APPENDIX B. APACHE LICENSE, VERSION 2.0');
      // Stem Fission 的 Rust 移植：上游与它的编码器来源 PupuM2D 的许可原文。
      const stemFissionLink = notices.match(/\[Stem Fission 与 PupuM2D 的许可原文\]\(([^)]+)\)/)?.[1];
      expect(stemFissionLink).toBe('crates/model-runtime/licenses/stem-fission.txt');
      const stemFission = readFileSync(resolve(output, stemFissionLink!), 'utf8');
      expect(stemFission).toContain('Copyright (c) Meta Platforms, Inc. and affiliates.');
      expect(stemFission).toContain('Copyright (c) 2026 PupuM2D contributors');
      // 内置的 audio.cpp 引擎：它与静态链接的第三方组件的许可原文。
      const audioCppLink = notices.match(/\[audio\.cpp 与第三方组件的许可原文\]\(([^)]+)\)/)?.[1];
      expect(audioCppLink).toBe('packages/models/licenses/audio.cpp.txt');
      const audioCpp = readFileSync(resolve(output, audioCppLink!), 'utf8');
      expect(audioCpp).toContain('Copyright 2026 ShugoAI LLC');
      expect(audioCpp).toContain('The ggml authors');
      expect(audioCpp).toContain('Susumu Yata');
      expect(audioCpp).toContain('utf8proc (external/utf8proc/LICENSE.md)');
      expect(audioCpp).toContain('Copyright (c) 2009, 2013 Public Software Group');
      expect(audioCpp).toContain('## Unicode data license ##');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('fails the build when an original license is missing', async () => {
    const directory = realpathSync(mkdtempSync(resolve(tmpdir(), 'baocut-notices-missing-')));
    try {
      writeFileSync(resolve(directory, 'index.html'), '<html><body></body></html>');
      writeFileSync(resolve(directory, 'THIRD_PARTY_NOTICES.md'), '# Notices');
      writeFileSync(resolve(directory, 'LICENSE'), readFileSync(resolve(root, 'LICENSE')));
      await expect(build({
        configFile: false, root: directory, logLevel: 'silent', plugins: [thirdPartyNotices(directory)],
      })).rejects.toThrow('speech-swift.txt');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('fails the build when the BaoCut license is missing', async () => {
    const directory = realpathSync(mkdtempSync(resolve(tmpdir(), 'baocut-license-missing-')));
    try {
      writeFileSync(resolve(directory, 'index.html'), '<html><body></body></html>');
      await expect(build({
        configFile: false, root: directory, logLevel: 'silent', plugins: [thirdPartyNotices(directory)],
      })).rejects.toThrow('LICENSE');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('retains attribution and modification notices in every listed implementation file', () => {
    const notices = readFileSync(resolve(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    const section = notices.split('## speech-swift\n')[1]?.split('\n## ')[0];
    expect(section).toBeDefined();
    for (const row of section!.split('\n').filter(line => line.startsWith('| `'))) {
      expect(row.split('|'), row).toHaveLength(5);
    }
    const paths = [...section!.matchAll(/^\| `(crates\/model-runtime\/src\/[^`]+\.rs)` \|/gm)].map(match => match[1]!);
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      const header = readFileSync(resolve(root, path), 'utf8').split('\n').slice(0, 15).join('\n');
      expect(header, path).toContain('Copyright 2025 Ivan Digital');
      expect(header, path).toContain('SPDX-License-Identifier: Apache-2.0');
      expect(header, path).toContain('修改：');
      expect(header, path).toContain('speech-swift');
    }
  });

  it('marks every GroovaMusic port file with its origin, license and changes', () => {
    const notices = readFileSync(resolve(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    const section = notices.split('## GroovaMusic\n')[1]?.split('\n## ')[0];
    const paths = [...(section ?? '').matchAll(/^\| `(crates\/model-runtime\/src\/[^`]+\.rs)` \|/gm)].map(match => match[1]!);
    const directory = 'crates/model-runtime/src/music/groova';
    const ported = readdirSync(resolve(root, directory)).filter(name => name !== 'parity_tests.rs').map(name => `${directory}/${name}`);
    expect([...paths].sort()).toEqual(ported.sort());
    for (const path of paths) {
      const header = readFileSync(resolve(root, path), 'utf8').split('\n').slice(0, 20).join('\n');
      expect(header, path).toContain('Copyright 2026 Ant Group');
      expect(header, path).toContain('GroovaMusic');
      expect(header, path).toContain('仅限非商业学术研究');
      expect(header, path).toContain('修改：');
    }
  });

  it('marks every Stem Fission port file with its origin, license and changes', () => {
    const notices = readFileSync(resolve(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    const section = notices.split('## Stem Fission\n')[1]?.split('\n## ')[0];
    const paths = [...(section ?? '').matchAll(/^\| `(crates\/model-runtime\/src\/[^`]+\.rs)` \|/gm)].map(match => match[1]!);
    const directory = 'crates/model-runtime/src/separate/stem_fission';
    const ported = readdirSync(resolve(root, directory)).filter(name => name !== 'parity_tests.rs').map(name => `${directory}/${name}`);
    expect([...paths].sort()).toEqual(ported.sort());
    for (const path of paths) {
      const header = readFileSync(resolve(root, path), 'utf8').split('\n').slice(0, 20).join('\n');
      expect(header, path).toContain('Copyright (c) Meta Platforms, Inc. and affiliates');
      expect(header, path).toContain('MIT License');
      expect(header, path).toContain('修改：');
    }
  });
});
