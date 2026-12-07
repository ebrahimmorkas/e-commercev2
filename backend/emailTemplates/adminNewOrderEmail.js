/*
|--------------------------------------------------------------------------
| NEW ORDER EMAIL (to the vendor's admin)
|--------------------------------------------------------------------------
| The built-in email a vendor's admin gets when a customer places an order
| on the storefront. Sent through the platform's email account (not the
| vendor's) and never counted in the vendor's email limits - see
| services/adminNewOrderEmailService.js. Edit the text / HTML below to change
| the email - nothing else needs to be touched. Restart the backend after
| editing.
|
| Placeholders available in SUBJECT, HTML and TEXT:
|   {{companyName}}     - the store's name (Company Settings > General)
|   {{adminName}}       - the admin's name (Company Settings > General)
|   {{orderNumber}}     {{orderDate}} (date and time, UTC)
|   {{customerName}}    {{customerEmail}}    {{customerPhone}}
|   {{itemCount}}       - how many lines the order has
|   {{rows}}            - one ROW_HTML (in HTML) / ROW_TEXT (in TEXT) per order line
|   {{subtotal}}  {{discount}}  {{freeCash}}  {{tax}}  {{shipping}}
|   {{additionalCharges}}  {{grandTotal}}     - already formatted with the currency
|   {{paymentMethod}}   {{paymentStatus}}
|   {{shippingAddress}} {{billingAddress}}
|
| Placeholders available in ROW_HTML and ROW_TEXT (one order line):
|   {{productName}}  {{variantName}}  {{sizeName}}  {{sku}}
|   {{quantity}}  {{unitPrice}}  {{lineAmount}}
|
| A placeholder that is misspelled is left in the email as-is, so a typo is
| easy to spot.
*/

const SUBJECT = 'New order {{orderNumber}} received - {{grandTotal}}';

const HTML = `
<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2937;line-height:1.5">
  <p>Hello {{adminName}},</p>
  <p>You have received a new order on <strong>{{companyName}}</strong>.</p>

  <table cellpadding="6" cellspacing="0" style="border-collapse:collapse;max-width:720px;margin-bottom:16px">
    <tr><td style="color:#6b7280">Order number</td><td><strong>{{orderNumber}}</strong></td></tr>
    <tr><td style="color:#6b7280">Placed on</td><td>{{orderDate}}</td></tr>
    <tr><td style="color:#6b7280">Customer</td><td>{{customerName}}</td></tr>
    <tr><td style="color:#6b7280">Email</td><td>{{customerEmail}}</td></tr>
    <tr><td style="color:#6b7280">Phone</td><td>{{customerPhone}}</td></tr>
    <tr><td style="color:#6b7280">Payment</td><td>{{paymentMethod}} - {{paymentStatus}}</td></tr>
  </table>

  <table cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:720px;border:1px solid #e5e7eb">
    <thead>
      <tr style="background:#f3f4f6;text-align:left">
        <th style="border:1px solid #e5e7eb">Product</th>
        <th style="border:1px solid #e5e7eb">Variant</th>
        <th style="border:1px solid #e5e7eb">Size</th>
        <th style="border:1px solid #e5e7eb">SKU</th>
        <th style="border:1px solid #e5e7eb;text-align:right">Qty</th>
        <th style="border:1px solid #e5e7eb;text-align:right">Unit price</th>
        <th style="border:1px solid #e5e7eb;text-align:right">Amount</th>
      </tr>
    </thead>
    <tbody>
      {{rows}}
    </tbody>
  </table>

  <table cellpadding="4" cellspacing="0" style="border-collapse:collapse;max-width:720px;margin-top:12px">
    <tr><td style="color:#6b7280">Subtotal</td><td style="text-align:right">{{subtotal}}</td></tr>
    <tr><td style="color:#6b7280">Discount</td><td style="text-align:right">{{discount}}</td></tr>
    <tr><td style="color:#6b7280">Free cash used</td><td style="text-align:right">{{freeCash}}</td></tr>
    <tr><td style="color:#6b7280">Tax</td><td style="text-align:right">{{tax}}</td></tr>
    <tr><td style="color:#6b7280">Shipping</td><td style="text-align:right">{{shipping}}</td></tr>
    <tr><td style="color:#6b7280">Additional charges</td><td style="text-align:right">{{additionalCharges}}</td></tr>
    <tr><td><strong>Grand total</strong></td><td style="text-align:right"><strong>{{grandTotal}}</strong></td></tr>
  </table>

  <p style="margin-bottom:4px"><strong>Shipping address</strong></p>
  <p style="margin-top:0">{{shippingAddress}}</p>
  <p style="margin-bottom:4px"><strong>Billing address</strong></p>
  <p style="margin-top:0">{{billingAddress}}</p>

  <p>You can view and process this order from the Orders section of your admin panel.</p>
  <p style="color:#6b7280;font-size:12px">
    This is an automatic notification sent for every new order placed on your store.
  </p>
</div>
`;

const ROW_HTML = `
<tr>
  <td style="border:1px solid #e5e7eb">{{productName}}</td>
  <td style="border:1px solid #e5e7eb">{{variantName}}</td>
  <td style="border:1px solid #e5e7eb">{{sizeName}}</td>
  <td style="border:1px solid #e5e7eb">{{sku}}</td>
  <td style="border:1px solid #e5e7eb;text-align:right">{{quantity}}</td>
  <td style="border:1px solid #e5e7eb;text-align:right">{{unitPrice}}</td>
  <td style="border:1px solid #e5e7eb;text-align:right">{{lineAmount}}</td>
</tr>
`;

// Plain-text version of the same email (shown by email apps that don't display HTML).
const TEXT = `Hello {{adminName}},

You have received a new order on {{companyName}}.

Order number: {{orderNumber}}
Placed on: {{orderDate}}
Customer: {{customerName}}
Email: {{customerEmail}}
Phone: {{customerPhone}}
Payment: {{paymentMethod}} - {{paymentStatus}}

Items ({{itemCount}}):
{{rows}}

Subtotal: {{subtotal}}
Discount: {{discount}}
Free cash used: {{freeCash}}
Tax: {{tax}}
Shipping: {{shipping}}
Additional charges: {{additionalCharges}}
Grand total: {{grandTotal}}

Shipping address: {{shippingAddress}}
Billing address: {{billingAddress}}

You can view and process this order from the Orders section of your admin panel.

This is an automatic notification sent for every new order placed on your store.`;

const ROW_TEXT = '- {{productName}} / {{variantName}} / {{sizeName}} (SKU {{sku}}): {{quantity}} x {{unitPrice}} = {{lineAmount}}';

module.exports = {
    SUBJECT,
    HTML,
    ROW_HTML,
    TEXT,
    ROW_TEXT
};
