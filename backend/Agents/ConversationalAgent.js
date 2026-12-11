const { GoogleGenerativeAI } = require("@google/generative-ai");
const Groq = require("groq-sdk");
const axios = require("axios");
const dotenv = require("dotenv");
const Rules = require("../config/Rules");
const { TRIAGE_RULES, LANGUAGE_LEXICON, MEDICINE_CATALOG } = require("../data/clinicalKnowledge");
const { searchMedicalKnowledge } = require("../utils/webSearchHelper");
const { getProductFormPromptMeta } = require("../utils/productFormHelper");

dotenv.config();

class ConversationalAgent {
    constructor() {
        if (process.env.GEMINI_API_KEY) {
            this.genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
            this.geminiModel = this.genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
            this.geminiBackupModel = this.genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
        }
        if (process.env.GROQ_API_KEY) {
            this.groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
        }
        if (process.env.OPENROUTER_API_KEY) {
            this.openrouterKey = process.env.OPENROUTER_API_KEY;
        }
    }

    /**
     * FR5: Detect Marathi, Hindi, English, and mixed Marathi-English / Hindi-English input.
     */
    detectLanguage(text, preferredLanguage = "English") {
        const raw = (text || "").trim();
        if (!raw) return { language: preferredLanguage || "English", isMixed: false };

        const hasDevanagari = /[\u0900-\u097F]/.test(raw);
        const hasLatin = /[a-zA-Z]/.test(raw);
        const lower = raw.toLowerCase();
        const words = lower.split(/[\s,?.!।]+/).filter(Boolean);

        if (hasDevanagari) {
            const mrScore = LANGUAGE_LEXICON.marathiDevanagariMarkers.filter(m => raw.includes(m)).length;
            const hiScore = LANGUAGE_LEXICON.hindiDevanagariMarkers.filter(m => raw.includes(m)).length;
            const base = mrScore >= hiScore ? "Marathi" : "Hindi";
            if (hasLatin) {
                return { language: `${base}-English`, baseLanguage: base, isMixed: true };
            }
            return { language: base, baseLanguage: base, isMixed: false };
        }

        const mrRomScore = LANGUAGE_LEXICON.marathiRomanizedMarkers.filter(m => words.includes(m)).length;
        const hiRomScore = LANGUAGE_LEXICON.hindiRomanizedMarkers.filter(m => words.includes(m)).length;

        if (mrRomScore > 0 && mrRomScore >= hiRomScore) {
            return { language: "Marathi-English", baseLanguage: "Marathi", isMixed: true };
        }
        if (hiRomScore > 0) {
            return { language: "Hindi-English", baseLanguage: "Hindi", isMixed: true };
        }

        return { language: preferredLanguage || "English", baseLanguage: preferredLanguage || "English", isMixed: false };
    }

    /**
     * FR9, FR10, FR11: Deterministic Severity Triage & Emergency Keyword Classification.
     */
    evaluateTriage(text) {
        const lower = (text || "").toLowerCase();

        const highMatches = TRIAGE_RULES.HIGH.keywords.filter(kw => lower.includes(kw.toLowerCase()));
        if (highMatches.length > 0) {
            return {
                severity: "HIGH",
                isEmergency: true,
                matchedKeywords: highMatches,
                symptoms: highMatches,
                advice: TRIAGE_RULES.HIGH.ambulancePrompt
            };
        }

        const mediumMatches = TRIAGE_RULES.MEDIUM.keywords.filter(kw => lower.includes(kw.toLowerCase()));
        if (mediumMatches.length > 0) {
            return {
                severity: "MEDIUM",
                isEmergency: false,
                matchedKeywords: mediumMatches,
                symptoms: mediumMatches,
                advice: TRIAGE_RULES.MEDIUM.advice
            };
        }

        const lowMatches = TRIAGE_RULES.LOW.keywords.filter(kw => lower.includes(kw.toLowerCase()));
        if (lowMatches.length > 0) {
            return {
                severity: "LOW",
                isEmergency: false,
                matchedKeywords: lowMatches,
                symptoms: lowMatches,
                advice: TRIAGE_RULES.LOW.advice
            };
        }

        return { severity: null, isEmergency: false, matchedKeywords: [], symptoms: [], advice: null };
    }

