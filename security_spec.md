# Security Specification — BLACK DEER Storefront

## 1. Data Invariants
1. **Product Catalog & Inventory Integrity**: `/products/{productId}` stores non-PII hoodie catalog items. Public visitors may only read (`get` and `list` filtered by `active == true`) active products; hidden (`active == false`) products and all `create`, `update`, and `delete` operations are restricted strictly to verified store admins (`isAdmin()`).
2. **PII Isolation on Orders**: `/orders/{orderDocId}` contains customer PII (`customerName`, `phone`, `address`, `governorate`). Unauthenticated shoppers may only `create` a new order booking with `status == 'Pending Confirmation'`; they may never `get`, `list`, `update`, or `delete` any order document.
3. **Admin-Only Fulfillment & Reads**: Only the verified store admin (`moheya309@gmail.com` with `email_verified == true` or an entry in `/admins/{uid}`) may read, list, update status on, or delete orders.
4. **Cart, Payment Method & Price Integrity**: On order creation, `paymentMethod` must belong to the allowed enum (`Cash on Delivery (COD)`, `InstaPay / Bank Transfer`, `Mobile Wallet`), `items` must be a non-empty bounded list (`1..20`) with validated item schema, `totalQuantity` must be `1..50`, `subtotalAmount` must be `>= 100`, `shippingFee` must be `0..500`, and `totalAmount` must equal `subtotalAmount + shippingFee`.
5. **Temporal Integrity**: `createdAt` and `updatedAt` must equal `request.time` on creation; `createdAt` is immutable on update while `updatedAt == request.time`.
6. **Shipping Config Protection**: `/settings/shipping` is publicly readable (`get` only, never `list`) and only writable by verified store admins.
7. **Admin Allowlist Lockdown**: `/admins/{adminUid}` cannot be written from client SDKs, preventing self-assigned privilege escalation.

## 2. The "Dirty Dozen" Attack Payloads
1. **Ghost Field Injection**: Creating `/orders/{id}` or `/products/{id}` with an extra unallowed field (`isPaid: true`) -> MUST fail (`hasOnly`).
2. **Status Shortcutting on Create**: Creating `/orders/{id}` with `status: "Delivered"` -> MUST fail (`status == 'Pending Confirmation'`).
3. **Price Tampering**: Creating `/orders/{id}` with `totalAmount: 1` when `subtotalAmount: 2700, shippingFee: 0` -> MUST fail.
4. **Invalid Egyptian Phone**: Creating `/orders/{id}` with `phone: "12345"` -> MUST fail regex check.
5. **Unverified Admin Email Spoof**: Reading `/orders` or writing `/products` with `email: "moheya309@gmail.com"` and `email_verified: false` -> MUST fail.
6. **Public Order List Scraping**: Listing `/orders` as an unauthenticated user or non-admin signed-in user -> MUST fail.
7. **Non-Admin Product Mutation / Hidden Product Scraping**: Creating/updating/deleting `/products/{id}` or reading `active: false` products as an unauthenticated or non-admin user -> MUST fail.
8. **1MB ID Poisoning**: Creating `/orders/` or `/products/` with a 500-character document ID -> MUST fail `isValidId`.
9. **Immutable Field Mutation**: Admin updating `totalAmount` or `paymentMethod` on an order -> MUST fail (`affectedKeys().hasOnly(['status', 'updatedAt'])`).
10. **Client Timestamp Spoofing**: Creating `/orders/{id}` or `/products/{id}` with a backdated `createdAt` -> MUST fail (`createdAt == request.time`).
11. **Non-Admin Settings Tampering**: Non-admin user updating `/settings/shipping` to `flatShippingFeeEgp: 0` -> MUST fail.
12. **Self-Assigned Admin Escalation**: Signed-in non-admin user creating `/admins/{uid}` with `role: "admin"` -> MUST fail.
