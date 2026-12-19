import { describe, expect, it } from 'vitest';
import { exampleGroups } from '../src/editor/example';
import { openProject, saveProject } from '../src/project/file';
import { decodeShare, encodeShare, longLink } from '../src/project/share';
import { projectLimits } from '../src/project/types';

const examples = exampleGroups.flatMap(group => group.examples);

/** A fragment carrying these raw bytes, packed as a share link packs a project. */
async function packed(bytes: Uint8Array<ArrayBuffer>) {
  const raw = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  return `p1=${Buffer.from(raw).toString('base64url')}`;
}

describe('share links', () => {
  it('carries every example, hardware setup included, back to the same project bytes', async () => {
    for (const example of examples) {
      const text = saveProject(example.build());
      const fragment = await encodeShare(text);
      expect(fragment).toMatch(/^p1=[A-Za-z0-9_-]+$/);
      expect(await decodeShare(`#${fragment}`)).toEqual({ ok: true, text });
      const opened = openProject(text);
      expect(opened.ok && saveProject(opened.project)).toBe(text);
    }
  });

  it('keeps the examples short enough to paste anywhere', async () => {
    for (const example of examples) {
      expect((await encodeShare(saveProject(example.build()))).length, example.name).toBeLessThan(longLink / 2);
    }
  });

  it('carries text in any language', async () => {
    const text = '{"name":"Förderband ベルト 🚚"}';
    expect(await decodeShare(await encodeShare(text))).toEqual({ ok: true, text });
  });

  it('ignores fragments that are not share links', async () => {
    for (const fragment of ['', '#', '#top', 'rung-3', 'p=1']) expect(await decodeShare(fragment)).toBeNull();
  });

  it('refuses a link from a newer encoding', async () => {
    expect(await decodeShare('#p2=AAAA')).toEqual({ ok: false, message: 'The link was made by a newer version of the editor.' });
  });

  it('refuses damaged, cut, or tampered links', async () => {
    const whole = await encodeShare(saveProject(examples[0].build()));
    for (const fragment of ['p1=', 'p1=!!!!', 'p1=a+b/', 'p1=AAAAA', whole.slice(0, whole.length / 2), `${whole}x`, 'p1=AAAA']) {
      const result = await decodeShare(fragment);
      expect(result?.ok, fragment).toBe(false);
      expect(result).toMatchObject({ message: expect.stringMatching(/damaged or incomplete/) });
    }
  });

  it('refuses text that is not UTF-8', async () => {
    expect(await decodeShare(await packed(new Uint8Array([0x7b, 0xff, 0x7d])))).toMatchObject({ ok: false, message: expect.stringMatching(/damaged/) });
  });

  it('stops unpacking at the project file limit', async () => {
    // A megabyte and a bit of spaces packs into a short link; it must not unpack past the limit.
    const fragment = await packed(new Uint8Array(projectLimits.bytes + 1).fill(0x20));
    expect(fragment.length).toBeLessThan(10_000);
    expect(await decodeShare(fragment)).toEqual({ ok: false, message: 'The program in the link exceeds the 1 MiB file limit.' });
    // Exactly at the limit is still read.
    const at = await decodeShare(await packed(new Uint8Array(projectLimits.bytes).fill(0x20)));
    expect(at?.ok && at.text.length).toBe(projectLimits.bytes);
  });
});