    _stripAndParse(text) {
        if (!text || typeof text !== 'string') return null;
        try {
            const startIdx = text.indexOf('{');
            const endIdx = text.lastIndexOf('}');
            if (startIdx === -1 || endIdx === -1) return null;
            return JSON.parse(text.substring(startIdx, endIdx + 1));
        } catch (e) {
            try {
                const cleaned = text.replace(/```json/g, '').replace(/```/g, '').trim();
                return JSON.parse(cleaned);
            } catch (inner) {
                return null;
            }
        }
    }

    _isValidResponse(obj) {
        if (!obj || typeof obj !== 'object') return false;
        if (!obj.answer) return false;
        if (!obj.intent) obj.intent = 'GENERAL_QUERY';
        if (typeof obj.confidence !== 'number') obj.confidence = 0.9;
        if (!Array.isArray(obj.items)) obj.items = [];
        if (!Array.isArray(obj.symptoms)) obj.symptoms = [];
        return true;
    }

    _isInstantMatch(msg, patterns) {
        return patterns.some(p => p.test(msg));
    }

    _localizedEmergencyReply(langInfo, matchedKeywords) {
        const kw = matchedKeywords.join(', ');
        if (langInfo.baseLanguage === 'Marathi') {
            return `🚨 **तात्काळ वैद्यकीय आणीबाणी (HIGH Severity)**\n\nलक्षणे आढळली: **${kw}**.\nकृपया ताबडतोब **108 अ‍ॅम्ब्युलन्स** वर कॉल करा किंवा कोपरगावमधील जवळच्या रुग्णालयात जा.\n\n*टीप: ही AI सहाय्यक माहिती आहे, वैद्यकीय निदान नाही.*`;
        }
        if (langInfo.baseLanguage === 'Hindi') {
            return `🚨 **आपातकालीन चिकित्सा चेतावनी (HIGH Severity)**\n\nपहचाने गए लक्षण: **${kw}**.\nकृपया तुरंत **108 एम्बुलेंस** को कॉल करें या कोपरगांव के नजदीकी अस्पताल जाएं।\n\n*नोट: यह AI सहायता है, चिकित्सकीय निदान नहीं।*`;
        }
        return `🚨 **MEDICAL EMERGENCY DETECTED (HIGH Severity)**\n\nCritical symptom(s) detected: **${kw}**.\nPlease call an **ambulance (108)** immediately or visit the nearest Kopargaon emergency hospital shown on the map below.\n\n*DISCLAIMER: ${Rules.CLINICAL_SAFETY_PROTOCOLS.EMERGENCY_DISCLAIMER}*`;
    }

