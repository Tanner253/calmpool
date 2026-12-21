// The site's own address, from one setting: CALM_SITE_ORIGIN (e.g. https://example.fun). Empty when unset,
// so links fall back to relative paths and nothing that needs the live site runs.
export const siteOrigin = () => (process.env.CALM_SITE_ORIGIN || '').trim().replace(/\/+$/, '');
export const siteHost = () => { try { return new URL(siteOrigin()).host; } catch { return ''; } };
