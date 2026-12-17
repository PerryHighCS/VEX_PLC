/** A program or project name as a filename, without its extension. */
export const fileName = (name: string) => name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'program';

export function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  try {
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
