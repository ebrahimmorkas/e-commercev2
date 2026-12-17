/*
|--------------------------------------------------------------------------
| ORDER PLACED EMAIL (to the customer) - platform default template
|--------------------------------------------------------------------------
| Saved into DefaultEmailTemplateMaster (module 'orderPlaced') by
| seeds/seedDefaultEmailTemplateMaster.js and
| scripts/enableOrderPlacedEmailForVendor.js, and sent to customers of every
| vendor who has no "Order Placed" template of their own. Editing this file
| changes nothing until the seed is run again.
|
| Placeholders: see ORDER_PLACED_VARIABLES in constants/emailVariableConstants.js.
*/

const SUBJECT = 'Your order {{orderNumber}} has been placed';

const HTML = `
<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2937;line-height:1.5">
  <p>Hi {{customerName}},</p>
  <p>Thank you for your order. We have received it and will let you know as it moves forward.</p>

  <table cellpadding="6" cellspacing="0" style="border-collapse:collapse;max-width:720px;margin-bottom:16px">
    <tr><td style="color:#6b7280">Order number</td><td><strong>{{orderNumber}}</strong></td></tr>
    <tr><td style="color:#6b7280">Placed on</td><td>{{orderDate}}</td></tr>
    <tr><td style="color:#6b7280">Payment method</td><td>{{paymentMethod}}</td></tr>
    <tr><td style="color:#6b7280">Payment status</td><td>{{paymentStatus}}</td></tr>
  </table>

  {{orderItems}}

  <table cellpadding="4" cellspacing="0" style="border-collapse:collapse;max-width:720px;margin-top:12px">
    <tr><td style="color:#6b7280">Subtotal</td><td style="text-align:right">{{subtotal}}</td></tr>
    <tr><td style="color:#6b7280">Discount</td><td style="text-align:right">{{discount}}</td></tr>
    <tr><td style="color:#6b7280">Free Cash used</td><td style="text-align:right">{{freeCash}}</td></tr>
    <tr><td style="color:#6b7280">Tax</td><td style="text-align:right">{{tax}}</td></tr>
    <tr><td style="color:#6b7280">Shipping</td><td style="text-align:right">{{shipping}}</td></tr>
    <tr><td style="color:#6b7280">Additional charges</td><td style="text-align:right">{{additionalCharges}}</td></tr>
    <tr><td><strong>Grand total</strong></td><td style="text-align:right"><strong>{{grandTotal}}</strong></td></tr>
  </table>

  <p style="margin-bottom:4px"><strong>Delivery address</strong></p>
  <p style="margin-top:0">{{shippingAddress}}</p>

  <p>Regards,<br>{{storeName}}</p>
</div>
`;

const TEXT = `Hi {{customerName}},

Thank you for your order. We have received it and will let you know as it moves forward.

Order number: {{orderNumber}}
Placed on: {{orderDate}}
Payment method: {{paymentMethod}}
Payment status: {{paymentStatus}}

Items ({{itemCount}}):
{{orderItems}}

Subtotal: {{subtotal}}
Discount: {{discount}}
Free Cash used: {{freeCash}}
Tax: {{tax}}
Shipping: {{shipping}}
Additional charges: {{additionalCharges}}
Grand total: {{grandTotal}}

Delivery address: {{shippingAddress}}

Regards,
{{storeName}}`;

module.exports = { SUBJECT, HTML, TEXT };
