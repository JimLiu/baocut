import type { ModelsModelCatalogMessages } from './model-catalog.ts';

export const zhHans: ModelsModelCatalogMessages = {
  backendUnsupported: (p: { backend: string; platform: string; arch: string }) => `${p.backend} 后端不支持 ${p.platform}/${p.arch}`,
  relocating: '正在移动模型目录，移完之前不能用',
  missingComponent: (p: { name: string; detail: string }) => `${p.name}（${p.detail}）`,
  listSeparator: '、',
  incomplete: (p: { names: string }) => `缺少组件：${p.names}；安装只下载缺的组件`,
  workerMissing: '没有找到 Model Worker（model-worker）',
  noManifest: (p: { repo: string }) => `${p.repo} 没有清单`,
  wrongRevision: (p: { repo: string; revision: string }) => `${p.repo} 的版本不是 ${p.revision}`,
  missingFile: (p: { repo: string; file: string }) => `${p.repo} 缺少 ${p.file}`,
  sizeMismatch: (p: { repo: string; file: string }) => `${p.repo} 的 ${p.file} 大小不符`,
  noBundle: (p: { bundleId: string }) => `没有这个模型包：${p.bundleId}`,
  moving: '正在移动模型目录',
  notInstalled: (p: { repo: string }) => `模型 ${p.repo} 没有安装`,
  noFilesInSubdir: (p: { subdir: string }) => `模型的 ${p.subdir}/ 下没有文件`,
  engineMissing: '找不到内置的 audio.cpp 引擎：这台电脑没有它的版本，或应用安装不完整',
  localFileMissing: (p: { file: string }) => `添加时引用的文件 ${p.file} 不在原处了`,
  localFileChanged: (p: { file: string }) => `文件 ${p.file} 的大小与添加时不同了`,
  gpuUnavailable: (p: { backend: string }) => `BaoCut 用不了这台 Mac 的 GPU（Metal），${p.backend} 后端要靠它运行`,
};
