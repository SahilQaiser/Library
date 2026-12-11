/**
 * Reads a fetch response into a Blob, reporting progress as it streams.
 * `onChunk(fraction)` is called per chunk (fraction is 0 when the size is unknown).
 * Returns null if `cancelled()` becomes true, after cancelling the transfer.
 */
export async function readWithProgress(res: Response, fallbackSize: number, onChunk: (fraction: number) => void, cancelled: () => boolean): Promise<Blob | null> {
  const total = Number(res.headers.get("content-length")) || fallbackSize || 0;
  const reader = res.body!.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onChunk(total ? Math.min(got / total, 1) : 0);
    if (cancelled()) { void reader.cancel(); return null; }
  }
  return new Blob(chunks as BlobPart[]);
}