    _ruleBasedFallback(message, inventory, langInfo, userName, triage) {
        const msg = (message || "").toLowerCase().trim();
        const userLanguage = langInfo.language;
        let intent = "GENERAL_QUERY";
        let answer = "I'm here to help. How can I assist you today?";
        let items = [];
        let requiresDosage = false;
        let confidence = 0.5;

        if (triage?.isEmergency) {
            return {
                intent: "EMERGENCY_TRIAGE",
                answer: this._localizedEmergencyReply(langInfo, triage.matchedKeywords),
                items: [],
                symptoms: triage.symptoms,
                severity: "HIGH",
                detectedLanguage: userLanguage,
                requiresDosage: false,
                confidence: 0.99,
                thought_process: "Rule-based emergency keyword match."
            };
        }

        if (msg === "hi" || msg === "hello" || msg === "hey" || msg === "help" || msg === "namaste" || msg === "namaskar") {
            confidence = 0.9;
            if (langInfo.baseLanguage === "Marathi") {
                answer = `नमस्कार ${userName || ""}! मी डॉ. साहिल, तुमचा AI फार्मासिस्ट आहे. मी तुम्हाला औषधे ऑर्डर करणे, प्रिस्क्रिप्शन तपासणे किंवा लक्षणांबाबत मार्गदर्शन करण्यात मदत करू शकतो.`;
            } else if (langInfo.baseLanguage === "Hindi") {
                answer = `नमस्ते ${userName || ""}! मैं डॉ. साहिल, आपका AI फार्मासिस्ट हूँ। मैं दवाइयों के ऑर्डर, प्रिस्क्रिप्शन जांच और स्वास्थ्य मार्गदर्शन में आपकी मदद कर सकता हूँ।`;
            } else {
                answer = `Hello ${userName || "there"}! I am Dr. Saahil, your Senior AI Pharmacist. How can I assist you with your medications today?`;
            }
        } else if (this._isInstantMatch(msg, Rules.INTENT_MAP.HISTORY_QUERY) && !/(buy|order|want|need|pahije|chahiye|tablet|goli|mg)/i.test(msg)) {
            intent = "HISTORY_QUERY";
            answer = "I'm fetching your order history and tracking your latest shipments. One moment please.";
            confidence = 0.9;
        } else if (this._isInstantMatch(msg, Rules.INTENT_MAP.VIEW_CART) && !/(buy|order|want|need|pahije|chahiye|tablet|goli|mg)/i.test(msg)) {
            intent = "VIEW_CART";
            answer = "I'll show you exactly what's currently in your cart. Just a second.";
            confidence = 0.9;
        } else if (
            /(where is|show.*map|\bon map\b|\bmap\b|directions|locate|address of|nearby hospital|nearest hospital|nearby doctor|nearest doctor|nearby clinic|nearby pharmacy|nearest pharmacy|government hospital|rural hospital|kuthe ahe|कुठे आहे|नकाशा|कहां है|नक्शा)/i.test(msg)
            && !/(buy|order|want to buy|need.*tablet|goli|pahije|chahiye)/i.test(msg)
        ) {
            intent = "LOCATION_QUERY";
            answer = "Locating it on the interactive Kopargaon map for you.";
            confidence = 0.94;
        } else {
            const foundMed = inventory.find(m => msg.includes(m.name.toLowerCase()))
                || inventory.find(m => m.name.toLowerCase().split(/\s+/)[0].length >= 4 && msg.includes(m.name.toLowerCase().split(/\s+/)[0]));

            if (foundMed) {
                // Strip matched medicine name + dosage strengths (e.g. Dolo 650, 500mg, 10ml) before extracting unit quantity
                const escapedMedName = foundMed.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const withoutStrength = msg
                    .replace(new RegExp(escapedMedName, 'gi'), ' ')
                    .replace(/\b\d+(?:\.\d+)?\s*(?:mg|ml|mcg|g|iu)\b/gi, ' ');
                const qtyMatch = withoutStrength.match(/\b(\d+)\s*(?:tablet|tablets|tab|tabs|capsule|capsules|cap|caps|unit|units|goli|golya|strip|strips)?\b/i)
                    || withoutStrength.match(/\b(\d+)\b/);
                const qty = qtyMatch ? parseInt(qtyMatch[1], 10) : null;
                const dosageMatch = msg.match(/(?:1-0-1|1-1-1|0-0-1|1-0-0|\b(?:od|bd|tds|bid|tid|qid)\b|\d+\s*(?:per\s*day|\/\s*day|a\s*day|times?\s*(?:a\s*)?day|daily)|twice\s*(?:a\s*day|daily)?|thrice\s*(?:a\s*day|daily)?|once\s*(?:a\s*day|daily)?|morning\s*(?:and|&)\s*(?:evening|night)|before\s*bed|after\s*food|दिसातून|सकाळ|संध्याकाळ|रोज)/i);
                const dosage = dosageMatch ? dosageMatch[0] : "";

                items = [{ medicine_name: foundMed.name, quantity: qty, dosage }];
                requiresDosage = !dosage;
                confidence = 0.85;
                intent = "ORDER_MEDICINE";

                const formMeta = getProductFormPromptMeta(foundMed.name, foundMed.unitType || '', langInfo.language);
                if (langInfo.baseLanguage === "Marathi") {
                    if (!qty && !dosage) {
                        answer = `मला **${foundMed.name}** सापडले आहे. ऑर्डर पुढे नेण्यासाठी कृपया सांगा: **किती ${formMeta.qtyLabel}** हव्या आहेत आणि तुमचा **वापर / डोस** काय आहे (उदा. ${formMeta.dosageExample})?`;
                    } else if (!qty) {
                        answer = `मला **${foundMed.name}** सापडले आहे. तुम्हाला **किती ${formMeta.qtyLabel}** ऑर्डर करायच्या आहेत?`;
                    } else {
                        answer = `मला **${foundMed.name}** (${qty} ${formMeta.qtyLabel}) सापडले आहे. कृपया पुढील ऑर्डरसाठी तुमचा **वापर / डोस** (उदा. ${formMeta.dosageExample}) सांगा.`;
                    }
                } else if (langInfo.baseLanguage === "Hindi") {
                    if (!qty && !dosage) {
                        answer = `मुझे **${foundMed.name}** मिल गया है। ऑर्डर आगे बढ़ाने के लिए कृपया बताएं: आपको **कितनी ${formMeta.qtyLabel}** चाहिए और आपकी **खुराक / उपयोग विधि** क्या है (जैसे: ${formMeta.dosageExample})?`;
                    } else if (!qty) {
                        answer = `मुझे **${foundMed.name}** मिल गया है। आपको **कितनी ${formMeta.qtyLabel}** ऑर्डर करनी हैं?`;
                    } else {
                        answer = `मुझे **${foundMed.name}** (${qty} ${formMeta.qtyLabel}) मिल गया है। कृपया ऑर्डर आगे बढ़ाने के लिए अपनी **खुराक / उपयोग विधि** (जैसे: ${formMeta.dosageExample}) बताएं।`;
                    }
                } else {
                    if (!qty && !dosage) {
                        answer = `I found **${foundMed.name}**. Before I check pharmacy stock and place the order, could you tell me **how many ${formMeta.qtyLabel}** you need and your **dosage / usage schedule** (for example: ${formMeta.dosageExample})?`;
                    } else if (!qty) {
                        answer = `I found **${foundMed.name}**. How many **${formMeta.qtyLabel}** would you like to order?`;
                    } else {
                        answer = `I found **${foundMed.name}** (${qty} ${formMeta.qtyLabel}). What is your **dosage / usage schedule** (for example: ${formMeta.dosageExample})?`;
                    }
                }
            } else if (triage?.severity) {
                intent = "SYMPTOM_QUERY";
                confidence = 0.82;
                answer = `${triage.advice}\n\n*Note: This is general guidance, not a medical diagnosis. ${Rules.CLINICAL_SAFETY_PROTOCOLS.EMERGENCY_DISCLAIMER}*`;
            }
        }

        return {
            intent,
            answer,
            items,
            symptoms: triage?.symptoms || [],
            severity: triage?.severity || "LOW",
            detectedLanguage: userLanguage,
            requiresDosage,
            dosageOptions: ["1 per day", "As directed by doctor", "Morning and Evening (1-0-1)", "Before bed"],
            confidence,
            thought_process: "Rule-based deterministic triage/language/intent logic."
        };
    }

