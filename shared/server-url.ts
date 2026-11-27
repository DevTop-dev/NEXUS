/** Access keys and tokens may travel unencrypted only to this computer. */
export function normalizeServerUrl(input: string): string | null {
  try {
    const url = new URL(input.trim());
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
    return url.origin;
  } catch {
    return null;
  }
}
