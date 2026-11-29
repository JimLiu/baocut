import { describe, expect, it } from 'vitest';
import { parseApprovalDetails, type ApprovalDetails } from './index.ts';

describe('parseApprovalDetails', () => {
  const upload: ApprovalDetails = {
    kind: 'browser-upload',
    site: 'example.com',
    field: 'Avatar',
    files: [{ name: 'a.png', path: 'shots/a.png', bytes: 1234 }],
  };

  it('经 JSON 来回一趟不变', () => {
    expect(parseApprovalDetails(JSON.parse(JSON.stringify(upload)))).toEqual(upload);
  });

  it('多余字段丢掉', () => {
    const extra = { ...upload, extra: 1, files: [{ ...upload.files[0], absolute: '/x/a.png' }] };
    expect(parseApprovalDetails(extra)).toEqual(upload);
  });

  it('认不出的种类与缺字段返回 null', () => {
    expect(parseApprovalDetails(undefined)).toBeNull();
    expect(parseApprovalDetails({ ...upload, kind: 'something-new' })).toBeNull();
    expect(parseApprovalDetails({ ...upload, site: 1 })).toBeNull();
    expect(parseApprovalDetails({ ...upload, files: [{ name: 'a', path: 'a' }] })).toBeNull();
    expect(parseApprovalDetails({ ...upload, files: [{ name: 'a', path: 'a', bytes: -1 }] })).toBeNull();
    expect(parseApprovalDetails({ ...upload, files: 'a' })).toBeNull();
  });
});
