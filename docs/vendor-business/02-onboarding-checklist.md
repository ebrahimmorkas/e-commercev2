# Client Onboarding Checklist

Use one copy per client. Tick each step and keep the finished checklist with the client's records.

**Client:** [name]  **Domain:** [domain]  **Vendor ID:** [after step 4]
**Started:** [date]  **Go-live target:** [date]  **Owner:** [who is responsible]

> Never send passwords, API keys or gateway secrets over chat or email in plain text. Use a password manager's share feature or a one-time secure link.

---

## A. Before any work starts
- [ ] Quote accepted and signed
- [ ] Master Service Agreement signed
- [ ] Service Level Agreement signed
- [ ] Data Processing Agreement signed
- [ ] Acceptable Use Policy signed
- [ ] Setup payment received
- [ ] Checked what the client plans to sell against the Acceptable Use Policy and the payment gateway's prohibited list

## B. Collect from the client
- [ ] Legal business name, address, registration number
- [ ] Tax registration (GST / VAT TRN) if applicable
- [ ] Logo, brand colours
- [ ] Contact email, phone, WhatsApp, social links
- [ ] Policies: privacy, terms, returns and refunds, shipping, cancellation (client approves the wording, we can supply a template)
- [ ] Products: data in our import template, plus images
- [ ] Categories and brands
- [ ] Shipping rules and courier details
- [ ] Bank details (for bank transfer) / GPay number (if used)
- [ ] Which modules they bought (matches the quote)

## C. Domain and hosting
- [ ] Client bought the domain **in their own name** (or we guide them)
- [ ] DNS access or instructions received
- [ ] Domain points to our server
- [ ] SSL certificate active (https works)
- [ ] The vendor's `domain` matches the exact hostname customers use (no `www` mismatch)

## D. Create the vendor in the platform
Run from `backend/`. The seed scripts currently hardcode a vendor, so check each script's header and edit it for the new client before running.

- [ ] `node seeds/seedVendor.js` (domain + email)
- [ ] `node seeds/seedWebsiteMaster.js` (only if the platform-wide record does not exist yet)
- [ ] `node seeds/seedCompanyMaster.js` (set the feature flags and limits to match the quote)
- [ ] `node seeds/seedUser.js` (the client's admin login; set a temporary password they change at first login)
- [ ] `node seeds/seedModuleMaster.js`, then `node seeds/backfillAssignedModules.js` (modules available to the vendor)
- [ ] Module assignments reviewed: only what the client bought is on
- [ ] Both feature switches checked per module: the platform-wide one (WebsiteMaster) and the vendor's one (CompanyMaster)
- [ ] Backend restarted (no hot reload) and Redis cache cleared for the vendor

## E. Payments and providers (client-owned accounts)
- [ ] Client opened their own payment gateway account and finished the gateway's KYC
- [ ] Gateway credentials entered with `node scripts/manageVendorPaymentGatewayCredentials.js`
- [ ] Test payment done in the gateway's **test mode**
- [ ] Image storage set up (client's account, or ours with an agreed allowance) with `scripts/manageVendorStorageCredentials.js`
- [ ] Email provider set up and a test email received
- [ ] Cash on delivery / bank transfer settings checked

## F. Configure the store
- [ ] Company Settings: name, logo, contact details, social links
- [ ] Policies added and the display mode chosen (page or popup)
- [ ] Tax registration, invoice prefix and declaration filled in
- [ ] Currency, store country, tax rules, shipping rules
- [ ] Categories, brands, products imported and checked
- [ ] Banners, announcements, footer content
- [ ] Order steps, emails and invoice PDF reviewed

## G. Test before go-live
- [ ] Browse, search, add to cart as a guest
- [ ] Register, log in, log out, forgot password
- [ ] Place an order by each payment method that is switched on
- [ ] Invoice PDF is correct (name, address, tax number, totals)
- [ ] Order emails received
- [ ] Admin: change order status, add a product, edit a policy
- [ ] **Data isolation:** log in as this client's admin and confirm no other client's data appears anywhere
- [ ] Mobile and desktop checked
- [ ] Client tested and signed off in writing

## H. Go live
- [ ] Switch payment gateway from test mode to live keys
- [ ] One small real payment, then refund it
- [ ] Remove test orders and test accounts
- [ ] Backup taken immediately before launch
- [ ] Client's admin login handed over, temporary password changed
- [ ] Training session done, notes sent
- [ ] Support contact and response times confirmed in writing
- [ ] Go-live date and sign-off recorded

## I. After launch
- [ ] Check in after 1 week and 1 month
- [ ] Added to the monitoring and backup list
- [ ] Added to the monthly invoicing list
- [ ] Renewal date diarised

---

## Offboarding (when a client leaves)
- [ ] Written termination notice received
- [ ] Final invoice paid
- [ ] Data export sent (products, customers, orders, invoices) in Excel/CSV
- [ ] Client confirms receipt
- [ ] Store taken offline on the agreed date
- [ ] Gateway, storage and email keys removed from our systems
- [ ] Data deleted after the agreed period (usually 30-90 days), and deletion confirmed in writing
- [ ] Domain stays with the client. DNS is theirs to repoint.
