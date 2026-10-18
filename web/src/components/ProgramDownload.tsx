import { useState } from 'react';
import type { Program } from '../ir/types';

export default function ProgramDownload({ program }: { program: Program }) {
  const [error, setError] = useState('');
  function download() {
    setError('');
    let url: string | undefined;
    let anchor: HTMLAnchorElement | undefined;
    try {
      url = URL.createObjectURL(new Blob([`${JSON.stringify(program, null, 2)}\n`], { type: 'application/json' }));
      anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${program.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'program'}.vex-plc.json`;
      document.body.append(anchor);
      anchor.click();
    } catch {
      setError('The file could not be downloaded. Try again.');
    } finally {
      anchor?.remove();
      if (url) { const downloadUrl = url; setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000); }
    }
  }
  return <section className="panel download-panel" aria-labelledby="download-title">
    <div className="step">03 / DOWNLOAD</div>
    <h2 id="download-title">Transfer to the Brain</h2>
    <p>Download the program JSON for the Brain’s SD card.</p>
    <button onClick={download}>Download VEX PLC program</button>
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}
