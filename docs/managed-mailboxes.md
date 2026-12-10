# Administrator-managed individual mailboxes

A MailFlow administrator can prepare an individual IMAP/SMTP mailbox so its
recipient can use it after signing in, without entering server names or mailbox
passwords. Recipients can also add and manage their own personal mailboxes.

This feature connects an existing provider-hosted mailbox. It does not create a
mailbox at the provider or grant multiple users ownership of one MailFlow account.

## Prepare a mailbox

Open **Settings → Users → Managed mailboxes**. Configure the mailbox's name,
address, IMAP/SMTP hosts, ports, encryption and credentials. Use credentials for
that individual mailbox; provider-wide administrative credentials do not belong
in a mailbox connection.

Choose one recipient:

- **Existing user:** select the approved MailFlow user. The mailbox is attached
  immediately and a normal connection is attempted.
- **Unused invitation:** create an invitation using the existing Users interface,
  then select it. The invitation is an existing one-use registration capability;
  its delivery email is a label, not an identity-matching rule. No mailbox is
  connected until that invitation's recipient completes registration and any
  required second factor.
- **Exact OIDC identity:** select an enabled provider and enter its exact stable
  subject identifier. This is an advanced option for a recipient who has not yet
  signed in. The provider's exact issuer is recorded with the subject. The normal
  OIDC admission/provisioning policy and MFA still apply; preparing an assignment
  does not admit someone to MailFlow. A matching email or domain does not claim it.

For a user who already exists, selecting the MailFlow user is simplest. An OIDC
assignment is claimed at the next successful sign-in, including an existing
linked identity. MailFlow's existing OIDC flow does not consume registration
invitation tokens; use the exact-identity option for pre-onboarding SSO rather
than matching an invitation's email to a provider claim.

Multiple individual mailboxes can be assigned to one user. Assignment does not
grant administrative privileges, impersonation or shared-mailbox access.

## Status, correction and retry

The list shows the recipient and whether an assignment is pending, attached,
blocked or revoked. Connection status distinguishes waiting, synchronized,
paused and failed connections. **Refresh status** reads the latest result; a
provider connection can take time. Neither passwords nor raw provider error text
are returned in this list.

**Edit connection / rotate credentials** updates managed connection settings.
Stored passwords are never displayed. Leave password fields blank to retain the
stored values; enter a replacement to change them. MailFlow stores the new
credentials encrypted and reconnects the existing account. Its ID, local mail
and personal display/preferences remain intact. This changes MailFlow's stored
credentials; change credentials at the provider using that provider's own tools.

**Retry** clears an attachment error and retries an already-bound recipient, or
reconnects an attached mailbox. A pending invitation/OIDC assignment cannot be
claimed by administrator retry alone: successful recipient authentication/MFA
must establish that binding first.

A blocked assignment that conflicts with a personal mailbox does not overwrite,
convert or expose that mailbox. Agree with its owner whether to keep the personal
connection, or to use MailFlow's normal removal process after preserving any
locally held drafts/scheduled work. Then retry the assignment. There is no silent
conversion or administrator impersonation route.

## Recipient controls

Managed mailboxes are labeled **Administrator managed**. The owner can keep their
usual display name, colors, signatures, folder mappings, synchronization pause
and other personal mailbox preferences. The administrator controls the mailbox
identity, credentials, servers, TLS settings and assignment removal. These rules
are enforced by the server, including crafted API and OAuth-conversion requests.

An owner can still create, edit and remove unrelated personal mailboxes normally.
Their ordinary API token scopes do not gain administrative provisioning access.

## Revoke or remove

**Revoke assignment** removes access, stops its connections and removes that
account's local cached mail, folders and scheduled messages, using the same local
removal semantics as ordinary account deletion. The confirmation explicitly
names this consequence. Provider-hosted messages and unrelated personal accounts
are not deleted. The revoked assignment retains basic status/recipient metadata
but its stored configuration and credentials are cleared.

**Remove assignment** also deletes that metadata record. Both actions are safe
to retry. A failed request remains visible and does not silently claim success.
Previously downloaded data or already-started provider operations cannot be
recalled; revocation prevents subsequent MailFlow access and synchronization.
It is not provider-side password revocation.

Deleting an unused invitation or pending OIDC provider cancels its pending
assignments. Once successful authentication binds an assignment to a MailFlow
user, it belongs to that user; deleting an old invitation or unlinking an SSO
identity does not silently move or remove an attached mailbox. Revoke the
assignment explicitly for mailbox offboarding. Deleting its user removes that
user's assignments/accounts through the existing account lifecycle.

## Backup, restoration and deployment

The standard MailFlow setup/full backup includes managed assignments in foreign
key order, their encrypted configuration and account references. Restore requires
the original installation encryption key, as other stored mailbox credentials do.
Pending assignments remain pending; revoked assignments in the backup remain
revoked. Registration/login and provider restrictions remain in force.

As with other configuration restored from an older backup, changes made after
that snapshot are absent. Review assignments and offboarding decisions before
allowing a restored installation to contact providers. A historical snapshot is
not a current external entitlement ledger.

The migration adds one table, one nullable account reference, uniqueness indexes
and an account-write guard. Existing personal accounts are not converted or
removed, including installations that already contain duplicate personal mailbox
addresses. The guard only rejects new conflicts involving a managed mailbox.
Back up before upgrading and use the normal MailFlow migration process. Review
schema compatibility before downgrading.
