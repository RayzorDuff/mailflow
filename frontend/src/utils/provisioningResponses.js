// These APIs intentionally have different response contracts. Do not silently
// treat a malformed response or a failed request as an empty successful inventory.
export function mailboxRows(value) {
  if (!Array.isArray(value) || !value.every(row => row && typeof row.id === 'string' && typeof row.email_address === 'string' && (row.connection === null || (row.connection && typeof row.connection === 'object' && !Array.isArray(row.connection))))) throw new Error('inventory');
  return value;
}
export function providerRows(value) {
  if (!Array.isArray(value?.providers) || !value.providers.every(row => row && typeof row.id === 'string' && typeof row.name === 'string')) throw new Error('providers');
  return value.providers;
}
export async function recipientPages(fetchPage, key) {
  let result = [];
  for (;;) {
    const page = await fetchPage({ limit: 200, offset: result.length });
    if (!Array.isArray(page?.[key]) || !Number.isSafeInteger(page.total) || page.total < 0 || !page[key].every(row => row && typeof row.id === 'string' && typeof row[key === 'users' ? 'username' : 'email'] === 'string')) throw new Error('recipients');
    result = result.concat(page[key]);
    if (result.length >= page.total) return result;
    if (!page[key].length) throw new Error('recipients');
  }
}
export const provisioningError = (error, fallback) => [401, 403, 423].includes(error?.status) ? 'admin.managedMailboxes.accessError' : fallback;
