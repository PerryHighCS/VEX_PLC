export async function compressV5Binary(binary: ArrayBuffer): Promise<Uint8Array> {
  const stream = new Blob([binary]).stream().pipeThrough(new CompressionStream('gzip'));
  const compressed = await new Response(stream).arrayBuffer();
  return new Uint8Array(compressed.byteLength < binary.byteLength ? compressed : binary);
}
