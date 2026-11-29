# Security Specification — DIAMOND / Buku Harian Kas

## 1. Data Invariants
1. **Default-Deny Catch-All**: No unauthenticated or unlisted Firestore path may ever be read or written.
2. **Strict `ledgerAccess` Authorization**: Only users with an active record in `/ledgerAccess/{uid}` (`role` in `['admin', 'viewer']`) or the verified bootstrapped admin (`logro620@gmail.com` with `email_verified == true`) may read ledger documents.
3. **Admin-Only Writes & Verified Email**: Only verified admins (`email_verified == true` and either bootstrapped admin or active `role == 'admin'` in `ledgerAccess`) may create, update, or delete ledger sheets, ledger configuration, or access entries.
4. **No Self-Privilege Escalation**: A non-admin or `viewer` user can never create, modify, or delete their own `/ledgerAccess/{uid}` document or promote themselves to `admin`.
5. **Relational & Path Integrity**:
   - `/ledgerAccess/{uid}` must have `uid == uid`, `updatedBy == request.auth.uid`, and valid `role` (`admin` | `viewer`).
   - `/ledgers/{ledgerId}` must have `id == ledgerId`, immutable `createdAt`, server-enforced `request.time` timestamps, and `updatedBy == request.auth.uid`.
   - `/ledgers/{ledgerId}/sheets/{sheetId}` cannot exist without parent `/ledgers/{ledgerId}` (`exists` / `existsAfter`), must have `id == sheetId`, `ledgerId == ledgerId`, immutable `createdAt`, valid `YYYY-MM-DD` date, and bounded arrays (`rows.size() <= 300`).
6. **Zero Query Scraping (`allow list: if false`)**: Direct document lookups (`get`) are used for `ledgerAccess/{uid}`, `ledgers/main`, and `ledgers/main/sheets/{sheetId}` via `sheetIndex`, eliminating collection-wide `list` scraping surfaces.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. **Unauthenticated Read**: Anonymous client attempts `get(/ledgers/main)` or `get(/ledgers/main/sheets/sheet-1)` -> Denied.
2. **Unauthorized Signed-In Read**: Signed-in user NOT present in `/ledgerAccess/{uid}` attempts `get(/ledgers/main)` -> Denied.
3. **Revoked User Read**: Signed-in user with `/ledgerAccess/{uid}` having `active: false` attempts `get(/ledgers/main)` -> Denied.
4. **Viewer Privilege Escalation (Self-Admin Write)**: User with `role: 'viewer'` attempts `update(/ledgerAccess/{uid})` setting `role: 'admin'` -> Denied.
5. **Viewer Ledger Mutation**: User with `role: 'viewer'` attempts `update(/ledgers/main/sheets/sheet-1)` to change `bayar` -> Denied.
6. **Email Spoofing Attack**: User with `email: 'logro620@gmail.com'` and `email_verified: false` attempts `get(/ledgers/main)` or `create(/ledgers/main)` -> Denied.
7. **Unverified Admin Write**: User in `ledgerAccess` with `role: 'admin'` but `email_verified: false` attempts `create` or `update` on `/ledgers/main/sheets/sheet-1` -> Denied.
8. **Shadow / Ghost Field Injection**: Verified admin attempts `update(/ledgers/main/sheets/sheet-1)` adding undeclared `isHacked: true` -> Denied (`hasOnly` & `affectedKeys().hasOnly`).
9. **Path Variable ID Poisoning**: Verified admin attempts `create(/ledgers/main/sheets/../../../bad$id)` or 500-char ID -> Denied (`isValidId`).
10. **Client-Spoofed Timestamp / Identity**: Verified admin attempts `create(/ledgers/main/sheets/sheet-2)` with backdated `createdAt` or spoofed `updatedBy != request.auth.uid` -> Denied (`request.time` & `updatedBy == request.auth.uid`).
11. **Immortal Field Tampering**: Verified admin attempts `update(/ledgers/main/sheets/sheet-1)` modifying `createdAt` or `ledgerId` -> Denied.
12. **Orphaned Subcollection Write / Oversized Array**: Verified admin attempts `create(/ledgers/nonexistent/sheets/sheet-1)` without parent ledger OR sends `rows` array > 300 items -> Denied.
