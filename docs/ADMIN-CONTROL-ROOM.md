# Admin Control Room: access and incident evidence

## Scope model

The control room has separate `users`, `editorial`, `payments`, `support`, and `security` scopes. The root `admin` role and configured bootstrap administrators receive all scopes. The `security` role receives security-case access only. Production access requires a current MFA step-up; a case action also checks that the acting account is enrolled and the step-up is active.

The responsive shell uses the blue operations tokens documented in `components/admin/admin.css`: canvas `#f3f6fb`, surface `#ffffff`, ink `#18263b`, primary `#245bdf`, positive `#137a61`, warning `#a45a0a`, and danger `#a42d45`.

## Account directory and contact email

`GET /api/admin/users` supports cursor pages with a maximum page size of 100, plus account status, workspace, role, verification, and stable sort filters. Cursors are bound to the selected filters and sort. Both directory reads and account-detail reads create audit events. Account inspection returns aggregates for private study documents, story counts, and session device/timing metadata. It does not include private note text, lesson text, or draft bodies. A verified alternate email is a user-controlled contact channel only; it cannot authenticate or recover an account. Tokens are SHA-256 hashed, expire in one hour, are bound to the requesting account, and are deleted after verification.

## Incident IP evidence

Ordinary sign-ins do not store raw IP addresses. The existing trusted `clientIp` boundary is used only after the path/form trap counter reaches its incident threshold. The rotating salted hash remains the routine rate-control signal. Optional raw IP evidence is encrypted with AES-256-GCM only when `SECURITY_EVIDENCE_KEY` is a base64 encoded 32-byte secret. If the key is missing, malformed, or cannot decrypt a record, raw-IP evidence is unavailable; code does not fall back to plaintext.

Set `SECURITY_EVIDENCE_KEY` in the backend service secret store using a value generated with `openssl rand -base64 32`. Do not commit it, put it in a build-time public variable, reuse `ADMIN_MFA_KEY`, or paste it into chat. Retained evidence expires after 90 days. A legal hold is case-specific and applied only after a second, distinct MFA-verified administrator approves the case. A scheduled cleanup writes an audit event before deleting expired records; the evidence collection intentionally has no MongoDB TTL index so deletion cannot bypass that audit step. Cleanup skips active holds.

Approximate region and VPN/proxy classification stay `unknown` until an operator configures a named provider and the privacy notice describes that processing. There is no device GPS collection. No case export is automatic: the request authority and reference, manual verification notes, field scope, selected incident IDs, two administrator identities, MFA timestamps, download checksum, and export action are recorded. Exports are case-scoped JSON and do not include study content, card credentials, password hashes, session tokens, or unrestricted user lists.

## Rollout checks

Before enabling raw-IP evidence in production, confirm the updated privacy notice is published, add the dedicated Render backend secret, and verify its value is exactly 32 decoded bytes. Without that secret the panel reports raw-IP evidence as unavailable. Keep VPN/proxy enrichment disabled until a provider, data-transfer purpose, retention rule, and user notice have been approved and configured.

## Product suggestion catalog

This is a consent and access-design backlog, not a collection mandate. Collect only what a feature needs, explain the purpose, and keep private study content out of ordinary account inspection.

### Users provide or control

1. Verified primary email.
2. Optional verified alternate contact email.
3. Display name.
4. Preferred language and timezone.
5. Student or writer workspace preference.
6. Optional institution or programme details.
7. Notification and security-alert preferences.
8. MFA enrollment and recovery setup.
9. Their own signed-in device/session list.
10. Self-service sign-out and session revocation.
11. Support or abuse report with a request ID and optional, consented attachment.
12. Requests to correct, export, or delete account data.

### Admins inspect or manage with role-based limits

13. Search and copy an opaque user ID.
14. Sort by user ID, account creation, or last activity.
15. Filter by status, workspace, role, and verification.
16. Account creation and email-verification timeline.
17. Access status and the recorded reason for a change.
18. Workspace and membership summary.
19. Admin role, scope, MFA enrollment, and current step-up status—never factors or recovery codes.
20. Masked alternate email and audited reveal for authorized security case work.
21. Session device class, creation, last activity, expiry, and revocation state.
22. Recent failed-login and risk-event summaries.
23. Encrypted raw IP evidence for flagged incidents only.
24. Coarse IP-derived country or region for those incidents.
25. VPN/proxy risk flag, confidence, and source; “unknown” when unavailable.
26. Abuse and security incident status and timeline.
27. Account access, role-change, and administrator audit history.
28. Credit balance and auditable credit ledger.
29. Payment and subscription status without card or payment credentials.
30. Support-ticket status and relevant conversation history.
31. Writer publication/moderation status without automatically opening drafts.
32. Study-workspace counts and recent activity without displaying private lesson content.
33. User consent versions and timestamps.
34. Account correction, export, and deletion request status.
35. Admin access to sensitive account records, itself recorded in the audit trail.
36. Security case owner, reason, evidence scope, and retention deadline.
37. Legal-request registry with requesting authority, case reference, verification notes, and approval state.
38. Two distinct approvers and MFA verification timestamps for each disclosure.
39. Field-scoped export with a checksum and recorded download.
40. Expiry and legal-hold history for retained evidence.
41. Provider and background-queue health summaries.
42. Saved admin filters or queues for common support and security work.
43. Alerts for unusual administrator activity or repeated MFA failures.
44. Responsive account cards and accessible, keyboard-operable navigation on phones.
