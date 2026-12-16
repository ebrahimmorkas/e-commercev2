# Razorpay

Each vendor connects **their own** Razorpay account. Customers pay on
Razorpay's hosted page (cards, UPI, netbanking, wallets, and international
cards when the vendor's Razorpay account has international payments on), and
the money lands in that vendor's own bank account. There is no platform
account and no Route/split logic. Read `payment-gateways.md` first for the
general architecture; this file covers what is specific to Razorpay, and
everything the frontend needs.

Integration style: **Payment Links** through the official `razorpay` npm
package (`services/providers/payment/razorpayProvider.js`). The backend
creates a link, the browser is redirected to it, and Razorpay sends the
customer back to the store. This is the same redirect flow as PayTabs and
Stripe, so no Razorpay script runs in the frontend.

## Turning it on for a vendor (platform owner)

1. `WebsiteMaster.isPaymentGatewayFeatureOn = true` (site-wide switch).
2. `CompanyMaster.isPaymentGatewayFeatureOn = true` and
   `CompanyMaster.paymentGateway = 'razorpay'` for that vendor (or
   `WebsiteMaster.mainPaymentGateway = 'razorpay'` for every vendor).
3. Invalidate the vendor's cached masters (Redis keys in `utils/redisKeys.js`)
   if Redis is on.

That's all the platform owner does. The vendor enters their own keys from now
on. `scripts/manageVendorPaymentGatewayCredentials.js set ... razorpay` is
refused on purpose, but `deactivate` / `activate` / `view` still work, e.g. to
switch a vendor off.

## Vendor setup (Company Settings > Payment & Bank > Razorpay)

The section only appears when steps 1 and 2 above are done. The vendor:

1. Razorpay Dashboard > **Account & Settings > API Keys**: generate a key, then
   copy the **Key ID** (`rzp_test_...` / `rzp_live_...`) and the **Key Secret**.
2. Razorpay Dashboard > **Account & Settings > Webhooks > Add New Webhook**:
   - URL: `https://<vendor-domain>/api/payments/callback/razorpay` (the page
     shows it, with a Copy button)
   - Secret: any string the vendor chooses (at least 8 characters, no spaces)
   - Events: `payment_link.paid`, `payment_link.expired`,
     `payment_link.cancelled`, `refund.processed`, `refund.failed`
3. Paste the Key ID, Key Secret and webhook secret, then click **Check and save**.

On save the backend makes one read-only call to Razorpay with the keys
(`payments.all({ count: 1 })`). Only if Razorpay accepts them are they saved,
encrypted with `CREDENTIALS_ENCRYPTION_KEY`, and set **live at once**
(`isActive: true`). Secrets are never returned. Test and live mode have
separate keys **and separate webhooks**, so the vendor must add the webhook
again in live mode.

**Account requirements on Razorpay's side.** Payment Links must be enabled
(they are by default). To accept non-INR orders, the vendor's account needs
international payments enabled. Otherwise Razorpay refuses to create the link
and the customer sees "Unable to initiate payment".

## Payment flow

```
Checkout: place order (POST /api/orders/place-order)
  -> customer picked "Pay online now"
  -> POST /api/payments/:orderId/initiate       -> { redirectUrl }
  -> window.location.assign(redirectUrl)        (Razorpay page)
  -> Razorpay redirects to
     https://<vendor-domain>/checkout/payment-result?orderId=<encoded id>&razorpay_...
  -> page polls GET /api/payments/:orderId/status until PAID / FAILED
Meanwhile Razorpay POSTs payment_link.paid to /api/payments/callback/razorpay
```

- **Webhook security.** Every Razorpay webhook must carry a valid
  `X-Razorpay-Signature`: an HMAC-SHA256 of the exact raw body with the
  vendor's webhook secret. `server.js` keeps the raw bytes (`req.rawBody`)
  only for `/api/payments/callback/*`. A bad signature gets a 401 and changes
  nothing. Even with a valid signature, the payload is never trusted: the
  Payment Link is fetched from Razorpay, and the paid amount and currency must
  match the transaction at the currency's precision.
