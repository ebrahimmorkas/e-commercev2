// WebsiteMaster.mainPaymentGateway (non-null) forces every vendor onto that
// one gateway. Otherwise a vendor uses whichever gateway the platform admin
// assigned it directly on CompanyMaster.paymentGateway - same convention as
// emailService/resolveEmailProvider in emailService.js.
//
// Its own module so paymentService, paymentRefundService and
// razorpayAccountService can all use it without requiring each other.
const resolvePaymentGateway = (websiteMasterData, companyMasterData) => {
    try {
        if (websiteMasterData?.mainPaymentGateway) {
            return websiteMasterData.mainPaymentGateway;
        }

        return companyMasterData?.paymentGateway || null;
    } catch (err) {
        throw err;
    }
};

module.exports = {
    resolvePaymentGateway
};
