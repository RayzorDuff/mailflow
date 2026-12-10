// Machine credentials have their own route boundary; personal tokens never use it.
const ID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const BASE = '/api/machine/v1/managed-mailboxes';
const entries = [
  ['POST', BASE, 'mailboxes:create'],
  ['GET', BASE + '/:uuid', 'mailboxes:status'],
  ['POST', BASE + '/:uuid/retry', 'mailboxes:retry'],
  ['POST', BASE + '/:uuid/rotate', 'mailboxes:rotate'],
  ['POST', BASE + '/:uuid/revoke', 'mailboxes:revoke'],
];

export const ADMIN_MACHINE_ROUTES = Object.freeze(entries.map(([method, path, scope]) =>
  Object.freeze({ method, path, scope })
));

export function matchAdminMachineRoute(method, originalUrl) {
  if (typeof method !== 'string' || typeof originalUrl !== 'string') return null;
  const path = originalUrl.split('?')[0];
  return ADMIN_MACHINE_ROUTES.find(entry =>
    entry.method === method &&
    new RegExp('^' + entry.path.replace(':uuid', ID) + '$').test(path)
  ) ?? null;
}