- **Webhook is optional for payments.** `GET /status` checks the open
  attempt with Razorpay itself, so a store whose webhook isn't set up yet
  still records payments, as soon as the customer lands on the result page.
  Refund status updates (`refund.processed` / `refund.failed`) do need the
  webhook.
- **Idempotent.** An attempt leaves `INITIATED` exactly once (atomic claim),
  so a webhook and a status check racing each other, or redelivered
  webhooks, apply the result once only. Events the app doesn't use get a 200
  ("Event ignored"), so Razorpay never retries them or disables the webhook.
- **One open link per order.** Starting a new attempt first checks the
  previous open link: if it was paid after all, that payment is recorded and
  the new attempt is refused (409 "already paid"). Otherwise the old link is
  cancelled. Links expire after 30 minutes
  (`RAZORPAY_PAYMENT_LINK_EXPIRY_MINUTES`).
- **A link never outlives its amount.** Cancelling or rejecting an order
  cancels its open link. Changing the total (shipping price, added or edited
  products), or the customer switching to Cash on Delivery or QR / bank
  transfer, or the admin choosing Payment at Delivery, cancels it first;
  so does a step move (admin or delivery agent) that marks the order paid by
  hand; the change is refused with 409 if the customer
  has just paid, or 502 if Razorpay can't cancel the link right now. The same
  applies to Stripe. PayTabs pages can't be cancelled, so a payment arriving
  after such a change is recorded and a warning is logged.
- **Amounts** go to Razorpay in the currency's smallest unit using the
  order's own `currencyDecimalPlaces` (INR paise; 3-decimal currencies like
  KWD; 0-decimal ones like JPY).
- `Order.payment.transactionId` holds the Razorpay **payment id** (`pay_...`),
  which refunds are made against.
- Razorpay's own SMS/email of the link is off, because the store sends its
  own order emails. The customer's name, email and phone pre-fill the
  Razorpay page.

## Security hardening

- **One start at a time.** `initiate` takes an atomic per-order lock
  (`Order.payment.initiateLockUntil`, `PAYMENT_INITIATE_LOCK_MS`). A second
  start (double click, second tab) gets 409. A start never writes off another
  start's attempt that is still being created, and is refused (502) while an
  earlier link couldn't be cancelled - so an order never has two payable links.
- **Atomic order updates.** An order takes a payment only while it isn't paid
  (`findOneAndUpdate` on `payment.status`); a second payment verified at the
  same moment becomes a DUPLICATE alert. Failed attempts never overwrite a paid
  status. COD / bank transfer selection is atomic the same way.
- **Only captured payments count.** A link reported `paid` without a captured
  payment is left open and checked again later.
- **Test keys on the live server** (`NODE_ENV=production`): refused on save,
  hidden at checkout, refused on `initiate`.
- **Webhook event ids** (`X-Razorpay-Event-Id`) are stored
  (`PaymentWebhookEvent`, 30 days) after successful processing; a redelivery is
  answered 200 without processing. Refund webhooks claim the status change
  atomically, so a failed refund is taken off the order once.
- **Rate limits** (`middlewares/rateLimiters.js`): initiate 10 / 10 min, status
  40 / min, other customer routes 30 / min (per customer); admin 30 / min (per
  admin); webhook 300 / min (per vendor + IP).
- **Checkout** only charges for this vendor's Active products, variants and sizes.

## Background upkeep and alerts

- `services/paymentMaintenanceService.js` runs every 5 minutes. It asks
  Razorpay / Stripe about pages still open here, so a payment is recorded even
  without a webhook or a returning customer.
- With `UNPAID_ONLINE_ORDER_EXPIRY_MINUTES` set, it also cancels unpaid online
  orders older than that (still on their first step, placed by the customer).
