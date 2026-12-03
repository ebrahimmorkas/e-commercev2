// One-off: CompanySettings.catalogue (a single PDF) -> CompanySettings.catalogues
// (a list of named PDFs, see models/CompanySettings.js). A vendor that had a
// catalogue keeps it as the first list entry, named after its file (without
// .pdf). The old `catalogue` field is removed from every document, and every
// CompanyMaster without numberOfCataloguesAllowed gets the default (10).
// Safe to run more than once: a document already migrated has no `catalogue`.
//
// Usage: node scripts/migrateCatalogueToList.js
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');

async function run() {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        const collection = mongoose.connection.collection('companysettings');

        let moved = 0;
        const withOld = collection.find({ 'catalogue.fileAssetId': { $ne: null } });
        for await (const doc of withOld) {
            const old = doc.catalogue;
            const alreadyListed = (doc.catalogues || []).some((entry) => String(entry.fileAssetId) === String(old.fileAssetId));
            if (!alreadyListed) {
                const name = String(old.originalName || 'Catalogue').replace(/\.pdf$/i, '').trim().slice(0, 60) || 'Catalogue';
                await collection.updateOne({ _id: doc._id }, {
                    $push: {
                        catalogues: {
                            _id: new mongoose.Types.ObjectId(),
                            fileAssetId: old.fileAssetId,
                            name,
                            originalName: old.originalName,
                            size: old.size,
                            uploadedAt: old.uploadedAt || new Date()
                        }
                    }
                });
                moved += 1;
            }
        }

        const cleared = await collection.updateMany({ catalogue: { $exists: true } }, { $unset: { catalogue: '' } });
        const limits = await mongoose.connection.collection('companymasters').updateMany(
            { numberOfCataloguesAllowed: { $exists: false } },
            { $set: { numberOfCataloguesAllowed: 10 } }
        );
        process.stdout.write(`numberOfCataloguesAllowed set to 10 on ${limits.modifiedCount} CompanyMaster document(s).\n`);
        process.stdout.write(`Catalogues moved into the list: ${moved}. Old catalogue field removed from ${cleared.modifiedCount} document(s).\n`);
        process.stdout.write('Clear the Redis companySettings keys (or restart with Redis off) so the cache picks this up.\n');
        await mongoose.connection.close();
    } catch (error) {
        process.stderr.write(`migrateCatalogueToList failed: ${error.message}\n`);
        await mongoose.connection.close();
        process.exitCode = 1;
    }
}

run();
