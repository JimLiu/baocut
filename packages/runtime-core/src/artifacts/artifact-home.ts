import fs from 'node:fs';
import path from 'node:path';
import type { ArtifactRecord } from '@openartifactsai/protocol';

/**
 * 直接读 Open Artifacts home 的两处（docs/design/artifacts §2）：里面有没有这份作品（`holdsArtifact`）、作品的记录（`artifactRecord`）。
 * 只读：自己的 home 由 daemon 打理，共用的 home 归用户的其他应用。
 */

/** 这个 home 的作品库里有没有这份作品。 */
export function holdsArtifact(home: string, id: string): boolean {
  return fs.existsSync(recordFile(home, id));
}

/** 作品记录里 BaoCut 用得到的：类型，与页面上的评论交给哪条 BaoCut 会话。读不到、没有时类型是空串，会话是 null。 */
export function artifactRecord(home: string, id: string): { type: string; owner: string | null } {
  try {
    const { type, owner } = JSON.parse(fs.readFileSync(recordFile(home, id), 'utf8')) as Partial<Pick<ArtifactRecord, 'type' | 'owner'>>;
    return {
      type: typeof type === 'string' ? type : '',
      owner: owner?.harness === 'baocut' && typeof owner.session === 'string' ? owner.session : null,
    };
  } catch {
    return { type: '', owner: null };
  }
}

function recordFile(home: string, id: string): string {
  return path.join(home, 'artifacts', `${id}.json`);
}