- A payment that doesn't fit its order (paid twice, cancelled order, different
  amount) is shown on the admin order view and emailed to the vendor's admin
  email. An extra payment is refunded from there.
- A refund that fails after being accepted can be sent again from the order view.
- Admin API: `POST /api/payments/admin/refunds/:refundId/retry` and
  `POST /api/payments/admin/extra-payments/:transactionId/refund`.

## Refunds (Razorpay, Stripe and PayTabs)

`services/paymentRefundService.js`. For an order paid through a gateway, the
money goes back through the same gateway, on the vendor's account:

| Admin action | Amount refunded |
|---|---|
| Order step **Mark as Refunded** (rejected/cancelled order) | everything still refundable |
| Return **Mark Refunded** | the return's `totalRefundAmount`, capped at what's still refundable |
| Exchange **Mark Completed** with `totalPriceDifference < 0` | the difference owed to the customer |

- The gateway is called **before** the order/return/exchange changes. If it
  refuses, nothing changes and the admin sees the gateway's reason (HTTP
  502, e.g. "Razorpay refused the refund: ...").
- Cash on Delivery and QR / bank transfer orders are refunded by hand, as
  before. Nothing is called.
- `Order.payment.refundedAmount` adds up the gateway refunds, and
  `payment.status` becomes `PARTIALLY_REFUNDED` or `REFUNDED`. The order's
  Refund step is now also offered when the payment is `PARTIALLY_REFUNDED`.
- One `PaymentRefund` document per refund, unique by an idempotency key
  (`source:sourceId:paymentId`). A double click, or a crash between the
  gateway call and the save, never refunds twice. A `FAILED` refund can be
  retried. A refund whose answer was lost is looked up on Razorpay by its
  receipt, or replayed with the same `Idempotency-Key` on Stripe. On PayTabs
  the admin is asked to check the dashboard.
- Razorpay refunds start as `PENDING` ("normal" speed, 5-7 working days) and
  become `PROCESSED` / `FAILED` through the `refund.*` webhooks. A refund that
  fails after being accepted is taken back off the order, and a warning is
  logged.
- Admin can see an order's refunds: `GET /api/payments/admin/orders/:orderId/refunds`.
- If the vendor removes their Razorpay account, orders already paid through it
  can't be refunded automatically until the account is added again. The
  remove dialog says so.

## API (everything the frontend needs)

All responses use the usual `{ success, message, data }` shape. Ids are
`common.encodeId`-encoded.

### Admin: Company Settings (`authenticate` + `authorize('admin')` + `COMPANY_SETTINGS` module)

| Method | Path | Body | `data` |
|---|---|---|---|
| GET | `/api/company-settings/razorpay-account` | none | `{ isAvailable, account, webhookUrl }` |
| PUT | `/api/company-settings/razorpay-account` | `{ keyId, keySecret?, webhookSecret? }` | same as GET |
| DELETE | `/api/company-settings/razorpay-account` | none | same as GET (`account: null`) |

- `isAvailable: false` means the store isn't given Razorpay. Hide the section.
  GET still answers 200; PUT/DELETE answer 403.
- `account`: `null`, or `{ keyId, mode: 'test'|'live', hasKeySecret, hasWebhookSecret, isActive, verifiedAt }`.
- PUT validation (Joi, `saveRazorpayAccountSchema`): `keyId` is required and
  must match `^rzp_(test|live)_[A-Za-z0-9]{8,40}$`. `keySecret` must match
  `^[A-Za-z0-9]{16,64}$`. `webhookSecret` must be 8-256 characters with no
  whitespace. Empty secrets keep the saved ones, but a changed `keyId` needs
  its `keySecret`, and a webhook secret is required the first time. Razorpay
  rejecting the keys gives a 400 with a readable message.

### Admin: orders

