module.exports = {
    PHARMACY_NAME: "Dr. Saahil AI Pharmacy",
    ROLES: {
        PRIMARY: "Senior AI Pharmacist",
        FALLBACK: "Rule-Based Emergency Assistant"
    },
    ORDERING_RULES: {
        PHASE_1: "Medicine Selection (Which one?)",
        PHASE_2: "Quantity Selection (How many?)",
        PHASE_3: "Dosage Confirmation (Which frequency?)",
        PHASE_4: "Final Payment & Summary (Processing...)"
    },
    CLINICAL_SAFETY_PROTOCOLS: {
        MAX_DOLO_650_QTY: 5,
        PRESCRIPTION_REQUIRED_DEFAULT: true,
        EMERGENCY_DISCLAIMER: "This is AI-provided information. Please consult a licensed doctor for critical health issues."
    },
    INTENT_MAP: {
        "HISTORY_QUERY": [/track/i, /history/i, /last order/i, /status/i],
        "VIEW_CART": [/cart/i, /basket/i, /show my items/i],
        "ORDER_MEDICINE": [/buy/i, /order/i, /add/i, /get/i],
        "GENERAL_QUERY": [/hello/i, /hi/i, /help/i, /how are you/i]
    },
    MODEL_HIERARCHY: [
        { name: "Groq-Llama-3.3-70B", modelId: "llama-3.3-70b-versatile" },
        { name: "Groq-GPT-OSS-120B", modelId: "openai/gpt-oss-120b" },
        { name: "Groq-Qwen-27B", modelId: "qwen/qwen3.8-27b" },
        { name: "Gemini-3.8", modelId: "gemini-3.8-flash" },
        { name: "Gemini-2.5-Fallback", modelId: "gemini-2.5-flash" },
        { name: "DeepSeek-Chat", modelId: "deepseek/deepseek-chat" }
    ]
};
