import type { ReactNode } from 'react';
import SetupPopup from './SetupPopup';

/** An information button beside a title, whose pop-up explains what the title names. */
export default function InfoButton({ about, children }: { about: string; children: ReactNode }) {
  const label = `About ${about}`;
  return <SetupPopup label={label} className="info-button"
    button={<><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11V17M12 7.5V7.6" /></svg>
      <span className="visually-hidden">{label}</span></>}>{children}</SetupPopup>;
}
