const cloudinary = require('cloudinary').v2;
const fs = require('fs');
const path = require('path');

// Configure Cloudinary from environment variables
if (process.env.CLOUDINARY_URL) {
    cloudinary.config();
} else {
    cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
        secure: true
    });
}

/**
 * Checks whether Cloudinary credentials are fully provided
 */
const isCloudinaryConfigured = () => {
    if (process.env.CLOUDINARY_URL) return true;
    const name = process.env.CLOUDINARY_CLOUD_NAME;
    const key = process.env.CLOUDINARY_API_KEY;
    const secret = process.env.CLOUDINARY_API_SECRET;
    return !!(name && key && secret && name !== 'your_cloud_name_here');
};

/**
 * Upload an image to Cloudinary (used only for VERIFIED or PENDING_ADMIN_REVIEW prescriptions)
 * @param {string} filePath - Local path to the file
 * @returns {Promise<{ url: string, publicId: string | null, isLocal: boolean, success: boolean }>}
 */
const uploadPrescriptionImage = async (filePath) => {
    if (!fs.existsSync(filePath)) {
        throw new Error(`File not found at path: ${filePath}`);
    }

    if (!isCloudinaryConfigured()) {
        console.warn('⚠️ [CLOUDINARY] Credentials not configured in .env. Keeping local file.');
        const filename = path.basename(filePath);
        return {
            url: `/uploads/${filename}`,
            publicId: null,
            isLocal: true,
            success: true
        };
    }

    try {
        console.log(`☁️ [CLOUDINARY] Uploading prescription image: ${filePath}...`);
        const result = await cloudinary.uploader.upload(filePath, {
            folder: 'pharmacy/prescriptions',
            resource_type: 'image',
            use_filename: true,
            unique_filename: true
        });

        console.log(`✅ [CLOUDINARY] Upload success: ${result.secure_url}`);

        // Clean up temporary local file once uploaded to Cloudinary
        try {
            fs.unlinkSync(filePath);
        } catch (unlinkErr) {
            console.warn('⚠️ Could not remove local temp file after Cloudinary upload:', unlinkErr.message);
        }

        return {
            url: result.secure_url,
            publicId: result.public_id,
            isLocal: false,
            success: true
        };
    } catch (err) {
        console.error('❌ [CLOUDINARY_UPLOAD_ERROR]:', err);
        // Fallback to local file if Cloudinary network error occurs
        const filename = path.basename(filePath);
        return {
            url: `/uploads/${filename}`,
            publicId: null,
            isLocal: true,
            success: false,
            error: err.message
        };
    }
};

/**
 * Delete prescription image from Cloudinary or local disk
 * @param {string} publicId - Cloudinary public_id
 * @param {string} url - Image URL (Cloudinary or local)
 */
const deletePrescriptionImage = async (publicId, url) => {
    try {
        if (publicId) {
            console.log(`🗑️ [CLOUDINARY] Deleting remote image: ${publicId}`);
            await cloudinary.uploader.destroy(publicId);
            return;
        }

        if (url && (url.includes('cloudinary.com') || url.includes('res.cloudinary'))) {
            // Extract publicId from URL
            const matches = url.match(/\/v\d+\/(.+)\.[a-zA-Z0-9]+$/);
            if (matches && matches[1]) {
                console.log(`🗑️ [CLOUDINARY] Deleting extracted remote image: ${matches[1]}`);
                await cloudinary.uploader.destroy(matches[1]);
                return;
            }
        }

        // Local file fallback removal
        if (url) {
            const fsPath = url.startsWith('/') ? url.substring(1) : url;
            if (fs.existsSync(fsPath)) {
                fs.unlinkSync(fsPath);
            }
        }
    } catch (err) {
        console.error('⚠️ [CLOUDINARY_DELETE_ERROR]:', err.message);
    }
};

module.exports = {
    isCloudinaryConfigured,
    uploadPrescriptionImage,
    deletePrescriptionImage
};
