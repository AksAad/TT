# Organization onboarding

## Scope

The Windows app provisions one workspace per local application profile. A workspace has its own database identity, database credentials, signing secret and encryption key. Create a separate installation under an isolated OS account or host for another organization. The standalone edition does not support shared remote databases or switching organizations inside one running process. Adding members grants access in the same workspace. It does not synchronize installations across staff computers.

## First launch

1. Install the tested Windows build. Start Verakis from the shortcut. The desktop process prepares the local database and API.
2. On a blank profile, enter the organization name, administrator name, email and a unique password. The password must contain at least 14 characters after trimming and occupy no more than 72 UTF-8 bytes. Store it in the organization's password manager. Verakis creates the administrator, activates the initial churn rule and opens **Workspace setup**. No synthetic customer records are seeded.
3. Return to **Settings › Organization › Workspace setup** whenever needed. Active member count, imported account count, successful connector count, Google client availability and health model version come from the workspace. Review links do not imply completed verification.
4. Add members in **Settings › Organization**. Start with read-only permissions. Grant managers only the account operations and integrations they need. Reserve administrator access for authorized operators. Add a second administrator for recovery before broad rollout. Share credentials through the organization's approved channel. Roles and revocations are checked against the database on authenticated requests.
5. **Integrations › Imports** handles field mapping, validation and account import. Start with a small representative export and reconcile accepted accounts, identifiers and revenue with the source. Check **Accounts**, **Segments**, **Reports** and **Audit** before adding further records. Configure external sources in **Integrations** and check synchronization results. Obtain approval from the organization before connecting real accounts.
6. In **Settings › Connections**, enter the organization's Google OAuth client ID and client secret. Register the exact redirect URI shown and enable the required services in Google Cloud. If the loopback port changes, check the URI again. A saved client still needs authorization. Each member connects their own Google account using the external browser and returns to Verakis. Check the connected identity and scopes. Additional Gmail access is requested from the account communication panel. Disconnect active accounts before replacing the client ID.
7. Tune **Settings › Health weights** to 100 in total. Adjust **Risk & churn** for the organization's risk thresholds and definition. Open **Agents › Permissions** to review permitted actions before enabling automation. Check **Recent runs**, **Delegations** and **Audit** after a controlled pilot.
8. Sign out and reopen the application. Verify that the sign-in form replaces initial provisioning and the original organization and accounts persist.

## Controls and tests

The first-run handler accepts POST requests only on a workspace-pinned loopback API with a per-launch capability, the desktop origin and a local peer address. The capability is passed through the isolated preload bridge and submitted in a request body. The API locks workspace identity and users, checks the database is empty, creates the administrator and writes the initialization audit event in one transaction. Concurrent submissions cannot create two first administrators. Existing workspaces stay on the sign-in path. The operator bootstrap command remains available for managed deployments.

Google OAuth client configuration is administrator-only. Credentials are encrypted using the workspace key and bound to the workspace ID. The API returns configuration status and the callback URI. Deployment-provided credentials take precedence. OAuth state expires after ten minutes and includes an issuer, workspace audience, user session version and client ID. Callback failures show generic text in the desktop browser. Changing session privileges invalidates outstanding grants before token persistence.

Run the API setup and Google OAuth route suites using the desktop README verification environment. With VERAKIS_DEMO_TEST enabled against a migrated disposable loopback database the setup test creates a generated schema and removes it on completion. The Google tests use mocked exchanges. Live consent, mailbox delivery and calendar acceptance require separate provider validation. Test data must stay separate from customer installations.
