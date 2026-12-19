import { Link } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };

const credit = style({ font: 'ui-sm', flexShrink: 0, whiteSpace: 'nowrap' });

/** ACE Music community license §3. Keep the link visible alongside creation and playback controls. */
export function AceMusicCredit() {
  return <span className={credit}><Link href="https://acemusic.ai" target="_blank" rel="noopener noreferrer">ACE Music</Link></span>;
}
