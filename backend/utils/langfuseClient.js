const { Langfuse } = require("langfuse-node");
const dotenv = require("dotenv");

dotenv.config();

// Determine if valid Langfuse keys are configured
const hasKeys = Boolean(process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY);
const isExplicitlyDisabled = process.env.LANGFUSE_ENABLED === "false";
// Avoid hammering cloud.langfuse.com if using the placeholder/expired demo key
const isPlaceholderKey = process.env.LANGFUSE_PUBLIC_KEY?.includes("9ecdaaf1-99cd-42f8-9066-0a6b2d363310");

const isEnabled = hasKeys && !isExplicitlyDisabled && !isPlaceholderKey;

const langfuse = hasKeys ? new Langfuse({
    publicKey: process.env.LANGFUSE_PUBLIC_KEY,
    secretKey: process.env.LANGFUSE_SECRET_KEY,
    baseUrl: process.env.LANGFUSE_BASE_URL || "https://cloud.langfuse.com",
    enabled: isEnabled,
}) : null;

if (langfuse) {
    langfuse.on("error", (error) => {
        // Silently capture auth / network errors without spamming the backend console
        if (error?.status === 401 || error?.message?.includes("401")) {
            // Suppress repeating 401 logs
            return;
        }
        console.warn("⚠️ [LANGFUSE] Event:", error?.message || error);
    });
}

module.exports = langfuse;

