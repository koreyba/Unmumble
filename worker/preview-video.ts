// Workers Static Assets normally ignores Range. Media clients can probe the
// MP4 with just its first bytes before deciding to download the whole preview.
export async function previewVideoResponse(request: Request, asset: Response) {
  if (asset.status !== 200) return asset;
  const headers = new Headers(asset.headers);
  headers.set("Accept-Ranges", "bytes");
  const range = request.headers.get("Range")?.match(/^bytes=(\d*)-(\d*)$/i);
  const ifRange = request.headers.get("If-Range");
  if (
    request.method !== "GET" || !range || (!range[1] && !range[2])
    || (ifRange && ifRange !== headers.get("ETag"))
  ) {
    return new Response(asset.body, { headers });
  }

  // Only the single, size-checked social preview is buffered for slicing.
  const bytes = await asset.arrayBuffer();
  const size = bytes.byteLength;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(bytes.slice(start, end + 1), { status: 206, headers });
}
