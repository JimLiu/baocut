import { Link } from '@react-spectrum/s2';
import type { ModelLicense } from '@baocut/protocol';

/** Catalog entries without a published license URL still show their plain-text source. */
export function ModelLicenseLink({ license, label = license.url }: { license: ModelLicense; label?: string }) {
  return /^https?:\/\//i.test(license.url)
    ? <Link href={license.url} target="_blank" rel="noopener noreferrer">{label}</Link>
    : label;
}