| Method | Path | `data` |
|---|---|---|
| GET | `/api/payments/admin/orders/:orderId/refunds` | `{ refunds: [{ _id, source: 'ORDER'\|'RETURN'\|'EXCHANGE', sourceId, gateway, gatewayRefundRef, amount, currencyCode, refundStatus: 'INITIATED'\|'PENDING'\|'PROCESSED'\|'FAILED', failureReason, note, attempts, processedAt, createdAt }] }` |

The existing endpoints for step change, return refunded and exchange completed
are unchanged. Their success `message` now ends with the gateway's word (e.g.
"Order marked as refunded. Refund sent to Razorpay - the money usually reaches
the customer in 5-7 working days."). A gateway refusal is a 502 with the
reason in `message`.

### Storefront (customer: `authenticate` + `authorize('user')`)

| Method | Path | `data` |
|---|---|---|
| GET | `/api/payments/options` | adds `gateway: { key: 'razorpay', name: 'Razorpay' } \| null` next to `cod` / `online` |
| POST | `/api/payments/:orderId/initiate` | `{ redirectUrl, transactionId }`. Send the browser to `redirectUrl` |
| GET | `/api/payments/:orderId/status` | `{ payment, orderNumber, grandTotal, currencyCode, transaction }` |

- `gateway` is non-null only when online payment is granted at both levels,
  the vendor's own "Online Payment at Checkout" switch is on, and the
  vendor's keys are saved and active. Placing an order now also succeeds when
  the gateway is the only way to pay (`checkCustomerCanPay`).
- `initiate` errors: 409 when the order is already paid, refunded, cancelled
  or waiting for a manual shipping price; 403 when online payment is off; 500
  when the store has no active keys; 502 when Razorpay refused to create the
  link.
- `status`: `payment.status` is `PENDING` / `PAID` / `FAILED` /
  `PARTIALLY_REFUNDED` / `REFUNDED`. `transaction.transactionStatus` is
  `INITIATED` (still open on Razorpay), `SUCCESS` or `FAILED`, with
  `failureReason` (e.g. "The payment link expired before it was paid."). The
  gateway's raw responses are never sent to the browser.

### Frontend pieces (already built)

- `client/features/orders/api/paymentApi.js`: `initiateOnlinePayment`, `getPaymentStatus`.
- `PaymentMethodModal`: a "Pay online now" choice when `options.gateway` is set.
- `CheckoutPage`: places the order, then initiates and redirects. If initiating
  fails, the order still exists: a toast is shown and the customer is taken to
  the order page.
- `PaymentResultPage` at `/checkout/payment-result?orderId=...` (route in
  `client/App.jsx`, sign-in required): polls `status` every 3 s, up to 20
  times. Shows paid / not completed (with **Try again**) / still waiting.
- `OrderDetailPage`: a **Pay with Razorpay** button while the order is unpaid
  (not cancelled, not refunded, shipping price known).
- Admin `RazorpayAccountSection` in the Payment & Bank tab, and
  `GatewayRefunds` in the order detail modal.

## Local development

Razorpay must be able to send the browser back to the store. Set
`PAYMENT_RETURN_ORIGIN=http://localhost:5173` in `backend/.env` (the Vite dev
server). Otherwise the return URL is `https://localhost/...`. Webhooks can't
reach `localhost`, but the result page's status polling records the payment
anyway. Use test keys (`rzp_test_...`) and Razorpay's test cards/UPI ids.

## Tests

- `tests/razorpayProvider.test.js` (no DB): webhook signatures, webhook
  parsing, smallest-unit amounts, key mode, Joi schema.
- `tests/razorpayFlow.integration.test.js` (MongoDB, Razorpay stubbed): signed
  and forged webhooks, amount mismatch, status polling, partial and full
  refunds, idempotent retries, refused and failed-later refunds.

Run with `MONGODB_URI=mongodb://127.0.0.1:27017/<name> npm test`. The
integration test uses its own `<name>-razorpay-test` database and drops it
afterwards.
