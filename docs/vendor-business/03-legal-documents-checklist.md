# Legal & Documentation Checklist

> This is a planning checklist, not legal advice. Take it to a lawyer who knows software and e-commerce contracts in **your** country (and the countries your clients and their customers are in). Ask them to draft or review every document below.

## The principle behind all of it
You provide a **hosted platform (software as a service)**. Each client is the **merchant**. They own their products, orders, customers, refunds and taxes. You do not sell the clients' goods and you do not hold customer money (each client uses their own payment gateway account). Every document should be consistent with this.

---

## 1. Between you and your co-developer (do this first)
A written **partnership / co-founder agreement** covering:
- [ ] Who owns the code and the brand, and each person's percentage
- [ ] Roles and who decides what
- [ ] Revenue and cost sharing, and how and when payouts are made
- [ ] Who signs client contracts and which bank account receives money
- [ ] What happens if one of you leaves, stops contributing, or dies (buy-out, code rights)
- [ ] Confidentiality and non-compete / non-solicit terms
- [ ] How disputes are settled
- [ ] Whether work you each did before the project belongs to the project
- [ ] Whether to form a company (limited liability) rather than trade as individuals, so personal assets are protected

## 2. Documents for every client

| # | Document | Main points to cover | Signed? |
|---|---|---|---|
| 1 | **Quote / proposal** | Scope, modules, prices, exclusions, validity (see `01-quote-template.md`) | |
| 2 | **Master Service Agreement (SaaS terms)** | Services; fees and late payment; term and renewal; IP stays with you, client gets a right to use; no source code; confidentiality; **liability cap** (commonly fees paid in the last 12 months); client indemnifies you for their products and content; suspension and termination; governing law and where disputes are heard | |
| 3 | **Service Level Agreement** | Support hours and response times; maintenance windows; backup frequency and retention; **no promise of 100% uptime**; what is not covered | |
| 4 | **Data Processing Agreement** | Client is the data controller and you are the processor; what data and why; where it is stored; security measures; sub-processors (hosting, Cloudinary, email); breach notification time; return or deletion of data at the end | |
| 5 | **Acceptable Use Policy** | Banned goods and behaviour; your right to suspend a store; counterfeit, illegal and restricted goods; consumer-protection compliance is the client's job | |
| 6 | **Statement of Work (custom work)** | One per custom change: scope, price, timeline, acceptance. Prevents free scope creep. | |
| 7 | **NDA** | Only if the client or you need one | |

## 3. Policies the client publishes on their own store
The platform has fields for these in Company Settings. The **client** is responsible for them, but supply a starting template and have them approve it.
- [ ] Privacy policy (matches the privacy laws that apply: India DPDP Act, UAE PDPL, GDPR for EU customers, state laws in the US)
- [ ] Terms and conditions of sale
- [ ] Returns and refunds policy
- [ ] Shipping policy
- [ ] Cancellation policy
- [ ] Cookie notice, if they use analytics or marketing cookies

## 4. Your own public documents
- [ ] Terms of service for your platform
- [ ] Privacy policy for the platform (what you collect from clients and their admins)
- [ ] Sub-processor list (hosting provider, storage, email, payment gateways)

## 5. Records to keep per client
- [ ] Signed contracts and the date each was signed
- [ ] Onboarding checklist, filled in (see `02-onboarding-checklist.md`)
- [ ] Client sign-off before go-live
- [ ] Every change request and who approved it
- [ ] Support log
- [ ] Invoices and payments
- [ ] Incident log: outages and any data issue, with the fix and date
- [ ] Termination notice, data export confirmation, data deletion confirmation

## 6. Things to decide with the lawyer
- [ ] Which country's law governs, and where disputes are heard
- [ ] Liability cap amount, and what is excluded from the cap
- [ ] Whether to offer **source-code escrow**, or a separate paid "full licence" deal, for large clients who insist on the code
- [ ] How long you keep client data after exit
- [ ] Tax on your own fees: GST / VAT registration, invoicing foreign clients, withholding tax
- [ ] Whether data of EU or US customers needs extra steps (standard contractual clauses, a representative, privacy notices)
- [ ] Which insurance to buy (see below)

## 7. Insurance
- [ ] **Professional indemnity** (errors and omissions): covers claims that your software caused a client a loss
- [ ] **Cyber liability**: covers a breach or data leak, including notification costs
- Ask a broker about both. A shared database makes a data-isolation bug your largest exposure.

## 8. Technical measures that back up the paperwork
- [ ] Record each client's acceptance of the MSA and AUP before go-live
- [ ] **Tenant-isolation tests** run on every release (every query must be scoped by vendor)
- [ ] Backups taken, and a restore actually tested
- [ ] `CREDENTIALS_ENCRYPTION_KEY` stored safely and backed up. Losing it makes saved gateway credentials unreadable.
- [ ] Audit log of admin actions and of your own staff's access to client data
- [ ] Separate logins for each developer, with minimum access
- [ ] Encrypted connections everywhere, and secrets kept out of the code and chat
- [ ] A short written **data-breach response plan**: who is told, how fast, and who tells the clients
- [ ] Dependency and licence check (open-source packages, fonts, icons, stock images) so nothing you ship breaks its licence

## 9. Handover summary (what a client gets, and does not)
**Gets:** admin login and training, documentation for running the store, ownership of their domain, gateway account and business data, a data export on request or at exit.
**Does not get:** the platform source code, your server access, other clients' data, or ownership of your platform IP.
