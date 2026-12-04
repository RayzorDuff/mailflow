import { Router } from 'express';
import { query } from '../services/db.js';
import { requireAdmin } from '../middleware/auth.js';
import { uuidParam } from '../utils/uuid.js';
import { logAuthEvent } from '../services/authEvents.js';
import { createManagedMailbox, listManagedMailboxes, retryManagedMailbox, rotateManagedMailbox, revokeManagedMailbox, assignmentError } from '../services/managedMailboxes.js';

const router = Router();
router.use(requireAdmin);
router.param('id', uuidParam('id'));
const audit = (req, action) => logAuthEvent('managed_mailbox_' + action, { userId: req.session.userId, username: req.session.username, ip: req.ip, success: true });
const failure = (res, err) => res.status(err.status || (err.code === '23505' ? 409 : 500)).json({ error: err.status ? err.message : err.code === '23505' ? 'An assignment already exists or conflicts with a personal mailbox' : 'Mailbox assignment operation failed' });
async function restart(req, accountId) {
  if (!accountId) return;
  const engine = req.app.get('imapManager');
  await engine?.disconnectAccount(accountId);
  engine?.clearConnectCooldown(accountId);
  const row = (await query('SELECT * FROM email_accounts WHERE id=$1 AND enabled=true', [accountId])).rows[0];
  if (row && engine) engine.connectAccount(row).catch(() => {});
}
router.get('/', async (_req, res) => res.json(await listManagedMailboxes()));
router.post('/', async (req, res) => {
  try {
    const created = await createManagedMailbox(req.session.userId, req.body?.target, req.body?.configuration);
    await retryManagedMailbox(created.id);
    const row = (await listManagedMailboxes()).find(m => m.id === created.id);
    await restart(req, row.account_id);
    audit(req, 'created'); res.status(201).json(row);
  } catch (err) { failure(res, err); }
});
router.put('/:id', async (req, res) => {
  try {
    await rotateManagedMailbox(req.params.id, req.body?.configuration);
    await retryManagedMailbox(req.params.id);
    const row = (await listManagedMailboxes()).find(m => m.id === req.params.id);
    await restart(req, row.account_id);
    audit(req, 'updated'); res.json(row);
  } catch (err) { failure(res, err); }
});
router.post('/:id/retry', async (req, res) => {
  try {
    await retryManagedMailbox(req.params.id);
    const row = (await listManagedMailboxes()).find(m => m.id === req.params.id);
    await restart(req, row.account_id);
    audit(req, 'retried'); res.json(row);
  } catch (err) { failure(res, err); }
});
async function revoke(req, res, remove) {
  try {
    if (req.body?.deleteCachedMail !== true) throw assignmentError('Confirm removal of the assignment and its local cached mail');
    const accounts = await revokeManagedMailbox(req.params.id);
    const engine = req.app.get('imapManager');
    for (const account of accounts) {
      await engine?.disconnectAccount(account.id);
      engine?.broadcast({ type: 'accounts_changed' }, account.user_id);
    }
    if (remove) await query("DELETE FROM managed_mailboxes WHERE id=$1 AND state='revoked'", [req.params.id]);
    audit(req, remove ? 'removed' : 'revoked'); res.json({ ok: true });
  } catch (err) { failure(res, err); }
}
router.post('/:id/revoke', (req, res) => revoke(req, res, false));
router.delete('/:id', (req, res) => revoke(req, res, true));
export default router;
