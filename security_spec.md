# Security Specification — DIAMOND / Buku Harian Kas

## 1. Data Invariants
1. **Default-Deny Catch-All**: No unlisted Firestore path may ever be read or written.
2. **Public Read-Only Ledger (`main`) & Strict `ledgerAccess` Isolation**: Public visitors may read `/ledgers/main` and `/ledgers/main/sheets/{sheetId}` via direct `get` only (never `list` or non-`main` ledgers). `/ledgerAccess/{uid}` remains strictly private to the owning UID or verified admins.
3. **Admin-Only Writes & Verified Email**: Only verified admins (`email_verified == true` and either bootstrapped admin or active `role == 'admin'` in `ledgerAccess`) may create, update, or delete ledger sheets, ledger configuration, or access entries.
4. **No Self-Privilege Escalation**: A non-admin or `viewer` user can never create, modify, or delete their own `/ledgerAccess/{uid}` document or promote themselves to `admin`.
5. **Relational & Path Integrity**:
   - `/ledgerAccess/{uid}` must have `uid == uid`, `updatedBy == request.auth.uid`, and valid `role` (`admin` | `viewer`).
   - `/ledgers/{ledgerId}` must have `id == ledgerId`, immutable `createdAt`, server-enforced `request.time` timestamps, and `updatedBy == request.auth.uid`.
   - `/ledgers/{ledgerId}/sheets/{sheetId}` cannot exist without parent `/ledgers/{ledgerId}` (`exists` / `existsAfter`), must have `id == sheetId`, `ledgerId == ledgerId`, immutable `createdAt`, valid `YYYY-MM-DD` date, and bounded arrays (`rows.size() <= 300`).
6. **Zero Query Scraping (`allow list: if false`)**: Direct document lookups (`get`) are used for `ledgerAccess/{uid}`, `ledgers/main`, and `ledgers/main/sheets/{sheetId}` via `sheetIndex`, eliminating collection-wide `list` scraping surfaces.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. **Unauthenticated Write**: Anonymous client attempts `update(/ledgers/main)` or `create(/ledgers/main/sheets/sheet-1)` -> Denied.
2. **Unauthenticated `ledgerAccess` or List Read**: Anonymous client attempts `get(/ledgerAccess/uid)` or `list(/ledgers/main/sheets)` -> Denied.
3. **Non-Main Ledger Read by Unauthorized User**: Unauthorized user attempts `get(/ledgers/other-ledger)` -> Denied.
4. **Viewer Privilege Escalation (Self-Admin Write)**: User with `role: 'viewer'` attempts `update(/ledgerAccess/{uid})` setting `role: 'admin'` -> Denied.
5. **Viewer Ledger Mutation**: User with `role: 'viewer'` attempts `update(/ledgers/main/sheets/sheet-1)` to change `bayar` -> Denied.
6. **Email Spoofing Attack**: User with `email: 'logro620@gmail.com'` and `email_verified: false` attempts `create(/ledgers/main)` or `update(/ledgers/main)` -> Denied.
7. **Unverified Admin Write**: User in `ledgerAccess` with `role: 'admin'` but `email_verified: false` attempts `create` or `update` on `/ledgers/main/sheets/sheet-1` -> Denied.
8. **Shadow / Ghost Field Injection**: Verified admin attempts `update(/ledgers/main/sheets/sheet-1)` adding undeclared `isHacked: true` -> Denied (`hasOnly` & `affectedKeys().hasOnly`).
9. **Path Variable ID Poisoning**: Verified admin attempts `create(/ledgers/main/sheets/../../../bad$id)` or 500-char ID -> Denied (`isValidId`).
10. **Client-Spoofed Timestamp / Identity**: Verified admin attempts `create(/ledgers/main/sheets/sheet-2)` with backdated `createdAt` or spoofed `updatedBy != request.auth.uid` -> Denied (`request.time` & `updatedBy == request.auth.uid`).
11. **Immortal Field Tampering**: Verified admin attempts `update(/ledgers/main/sheets/sheet-1)` modifying `createdAt` or `ledgerId` -> Denied.
12. **Orphaned Subcollection Write / Oversized Array**: Verified admin attempts `create(/ledgers/nonexistent/sheets/sheet-1)` without parent ledger OR sends `rows` array > 300 items -> Denied.
13. **Oversized GPS Trail / Invalid Coordinates / Immutable Keys**: Visitor attempts `create(/gpsPresence/main__row-1)` with > 150 trail points, invalid `lat: 999`, shadow key, or tries to mutate immutable `ledgerKey`/`rowNo`/`createdAt` on update -> Denied (`isValidGpsPresence`).