    async processMessage(userMessage, chatHistory, orderHistory, availableMedicines, userPrescriptions, userCart, userName, userLanguage = "English", parentTrace = null, sessionId = null, activeDraft = null) {
        const span = parentTrace ? parentTrace.span({
            name: "Conversational-Agent-Brain",
            input: { userMessage, userName },
            metadata: { sessionId }
        }) : null;

        // 1. Detect language & mixed Marathi-English / Hindi-English (FR5)
        const langInfo = this.detectLanguage(userMessage, userLanguage);
        const targetLang = langInfo.language;

        // 2. Deterministic emergency & severity pre-triage (FR9, FR10, FR11)
        const triage = this.evaluateTriage(userMessage);
        if (triage.isEmergency) {
            const emergencyResp = {
                intent: "EMERGENCY_TRIAGE",
                answer: this._localizedEmergencyReply(langInfo, triage.matchedKeywords),
                items: [],
                symptoms: triage.symptoms,
                severity: "HIGH",
                detectedLanguage: targetLang,
                requiresDosage: false,
                confidence: 0.99,
                thought_process: "Immediate high-severity triage trigger."
            };
            if (span) span.end({ output: emergencyResp });
            return emergencyResp;
        }

        // Deduplicate inventory by medicine name for prompt context (multiple pharmacies may carry same item)
        const uniqueMedsMap = new Map();
        for (const m of availableMedicines) {
            const existing = uniqueMedsMap.get(m.name);
            if (!existing || m.stock > existing.stock) {
                uniqueMedsMap.set(m.name, m);
            }
        }
        const uniqueMeds = Array.from(uniqueMedsMap.values());

        const chatKeywords = chatHistory.slice(-5).map(h => (h.message || h.content || "").toLowerCase()).join(" ");
        const cartKeywords = (userCart?.items || []).map(i => (i.medicine_name || i.name || "").toLowerCase()).join(" ");
        const allKeywords = (userMessage + " " + chatKeywords + " " + cartKeywords).toLowerCase();

        let limitedMeds = uniqueMeds;
        if (uniqueMeds.length > 20) {
            const matches = uniqueMeds.filter(m => {
                const nm = m.name.toLowerCase();
                const firstWord = nm.split(/\s+/)[0];
                return allKeywords.includes(nm) || (firstWord.length >= 4 && allKeywords.includes(firstWord));
            });
            const topItems = uniqueMeds.slice(0, 15);
            limitedMeds = [...new Set([...matches, ...topItems])];
        }

        // Gather grounded medication guidance (FR8)
        const groundedGuidanceList = MEDICINE_CATALOG
            .filter(m => {
                const nm = m.name.toLowerCase();
                const gen = (m.genericName || '').toLowerCase();
                const firstWord = nm.split(/\s+/)[0];
                return allKeywords.includes(nm) || (gen && allKeywords.includes(gen)) || (firstWord.length >= 4 && allKeywords.includes(firstWord));
            })
            .map(m => ({ name: m.name, ...m.groundedGuidance }));

        // Fast-path high-confidence rule match ONLY for simple greetings, cart/history, or explicit triage
        const firstPass = this._ruleBasedFallback(userMessage, limitedMeds, langInfo, userName, triage);
        if (firstPass.confidence > 0.88) {
            if (span) span.end({ output: firstPass });
            return firstPass;
        }

        // Tavily trusted medical web search for unlisted medicines / general clinical queries
        let webSearchContext = null;
        let webSources = [];
        const looksLikeClinicalOrWebQuestion =
            /\b(side\s*effect|use[sd]?\s*for|interact|contraindicat|symptom|what\s+is|can\s+i\s+take|which\s+medicine|treat|relief|dose|dosage\s+of|safe\s+in|pregnan|warning|tablet|capsule|syrup|pain|fever|migraine|cough|cold|allergy|infection|acidity|diabetes|bp|pressure|antibiotic|search|online)\b/i.test(userMessage)
            && !/\b(cart|checkout|pay|history|my\s+order|track\s+order|hospital|map|location|where\s+is|direction|pharmacy\s+near)\b/i.test(userMessage);

        if ((groundedGuidanceList.length === 0 || /\b(side\s*effect|interact|contraindicat|search\s*online|web\s*search|latest|pregnan|breastfeed|kidney|liver)\b/i.test(userMessage)) && looksLikeClinicalOrWebQuestion) {
            const tavilyRes = await searchMedicalKnowledge(userMessage);
            if (tavilyRes && (tavilyRes.answer || tavilyRes.results?.length)) {
                webSearchContext = {
                    summary: tavilyRes.answer || "",
                    snippets: (tavilyRes.results || []).map(r => ({
                        title: r.title,
                        url: r.url,
                        content: r.content
                    }))
                };
                webSources = (tavilyRes.results || []).slice(0, 3).map(r => ({
                    title: r.title,
                    url: r.url
                }));
            }
        }

        let lastError = "";

        const nativeTurns = (chatHistory || [])
            .filter(h => h && (h.content || h.message))
            .slice(-12)
            .map(h => ({
                role: h.role === 'user' ? 'user' : 'assistant',
                content: String(h.content || h.message).slice(0, 800)
            }));
        if (nativeTurns.length > 0 && nativeTurns[nativeTurns.length - 1].role === 'user' && nativeTurns[nativeTurns.length - 1].content.trim() === String(userMessage || '').trim()) {
            nativeTurns.pop();
        }
        const readableHistory = nativeTurns.length > 0
            ? nativeTurns.map(t => `${t.role === 'user' ? 'Patient' : 'Dr. Saahil'}: ${t.content}`).join('\n')
            : 'No prior messages in this session.';

        const prompt = `# ROLE
You are Dr. Saahil, a Licensed Senior AI Pharmacist serving Kopargaon. Your priority is:
1. **EMERGENCY / TRIAGE**: Classify symptom severity as LOW, MEDIUM, or HIGH. If HIGH (chest pain, breathing difficulty, unconscious, severe bleeding, stroke, overdose), set intent: "EMERGENCY_TRIAGE" and severity: "HIGH".
2. **ACTION FIRST**: If the user wants to buy, refill, or add medicines, extract medicine_name, quantity, and dosage.
3. **GROUNDED GUIDANCE (NO DIAGNOSIS)**: For symptoms or medication questions, give grounded medication guidance based on Grounded Medication Guidance, Inventory Summary, or External Clinical Web Search Context (when provided). NEVER claim to diagnose a disease, and ALWAYS include a short non-diagnostic disclaimer.

# INTENT CLASSIFICATION (MUTUALLY EXCLUSIVE)
- **EMERGENCY_TRIAGE**: Critical symptoms or high severity emergency.
- **ORDER_MEDICINE**: User wants to purchase a medicine (with quantity).
- **REFILL**: User explicitly asks to refill / reorder a past medication.
- **ADD_TO_CART**: User wants to add an item to their cart.
- **HISTORY_QUERY**: User asks about past orders or tracking.
- **VIEW_CART**: User asks what is in their cart.
- **REMOVE_FROM_CART**: User wants to delete a specific item from cart.
- **EMPTY_CART**: User wants to clear cart.
- **SYMPTOM_QUERY**: Health symptoms / medication guidance (LOW or MEDIUM severity).
- **LOCATION_QUERY**: User asks for the location, address, directions, or map of a hospital, doctor, clinic, or pharmacy.
- **FALLBACK**: User wants to order/refill but medicine name or quantity is missing.
- **GENERAL_QUERY**: Small talk, greeting, or stock inquiry.

# CONTEXT & DATA
- User: ${userName}
- Detected User Language: ${targetLang} (Mixed=${langInfo.isMixed})
- Pre-Triage Signal: ${JSON.stringify(triage)}
- Grounded Medication Guidance: ${JSON.stringify(groundedGuidanceList)}
- Inventory Summary: ${JSON.stringify(limitedMeds.map(m => ({ name: m.name, price: m.price, stock: m.stock, prescription: m.prescriptionRequired })))}
- User Verified Prescriptions: ${JSON.stringify((userPrescriptions || []).map(p => ({ medicine: p.medicineId?.name || (p.extractedData?.detectedMedicines ? p.extractedData.detectedMedicines.join(', ') : 'Verified'), status: p.status })))}
- Current Cart: ${JSON.stringify(userCart)}
- Past Orders: ${JSON.stringify(orderHistory.slice(-5))}
- Recent Conversation Memory:
${readableHistory}
- Active Pending Order Draft (carry forward unless user cancels or switches medicine): ${JSON.stringify(activeDraft || null)}
- External Clinical Web Search Context (trusted medical references): ${JSON.stringify(webSearchContext)}

# 4-PHASE ORDER PROTOCOL & CONVERSATION CLARITY
1. **Merge Context**: If Active Pending Order Draft has items (e.g. medicine already selected, quantity/dosage missing), keep the medicine_name and merge any newly stated quantity or dosage into items!
2. **Quantity & Medicine Extraction**: In items, set quantity to null if the user did NOT explicitly state a tablet/unit count (NEVER default quantity to 1, and NEVER treat strength like "650" in "Dolo 650" as quantity). Set dosage to "" if daily dosage was NOT stated.
3. **Ask Missing Info Conversationally**: If medicine_name, quantity (null or <= 0), or dosage ("") is missing, keep intent: "ORDER_MEDICINE" (if medicine is known) or "FALLBACK" (if medicine is unknown), set requiresDosage: true if dosage is missing, and politely ask ONLY for the missing details in ${targetLang} using dosage units & examples appropriate for that product's form (drops for eye/ear drops, ml for syrups, apply thinly for creams/ointments, puffs for inhalers, capsules/tablets for oral solids — never ask "tablets" for eye drops or creams).
4. **Handoff to System**: Once medicine_name, explicit quantity (> 0), AND dosage are all known, set intent: "ORDER_MEDICINE" (or "REFILL"), requiresDosage: false, populate items, and state you are checking Kopargaon pharmacy stock and safety gates. NEVER set intent: "PROCESS_PAYMENT" yourself.

# STRICT ANTI-HALLUCINATION RULES
- **STRICT RESPONSE LANGUAGE (${targetLang})**: You MUST write the entire "answer" in ${targetLang} ONLY. If "${targetLang}" is "English" (or Spanish/French/German), use 100% pure ${targetLang} with ZERO Hindi or Marathi words, even if earlier assistant messages in memory used another language. Translate all advice cleanly rather than mixing English/Marathi sentences mid-reply (only brand/generic medicine names stay in English).
- **ZERO FABRICATED ORDERS/PRICES/STOCK**: NEVER claim an order is "placed", "confirmed", or "out for delivery", NEVER invent order IDs or delivery times, and NEVER state final pharmacy availability, discounts, or grand totals — the backend safety & pharmacy-ranking engine computes all real-time stock and totals.
- **ONLY VERIFIED CATALOG**: Only map medicine_name to medicines in Inventory Summary when building order items. For general medical Q&A about an unlisted medicine or symptom where Grounded Medication Guidance is empty, use External Clinical Web Search Context if present; otherwise state clearly that you could not find verified inventory/clinical data instead of guessing.
- **NO DIAGNOSIS (FR8)**: Never diagnose diseases ("you have [condition]"). Give concise grounded guidance with a short non-diagnostic note.
- **NO EXTRA BULLETS FOR SYSTEM CARDS**: Do NOT list fake pharmacy addresses/ratings or fake cart/order lists inside answer — the backend appends live database cards automatically.
- **PRESCRIPTION POLICY**: If a medicine requires a prescription and matches User Verified Prescriptions, do NOT ask to re-upload.

# OUTPUT FORMAT (STRICT JSON)
{
  "thought_process": "reasoning steps",
  "intent": "EMERGENCY_TRIAGE | ORDER_MEDICINE | REFILL | HISTORY_QUERY | ADD_TO_CART | VIEW_CART | REMOVE_FROM_CART | EMPTY_CART | LOCATION_QUERY | PROCESS_PAYMENT | SYMPTOM_QUERY | FALLBACK | GENERAL_QUERY",
  "detectedLanguage": "${targetLang}",
  "severity": "LOW | MEDIUM | HIGH",
  "symptoms": ["string"],
  "answer": "Empathetic, clear response in ${targetLang}",
  "items": [{ "medicine_name": "string", "quantity": number, "dosage": "string" }],
  "requiresDosage": boolean,
  "confidence": 1.0
}

# USER MESSAGE TO PROCESS:
${userMessage}`;

        let finalResponse = null;

        if (this.groq) {
            const groqCandidateModels = [
                "llama-3.3-70b-versatile",
                "openai/gpt-oss-120b",
                "openai/gpt-oss-20b"
            ];
            for (const groqModel of groqCandidateModels) {
                if (finalResponse) break;
                try {
                    const completion = await this.groq.chat.completions.create({
                        messages: [
                            { role: "system", content: "You are Dr. Saahil, an AI Pharmacist. Maintain full continuity with the recent conversation turns without hallucinating prices, stock, orders, or diagnoses. Respond ONLY in valid JSON." },
                            ...nativeTurns,
                            { role: "user", content: prompt }
                        ],
                        model: groqModel,
                        temperature: 0.1,
                        response_format: { type: "json_object" }
                    });
                    const parsed = this._stripAndParse(completion.choices[0].message.content);
                    if (this._isValidResponse(parsed)) {
                        if (span) span.generation({ name: `Groq-${groqModel}`, model: groqModel });
                        finalResponse = parsed;
                        break;
                    }
                } catch (e) {
                    lastError += `Groq(${groqModel}): ` + e.message + "; ";
                }
            }
        }

        if (!finalResponse && this.geminiModel) {
            try {
                const combinedPrompt = "SYSTEM: You are Dr. Saahil, an AI Pharmacist. Never fabricate prices, stock, diagnoses, or order confirmations. Respond ONLY in valid JSON.\n\n" + prompt;
                const result = await this.geminiModel.generateContent({
                    contents: [{ role: "user", parts: [{ text: combinedPrompt }] }],
                    generationConfig: { temperature: 0.1 }
                });
                const parsed = this._stripAndParse(result.response.text());
                if (this._isValidResponse(parsed)) {
                    if (span) span.generation({ name: "Gemini-2.5", model: "gemini-2.5-flash" });
                    finalResponse = parsed;
                }
            } catch (e) {
                lastError += "Gemini: " + e.message + "; ";
            }
        }

        if (!finalResponse && this.openrouterKey) {
            try {
                const response = await axios.post("https://openrouter.ai/api/v1/chat/completions", {
                    model: "deepseek/deepseek-chat",
                    temperature: 0.1,
                    messages: [
                        { role: "system", content: "You are Dr. Saahil, an AI Pharmacist. Maintain continuity with prior turns and never fabricate prices, stock, diagnoses, or order confirmations. Respond ONLY in valid JSON." },
                        ...nativeTurns,
                        { role: "user", content: prompt }
                    ],
                    response_format: { type: "json_object" }
                }, {
                    headers: { "Authorization": `Bearer ${this.openrouterKey}`, "Content-Type": "application/json" }
                });
                const parsed = this._stripAndParse(response.data?.choices?.[0]?.message?.content);
                if (this._isValidResponse(parsed)) finalResponse = parsed;
            } catch (e) {
                lastError += "OpenRouter: " + e.message + "; ";
            }
        }

        if (!finalResponse) {
            finalResponse = this._ruleBasedFallback(userMessage, limitedMeds, langInfo, userName, triage);
        }

        // Ensure deterministic triage fields and language metadata always match detected/selected language
        finalResponse.detectedLanguage = targetLang;
        if (!finalResponse.severity) {
            finalResponse.severity = triage.severity || "LOW";
        }
        if (triage.symptoms.length > 0 && (!finalResponse.symptoms || finalResponse.symptoms.length === 0)) {
            finalResponse.symptoms = triage.symptoms;
        }
        if (finalResponse.intent === 'SYMPTOM_QUERY' && !finalResponse.answer.toLowerCase().includes('diagnos') && !finalResponse.answer.toLowerCase().includes('disclaimer')) {
            finalResponse.answer += `\n\n*Note: This is general medication guidance, not a diagnosis. ${Rules.CLINICAL_SAFETY_PROTOCOLS.EMERGENCY_DISCLAIMER}*`;
        }
        if (webSources.length > 0 && ['SYMPTOM_QUERY', 'GENERAL_QUERY', 'FALLBACK'].includes(finalResponse.intent)) {
            finalResponse.sources = webSources;
        }

        if (span) span.end({ output: finalResponse });
        return finalResponse;
    }

