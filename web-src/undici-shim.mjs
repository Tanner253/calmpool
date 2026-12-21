// The Blob client (@vercel/blob) imports only `fetch` from undici. Node 20+ has undici's fetch built in
// as globalThis.fetch, so the tree function uses that instead of bundling a second copy.
export const fetch = (...a) => globalThis.fetch(...a);
