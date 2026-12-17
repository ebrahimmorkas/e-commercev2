const mongoose = require('mongoose');
const { VALID_PAYMENT_GATEWAYS } = require('../constants/paymentGatewayConstants');

const websiteMasterSchema = mongoose.Schema({
    numberOfUsersAllowed: {
        type: Number,
        default: 5,
    },
    isSendingEmailFeatureOn: {
        type: Boolean,
        default: false
    },
    // "Send Email" module: the vendor composes and sends emails themselves.
    // Also needs isSendingEmailFeatureOn (the master email switch).
    isSendEmailModuleOn: {
        type: Boolean,
        default: false
    },
    // Send Email: may the vendor type in addresses of people who aren't
    // customers of their store? false = store customers only.
    isSendingEmailToUsersOutOfStoreAllowed: {
        type: Boolean,
        default: false
    },
    // Files uploaded for a single Send Email email are deleted this many days
    // after it was sent (the history entry stays). 0 = keep forever. See
    // services/sentEmailCleanupService.js.
    sendEmailFileRetentionDays: {
        type: Number,
        min: 0,
        default: 90
    },
    isEmailVerificationFeatureOn: {
        type: Boolean,
        default: false
    },
    isSendingSMSFeatureOn: {
        type: Boolean,
        default: false
    },
    isMobileVerificationFeatureOn: {
        type: Boolean,
        default: false
    },
    fileUploadSize: {
        type: Number,
        default: 5
    },
    isPDFDownloadableFeatureOn: {
        type: Boolean,
        default: true
    },
    isAnnouncementFeatureOn: {
        type: Boolean,
        default: true
    },
    // Global switch for the storefront blog. Paired with
    // CompanyMaster.isBlogFeatureOn and the vendor's own CompanySettings.showBlog.
    isBlogFeatureOn: {
        type: Boolean,
        default: true
    },
    // Global switches for the floating WhatsApp / Instagram / Facebook buttons.
    isFloatingWhatsappFeatureOn: {
        type: Boolean,
        default: true
    },
    isFloatingInstagramFeatureOn: {
        type: Boolean,
        default: true
    },
    isFloatingFacebookFeatureOn: {
        type: Boolean,
        default: true
    },
    numberOfAnnouncementsAllowed: {
        type: Number,
        default: 2,
    },
    isBannerFeatureOn: {
        type: Boolean,
        default: true
    },
    numberOfBannersAllowed: {
        type: Number,
        default: 2
    },
    isWebsiteBuilderFeatureOn: {
        type: Boolean,
        default: false
    },
    status: {
        type: String,
        enum: ['I', 'A', 'D'],
        default: 'A',
        required: true
    },
    isTaggingChildrenCategoryAllowed: {
        type: Boolean,
        default: true,
    },
    isCategoryFeatureOn: {
        type: Boolean,
        default: true
    },
    temporaryFeatureOffMessage: {
        type: String,
        default: 'This feature is temporarily unavailable. Please check back later.'
    },
    featureDisabledForVendorMessage: {
        type: String,
        default: 'This feature is not enabled for your account. Please contact support.'
    },
    featureDisabledMessageForClient: {
        type: String,
        default: 'This feature is disabled for this store.'
    },
    isBulkUploadForCategoriesFeatureOn: {
        type: Boolean,
    },
    mainImageService: {
        type: String,
        enum: ['cloudinary', 'aws', 'r2', 'imagekit', 'local'],
        required: true
    },
    enforceMainImageService: {
        type: Boolean,
        default: false
    },
    // Where non-image-only files (e.g. email attachments) are stored - same
    // pattern as the image/video services (see fileUploadService.js).
    mainFileService: {
        type: String,
        enum: ['cloudinary', 'aws', 'r2', 'imagekit', 'local'],
        default: 'local'
    },
    enforceMainFileService: {
        type: Boolean,
        default: false
    },
    // Global kill switch, on by default like isBannerFeatureOn/isCategoryFeatureOn -
    // CompanyMaster.isVideoUploadingFeatureOn (off by default, per-vendor entitlement)
    // is the actual gate for whether a given vendor can use video.
    isVideoUploadingFeatureOn: {
        type: Boolean,
        default: true
    },
    mainVideoService: {
        type: String,
        enum: ['cloudinary', 'aws', 'r2', 'imagekit', 'local'],
        required: true
    },
    enforceMainVideoService: {
        type: Boolean,
        default: false
    },
    // Global hard cap (MB) for video uploads. null/0 = no site-wide override,
    // so CompanyMaster.maxVideoSize (the vendor's own limit) applies instead.
    // A real value here always wins over the vendor's setting - see
    // resolveMaxVideoSizeMB in videoUploadService.js.
    maxVideoSize: {
        type: Number,
        default: null
    },
    // Global override for allowed video extensions. Empty = no site-wide override,
    // so CompanyMaster.allowedVideoFormat (the vendor's own list) applies instead.
    // A non-empty list here always wins - see resolveAllowedVideoFormats in
    // videoUploadService.js. Falls back to ['mp4'] if neither model sets one.
    allowedVideoFormat: {
        type: [String],
        enum: ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi'],
        default: []
    },
    // Product videos (per size, shown in the product gallery). Global kill
    // switch, on by default like isVideoUploadingFeatureOn - the vendor also
    // needs CompanyMaster.isProductVideoFeatureOn AND the general video switch
    // (isVideoUploadingFeatureOn) in both masters. See productVideoService.js.
    isProductVideoFeatureOn: {
        type: Boolean,
        default: true
    },
    isDiscountFeatureOn: {
        type: Boolean,
        default: true,
    },
    isGroupFeatureOn: {
        type: Boolean,
    },
    isProductReviewFeatureOn: {
        type: Boolean,
        default: true
    },
    // Global half of the "customers may attach photos to a review" switch -
    // paired with CompanyMaster.isIncludingImageInReviewsAllowed (see
    // reviewService.js). Only matters while isProductReviewFeatureOn is on.
    isIncludingImageInReviewsAllowed: {
        type: Boolean,
        default: true
    },
    // Global halves of the admin Reviews module's two switches (paired with
    // the same names on CompanyMaster):
    //   isReviewEditingFeatureOn      - admin may edit customers' reviews
    //   isReviewApproveRejectFeatureOn - customers' reviews (and edits) wait
    //                                    for the admin's approval before going live
    isReviewEditingFeatureOn: {
        type: Boolean,
        default: true
    },
    isReviewApproveRejectFeatureOn: {
        type: Boolean,
        default: true
    },
    isBulkPricingFeatureOn: {
        type: Boolean,
        default: true
    },
    // Global switch for product cloning - paired with
    // CompanyMaster.isCloningProductAllowed (per-vendor entitlement, off by
    // default) via checkFeatureOnOrOff. See cloneProduct/bulkCloneProducts
    // in productService.js.
    isCloningProductAllowed: {
        type: Boolean,
        default: true
    },
    // Low stock alert emails to the vendor's own admin email (two-level,
    // website AND company) - see services/lowStockAlertService.js. Underneath
    // it the vendor switches it on and sets the threshold in Company
    // Settings > Product (receiveLowStockAlert / lowStockAlertThreshold).
    isReceivingLowStockAlertFeatureOn: {
        type: Boolean,
        default: false
    },
    isBrandFeatureOn: {
        type: Boolean,
        default: true
    },
    // Courier Master module + assigning a courier to an order.
    isCourierFeatureOn: {
        type: Boolean,
        default: false
    },
    // Global switch for the storefront Virtual Try-On (face detection +
    // spectacles overlay). Paired with CompanyMaster.isFaceDetectionFeatureOn.
    isFaceDetectionFeatureOn: {
        type: Boolean,
        default: false
    },
    // Global switch, on by default - paired with
    // CompanyMaster.isBulkUpdatingProductsAllowed (per-vendor entitlement,
    // off by default) via checkFeatureOnOrOff. See bulkUpdateProducts in
    // productService.js.
    isBulkUpdatingProductsAllowed: {
        type: Boolean,
        default: true
    },
    // Global switch for creating products in bulk via excel - paired with
    // CompanyMaster.isBulkUploadForProductsFeatureOn via checkFeatureOnOrOff
    // (see bulkUploadProducts in productController.js). Without this field the
    // website-level check read undefined and rejected every bulk upload.
    isBulkUploadForProductsFeatureOn: {
        type: Boolean,
        default: true
    },
    isReturnFeatureOn: {
        type: Boolean,
        default: true
    },
    isExchangeFeatureOn: {
        type: Boolean,
        default: true
    },
    bulkUploadExcelMaxSizeMB: {
        type: Number,
        default: 5
    },
    bulkUploadZipMaxSizeMB: {
        type: Number,
        default: 50
    },
    // Bulk product upload/update: the most the product videos zip (videosZip)
    // may weigh. Kept apart from bulkUploadZipMaxSizeMB because videos are far
    // bigger than images; the zip is written to disk, never held in memory.
    bulkUploadVideoZipMaxSizeMB: {
        type: Number,
        min: 1,
        default: 1024
    },
    // Cart
    isCartFeatureOn: {
        type: Boolean,
        default: true
    },
    // Order
    isOrderTrakingAllowed: {
        type: Boolean,
        default: false
    },
    // "Order placed" confirmation email to the customer (two-level) - see
    // services/orderPlacedEmailService.js.
    isEmailSendingFeatureOnAfterOrderPlaced: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterOrderStatusChanges: {
        type: Boolean,
        default: false
    },
    // Customer emails for delivery agent changes on an order (two-level,
    // website AND company) - see orderService.sendOrderEmail.
    isEmailSendingFeatureOnAfterDeliveryAgentAssigned: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterDeliveryAgentChanged: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterDeliveryAgentUnassigned: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterDeliveryDateChanged: {
        type: Boolean,
        default: false
    },
    // Customer emails for courier changes on an order (two-level) - see
    // orderService.setOrderCourier.
    isEmailSendingFeatureOnAfterCourierAssigned: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterCourierChanged: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterCourierRemoved: {
        type: Boolean,
        default: false
    },
    // Customer emails for Discounts and Free Cash (two-level) - see
    // services/promotionEmailService.js.
    isEmailSendingFeatureOnAfterDiscountAvailable: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnBeforeDiscountExpires: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterFreeCashCredited: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterFreeCashUsed: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterFreeCashRefunded: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterFreeCashRevoked: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnAfterFreeCashExpired: {
        type: Boolean,
        default: false
    },
    isEmailSendingFeatureOnBeforeFreeCashExpires: {
        type: Boolean,
        default: false
    },
    // Platform-wide switch for delivery agents (the Delivery Agents page,
    // assigning agents to orders, the agents' own step change and Payment at
    // Delivery). A vendor also needs CompanyMaster's flag of the same name.
    isOrderStatusUpdationAllowedByDeliveryAgents: {
        type: Boolean,
        default: false
    },

    // Email
    // Non-null forces EVERY vendor onto this provider regardless of what
    // CompanyMaster.emailService assigns them - used to fail over off a
    // provider that's down. null = each vendor keeps using their own
    // assigned CompanyMaster.emailService. See resolveEmailProvider in
    // emailService.js.
    mainEmailService: {
        type: String,
        enum: ['nodemailer', 'sendgrid', 'ses'],
        default: null
    },
    // End of Email

    // Email Template
    // Gates the EmailTemplateMaster CRUD (creating/editing/deleting templates)
    // specifically. The 5 fields below are NOT tied to templates - they gate
    // attachments/images/cc-bcc/formatting/links for EVERY email-sending
    // module (the generic emailService.sendEmail, template-rendered emails,
    // anything else), same two-layer (website AND company) enforcement as
    // isSendingEmailFeatureOn. See emailService.js.
    isEmailTemplateFeatureOn: {
        type: Boolean,
        default: false
    },
    // Lets the vendor assign different Order-module templates to different
    // order steps (EmailTemplateAssignment.stepCodes) instead of one template
    // for the whole Order module. Two-level (website AND company) like the
    // rest; see resolveTemplateForModule in emailTemplateMasterService.js.
    isDifferentEmailTemplatesForOrderStepsOn: {
        type: Boolean,
        default: false
    },
    // Lets an Order step email template attach the order's invoice PDF
    // (EmailTemplateMaster.attachInvoice). Only offered while step-wise
    // Order templates (isDifferentEmailTemplatesForOrderStepsOn) are on too.
    isInvoiceSendingFeatureInEmailOn: {
        type: Boolean,
        default: false
    },
    isAddingOfAttachmentAllowed: {
        type: Boolean,
        default: true
    },
    isAddingOfImageAllowed: {
        type: Boolean,
        default: true
    },
    isCcAndBccFeatureOn: {
        type: Boolean,
        default: true
    },
    // Whether rich-text formatting controls (bold/italic/underline/lists/
    // headings/etc.) are allowed in an email body - see
    // containsFormattingControls in emailService.js for what's scanned for.
    isControlSelectionFeatureOn: {
        type: Boolean,
        default: true
    },
    isEmbeddingLinksAllowed: {
        type: Boolean,
        default: true
    },
    // End of Email Template

    // Favorites
    isFavoritesFeatureOn: {
        type: Boolean,
        default: true
    },
    // End of Favorites

    // Shipping Price
    isShippingPriceFeatureOn: {
        type: Boolean,
        default: true
    },
    // Lets an admin change an order's shipping price after it has been set
    // (Edit Shipping Price on the order). Gated separately from the shipping
    // price feature itself.
    isEditingShippingPriceFeatureOn: {
        type: Boolean,
        default: true
    },
    // Lets an admin change where an order is delivered after it has been
    // placed (switch to another saved address of the customer, or type a new
    // one on the order).
    isEditingShippingAddressAfterOrderIsPlacedFeatureOn: {
        type: Boolean,
        default: true
    },
    // Lets an admin edit an order after it has been placed (Edit Order:
    // add products to it).
    isEditingOrderFeatureOn: {
        type: Boolean,
        default: true
    },
    // End of Shipping Price

    // Currency Conversion
    // Global switch for converting prices to the customer's own currency.
    // Paired with CompanyMaster.isCurrencyConversionFeatureOn and
    // CompanySettings.isCurrencyConversionFeatureOn (see currencyService.resolveCustomerCurrency).
    isCurrencyConversionFeatureOn: {
        type: Boolean,
        default: true
    },
    // Global switch for detecting the visitor's country from their IP.
    // Paired with CompanyMaster.isIPDetectionFeatureOn.
    isIPDetectionFeatureOn: {
        type: Boolean,
        default: false
    },
    // Global switch for separate international product prices. Paired with
    // CompanyMaster.isInternationalPriceFeatureOn; also needs isIPDetectionFeatureOn.
    isInternationalPriceFeatureOn: {
        type: Boolean,
        default: false
    },

    // Payment
    isPaymentGatewayFeatureOn: {
        type: Boolean,
        default: false
    },
    isCODFeatureOn: {
        type: Boolean,
        default: false
    },
    // Non-null forces EVERY vendor onto this gateway regardless of what
    // CompanyMaster.paymentGateway assigns them - same override convention
    // as mainEmailService above. null = each vendor keeps using its own
    // admin-assigned CompanyMaster.paymentGateway. See resolvePaymentGateway
    // in paymentService.js.
    mainPaymentGateway: {
        type: String,
        enum: VALID_PAYMENT_GATEWAYS,
        default: null
    },
    // Site-wide kill switch for CompanySettings.paymentScanner + the bank
    // details (bankDetails - per-country fields from BankFieldTemplate,
    // e.g. IFSC Code in India, IBAN in the UAE) - paired with
    // CompanyMaster.showPaymentQRCodeAndBankDetails via checkFeatureOnOrOff,
    // see companySettingsService.js.
    isShowingPaymentQRCodeAndBankDetailsFeatureOn: {
        type: Boolean,
        default: false
    },
    // Site-wide switch for IBAN bank details. Paired with
    // CompanyMaster.isIbanFeatureOn: when BOTH are on, the vendor's bank
    // details show / ask for an IBAN in place of the IFSC code (see
    // bankFieldTemplateService.applyIbanFeature). Off (default) = IFSC code.
    isIbanFeatureOn: {
        type: Boolean,
        default: false
    },
    // Site-wide kill switch for CompanySettings.gpayNumber - separate from the
    // QR / bank group above, paired with CompanyMaster.showGpayNumber via
    // checkFeatureOnOrOff, see companySettingsService.js.
    isShowingGpayNumberFeatureOn: {
        type: Boolean,
        default: false
    },
    // Site-wide kill switch for CompanySettings.partnerCertificate - paired
    // with CompanyMaster.isShowingPartnerCertificateFeatureOn via
    // checkFeatureOnOrOff, see companySettingsService.js.
    isShowingPartnerCertificateFeatureOn: {
        type: Boolean,
        default: false
    },
    // End of Payment

    // Abandoned Cart
    isAbondonedCartFeatureOn: {
        type: Boolean,
        default: true
    },
    // End of Abandoned Cart

    // Free Cash
    isFreeCashFeatureOn: {
        type: Boolean,
        default: true
    },
    isFreeCashGivingToSpecificUsersAllowed: {
        type: Boolean,
        default: true
    },
    isFreeCashGivingToGroupsAllowed: {
        type: Boolean,
        default: true
    },
    isFreeCashGivingToSpecificCategoryAllowed: {
        type: Boolean,
        default: true
    },
    isFreeCashGivingToNestedSubCategoryAllowed: {
        type: Boolean,
        default: true
    },
    isRevokingFreeCashFunctionalityAllowed: {
        type: Boolean,
        default: true
    },
    isRevokingAllUsersFreeCashFunctionalityAllowed: {
        type: Boolean,
        default: true
    },
    isFreeCashGivingToAllUsersFunctionalityAllowed: {
        type: Boolean,
        default: true
    },
    // Gates the Free-Cash-refund-on-order-return behavior specifically -
    // separate from the base isFreeCashFeatureOn, same two-layer
    // (websiteMaster AND companyMaster) convention as every other Free Cash
    // flag here. companySettings.returnFreeCashOnOrderReturn is the vendor's
    // own on/off choice underneath this admin-level gate.
    isFreeCashRefundFeatureOn: {
        type: Boolean,
        default: true
    },
    // End of Free Cash

    // Customer Management
    // Global switch, on by default like isCloningProductAllowed/
    // isBulkUpdatingProductsAllowed - CompanyMaster.isPasswordChangeFeatureByAdminAllowed
    // (off by default, per-vendor entitlement) is the actual gate for whether
    // a given vendor's admin can change a customer's password directly.
    isPasswordChangeFeatureByAdminAllowed: {
        type: Boolean,
        default: true
    },
    // Global switch, on by default like isPasswordChangeFeatureByAdminAllowed -
    // CompanyMaster.isAdminAddingUserFeatureAllowed (off by default,
    // per-vendor entitlement) is the actual gate for whether a given vendor's
    // admin can create customer accounts directly.
    isAdminAddingUserFeatureAllowed: {
        type: Boolean,
        default: true
    },
    // Global switch, on by default - CompanyMaster.isAdminPlacingOrderOnBehalfOfUserIsOn
    // (off by default, per-vendor entitlement) is the actual gate for whether a
    // given vendor's admin can place orders on behalf of a customer.
    isAdminPlacingOrderOnBehalfOfUserIsOn: {
        type: Boolean,
        default: true
    },
    // Global switch, on by default - CompanyMaster.isTaxRegistrationFeatureOn
    // (off by default, per-vendor entitlement) is the next gate, and the vendor's
    // own CompanySettings.isTaxRegistrationOnSignupEnabled is the last one, for
    // the optional "I am tax registered" (Business Full Name + TRN) signup fields.
    isTaxRegistrationFeatureOn: {
        type: Boolean,
        default: true
    },
    // Global switch, on by default - CompanyMaster.isForgotPasswordFunctionalityOn
    // (off by default, per-vendor entitlement) is the actual gate for whether a
    // vendor's customers/admins can reset a forgotten password with an emailed
    // code. See forgotPasswordService.js.
    isForgotPasswordFunctionalityOn: {
        type: Boolean,
        default: true
    },
    // End of Customer Management

    // Store Availability
    // Unlike the feature flags above these are NOT two-level (website AND
    // company): either model switching one on is enough. On here = EVERY
    // vendor's storefront and admin panel show the page and their APIs are
    // refused; CompanyMaster's flags of the same names do it for one vendor.
    // See middlewares/checkStoreAvailability.js.
    showMaintenancePage: {
        type: Boolean,
        default: false
    },
    showPlanExpirePage: {
        type: Boolean,
        default: false
    },
    // End of Store Availability

}, {
  timestamps: true
});

module.exports = mongoose.model('WebsiteMaster', websiteMasterSchema);