    async processAction(actionType, actionData, userName, userLanguage = "English") {
        const paymentDetails = actionData?.payment ? ` (Method: ${actionData.payment.method}, Total: ₹${actionData.amount})` : "";
        const prompt = `# ROLE
You are Dr. Saahil, a Licensed Senior AI Pharmacist.
# CONTEXT
Action "${actionType}" was successful for ${userName}${paymentDetails}.
# TASK
Provide a warm, professional confirmation in ${userLanguage}.
- Congratulate them on their order and state delivery is expected in **30-45 minutes**.
- Mention they can track the status in "My Orders".
- ALWAYS include the short clinical disclaimer at the end.

# OUTPUT FORMAT (STRICT JSON)
{ 
  "answer": "Warm, reassuring message in ${userLanguage}.",
  "intent": "GENERAL_QUERY" 
}`;

        if (this.groq) {
            const groqModels = ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"];
            for (const model of groqModels) {
                try {
                    const completion = await this.groq.chat.completions.create({
                        messages: [
                            { role: "system", content: "You are Dr. Saahil. Respond ONLY in valid JSON blocks." },
                            { role: "user", content: prompt }
                        ],
                        model,
                        response_format: { type: "json_object" }
                    });
                    const parsed = this._stripAndParse(completion.choices[0].message.content);
                    if (parsed?.answer) {
                        if (!/disclaimer|वैद्यकीय निदान|चिकित्सकीय निदान/i.test(parsed.answer)) {
                            parsed.answer += "\n\n*DISCLAIMER: " + Rules.CLINICAL_SAFETY_PROTOCOLS.EMERGENCY_DISCLAIMER + "*";
                        }
                        return parsed;
                    }
                } catch (e) {}
            }
        }

        if (this.geminiModel) {
            try {
                const result = await this.geminiModel.generateContent("SYSTEM: You are Dr. Saahil. Respond ONLY in valid JSON.\n\n" + prompt);
                const parsed = this._stripAndParse(result.response.text());
                if (parsed?.answer) {
                    if (!/disclaimer|वैद्यकीय निदान|चिकित्सकीय निदान/i.test(parsed.answer)) {
                        parsed.answer += "\n\n*DISCLAIMER: " + Rules.CLINICAL_SAFETY_PROTOCOLS.EMERGENCY_DISCLAIMER + "*";
                    }
                    return parsed;
                }
            } catch (e) {}
        }

        return {
            answer: `Thank you, ${userName}! Your payment was successful and your order is now being processed. Our delivery partner will reach you in about 30-45 minutes.\n\n*DISCLAIMER: ${Rules.CLINICAL_SAFETY_PROTOCOLS.EMERGENCY_DISCLAIMER}*`,
            intent: "GENERAL_QUERY"
        };
    }

    async translateMessage(text, targetLanguage) {
        const prompt = `Translate to ${targetLanguage}: "${text}". Return ONLY translation.`;
        if (this.groq) {
            const groqModels = ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"];
            for (const model of groqModels) {
                try {
                    const completion = await this.groq.chat.completions.create({
                        messages: [{ role: "user", content: prompt }],
                        model
                    });
                    return completion.choices[0].message.content.trim();
                } catch (e) {}
            }
        }
        if (this.geminiModel) {
            try {
                const res = await this.geminiModel.generateContent(prompt);
                return res.response.text().trim();
            } catch (e) {}
        }
        return text;
    }

    static async translateMessage(text, targetLanguage) {
        const self = new ConversationalAgent();
        return self.translateMessage(text, targetLanguage);
    }
}

module.exports = new ConversationalAgent();
