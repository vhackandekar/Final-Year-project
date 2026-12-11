/**
 * Clinical Knowledge, Grounded Medication Guidance, Drug-Drug Interactions,
 * Alternatives, Triage Rules & Multilingual Lexicon
 *
 * Used for:
 *  - FR5: Marathi / Hindi / English & mixed Marathi-English language detection
 *  - FR6: Symptom & medicine entity extraction
 *  - FR8: Grounded medication guidance without diagnosing
 *  - FR9-FR11: Severity triage (LOW / MEDIUM / HIGH) & emergency keywords
 *  - FR18: Pharmacy safety limits
 *  - FR19: Drug-drug interaction checks
 *  - FR24: Out-of-stock alternative medicine suggestions
 */

const MEDICINE_CATALOG = [
    {
        key: 'dolo-650',
        name: 'Dolo 650',
        genericName: 'Paracetamol',
        strength: '650mg',
        dosage: '650mg',
        unitType: 'tablets',
        therapeuticClass: 'Analgesic / Antipyretic',
        alternatives: ['Paracetamol 500mg', 'Crocin Advance'],
        prescriptionRequired: false,
        isChronic: false,
        maxOrderQty: 5, // Aligns with Rules.js MAX_DOLO_650_QTY
        groundedGuidance: {
            indication: 'Fever and mild-to-moderate pain relief (headache, body ache).',
            standardAdultDose: '1 tablet every 6–8 hours after food; do not exceed 4g (approx. 6 tablets) in 24 hours.',
            warnings: 'Avoid combining with other paracetamol-containing medicines or alcohol to prevent liver strain.',
            nonDiagnosticNote: 'This is general medication guidance, not a medical diagnosis.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 120, price: 32, costPrice: 22, daysToExpiry: 280 },
            'PHARM-KPG-B': { stock: 95, price: 30, costPrice: 21, daysToExpiry: 320 },
            'PHARM-KPG-C': { stock: 60, price: 34, costPrice: 23, daysToExpiry: 210 },
            'PHARM-KPG-D': { stock: 0, price: 31, costPrice: 22, daysToExpiry: 190 }
        }
    },
    {
        key: 'paracetamol-500',
        name: 'Paracetamol 500mg',
        genericName: 'Paracetamol',
        strength: '500mg',
        dosage: '500mg',
        unitType: 'tablets',
        therapeuticClass: 'Analgesic / Antipyretic',
        alternatives: ['Dolo 650', 'Crocin Advance'],
        prescriptionRequired: false,
        isChronic: false,
        maxOrderQty: 10,
        groundedGuidance: {
            indication: 'Mild fever, headache, toothache, or mild body pain.',
            standardAdultDose: '1 tablet every 6 hours as needed after meals (max 8 tablets/day).',
            warnings: 'Do not stack with Dolo 650 or multi-symptom cold tablets containing paracetamol.',
            nonDiagnosticNote: 'This is general medication guidance, not a medical diagnosis.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 250, price: 20, costPrice: 12, daysToExpiry: 365 },
            'PHARM-KPG-B': { stock: 180, price: 18, costPrice: 11, daysToExpiry: 340 },
            'PHARM-KPG-C': { stock: 140, price: 22, costPrice: 13, daysToExpiry: 290 },
            'PHARM-KPG-D': { stock: 90, price: 19, costPrice: 12, daysToExpiry: 310 }
        }
    },
    {
        key: 'ibuprofen-400',
        name: 'Ibuprofen 400mg',
        genericName: 'Ibuprofen',
        strength: '400mg',
        dosage: '400mg',
        unitType: 'tablets',
        therapeuticClass: 'NSAID Pain Reliever',
        alternatives: ['Paracetamol 500mg', 'Dolo 650'],
        prescriptionRequired: false,
        isChronic: false,
        maxOrderQty: 6,
        groundedGuidance: {
            indication: 'Inflammatory pain, muscle sprain, dental pain, or fever.',
            standardAdultDose: '1 tablet every 8 hours strictly after food.',
            warnings: 'Avoid in gastric ulcers, kidney disease, pregnancy, or when taking blood thinners (Warfarin/Aspirin) or ACE inhibitors (Lisinopril).',
            nonDiagnosticNote: 'This is general medication guidance, not a medical diagnosis.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 80, price: 28, costPrice: 18, daysToExpiry: 250 },
            'PHARM-KPG-B': { stock: 45, price: 26, costPrice: 17, daysToExpiry: 220 },
            'PHARM-KPG-C': { stock: 0, price: 29, costPrice: 19, daysToExpiry: 180 },
            'PHARM-KPG-D': { stock: 60, price: 27, costPrice: 18, daysToExpiry: 270 }
        }
    },
    {
        key: 'amoxicillin-500',
        name: 'Amoxicillin 500mg',
        genericName: 'Amoxicillin',
        strength: '500mg',
        dosage: '500mg',
        unitType: 'capsules',
        therapeuticClass: 'Penicillin Antibiotic',
        alternatives: ['Azithromycin 500mg', 'Cefixime 200mg'],
        prescriptionRequired: true,
        isChronic: false,
        maxOrderQty: 3,
        groundedGuidance: {
            indication: 'Bacterial infections (respiratory, ENT, urinary) when prescribed by a doctor.',
            standardAdultDose: 'As prescribed (commonly 1 capsule every 8 hours for full prescribed course).',
            warnings: 'Requires a valid prescription. Inform a doctor if allergic to penicillin.',
            nonDiagnosticNote: 'Antibiotics require physician evaluation; this is guidance, not a diagnosis.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 40, price: 85, costPrice: 55, daysToExpiry: 200 },
            'PHARM-KPG-B': { stock: 0, price: 82, costPrice: 54, daysToExpiry: 180 },
            'PHARM-KPG-C': { stock: 25, price: 88, costPrice: 58, daysToExpiry: 160 },
            'PHARM-KPG-D': { stock: 30, price: 84, costPrice: 55, daysToExpiry: 215 }
        }
    },
    {
        key: 'azithromycin-500',
        name: 'Azithromycin 500mg',
        genericName: 'Azithromycin',
        strength: '500mg',
        dosage: '500mg',
        unitType: 'tablets',
        therapeuticClass: 'Macrolide Antibiotic',
        alternatives: ['Amoxicillin 500mg'],
        prescriptionRequired: true,
        isChronic: false,
        maxOrderQty: 2,
        groundedGuidance: {
            indication: 'Bacterial throat, chest, or sinus infections as prescribed by a doctor.',
            standardAdultDose: 'Typically once daily for 3–5 days strictly as prescribed.',
            warnings: 'Requires prescription. Avoid taking together with Ondansetron or QT-prolonging drugs without medical oversight.',
            nonDiagnosticNote: 'This is medication guidance only, not a diagnosis.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 50, price: 115, costPrice: 78, daysToExpiry: 240 },
            'PHARM-KPG-B': { stock: 65, price: 110, costPrice: 75, daysToExpiry: 260 },
            'PHARM-KPG-C': { stock: 35, price: 118, costPrice: 80, daysToExpiry: 195 },
            'PHARM-KPG-D': { stock: 40, price: 112, costPrice: 76, daysToExpiry: 230 }
        }
    },
    {
        key: 'metformin-500',
        name: 'Metformin 500mg',
        genericName: 'Metformin',
        strength: '500mg',
        dosage: '500mg',
        unitType: 'tablets',
        therapeuticClass: 'Antidiabetic (Biguanide)',
        alternatives: ['Glimepiride 1mg'],
        prescriptionRequired: true,
        isChronic: true,
        maxOrderQty: 6,
        groundedGuidance: {
            indication: 'Blood sugar management in Type 2 diabetes.',
            standardAdultDose: 'Take with or immediately after meals as directed by your physician.',
            warnings: 'Requires prescription. Monitor for stomach upset; avoid heavy alcohol intake.',
            nonDiagnosticNote: 'Chronic diabetes therapy requires physician supervision.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 100, price: 45, costPrice: 28, daysToExpiry: 300 },
            'PHARM-KPG-B': { stock: 130, price: 42, costPrice: 26, daysToExpiry: 330 },
            'PHARM-KPG-C': { stock: 75, price: 47, costPrice: 29, daysToExpiry: 240 },
            'PHARM-KPG-D': { stock: 80, price: 44, costPrice: 27, daysToExpiry: 280 }
        }
    },
    {
        key: 'lisinopril-10',
        name: 'Lisinopril 10mg',
        genericName: 'Lisinopril',
        strength: '10mg',
        dosage: '10mg',
        unitType: 'tablets',
        therapeuticClass: 'Antihypertensive (ACE Inhibitor)',
        alternatives: ['Amlodipine 5mg'],
        prescriptionRequired: true,
        isChronic: true,
        maxOrderQty: 6,
        groundedGuidance: {
            indication: 'High blood pressure and heart protection as prescribed.',
            standardAdultDose: 'Once daily at the same time each day as prescribed.',
            warnings: 'Requires prescription. Combining with NSAIDs (like Ibuprofen) or potassium supplements can reduce efficacy or stress kidneys.',
            nonDiagnosticNote: 'Blood pressure treatment must be guided by a licensed physician.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 70, price: 95, costPrice: 62, daysToExpiry: 310 },
            'PHARM-KPG-B': { stock: 85, price: 90, costPrice: 60, daysToExpiry: 295 },
            'PHARM-KPG-C': { stock: 50, price: 98, costPrice: 64, daysToExpiry: 210 },
            'PHARM-KPG-D': { stock: 60, price: 92, costPrice: 61, daysToExpiry: 275 }
        }
    },
    {
        key: 'omeprazole-20',
        name: 'Omeprazole 20mg',
        genericName: 'Omeprazole',
        strength: '20mg',
        dosage: '20mg',
        unitType: 'capsules',
        therapeuticClass: 'Proton Pump Inhibitor (Antacid)',
        alternatives: ['Pantoprazole 40mg'],
        prescriptionRequired: false,
        isChronic: false,
        maxOrderQty: 8,
        groundedGuidance: {
            indication: 'Acidity, heartburn, and acid reflux relief.',
            standardAdultDose: '1 capsule once daily 30 minutes before breakfast.',
            warnings: 'Avoid combining with Clopidogrel (use Pantoprazole instead if advised by doctor).',
            nonDiagnosticNote: 'Persistent acidity beyond 2 weeks should be evaluated by a doctor.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 140, price: 48, costPrice: 30, daysToExpiry: 350 },
            'PHARM-KPG-B': { stock: 110, price: 45, costPrice: 28, daysToExpiry: 320 },
            'PHARM-KPG-C': { stock: 90, price: 50, costPrice: 31, daysToExpiry: 260 },
            'PHARM-KPG-D': { stock: 85, price: 46, costPrice: 29, daysToExpiry: 300 }
        }
    },
    {
        key: 'pantoprazole-40',
        name: 'Pantoprazole 40mg',
        genericName: 'Pantoprazole',
        strength: '40mg',
        dosage: '40mg',
        unitType: 'tablets',
        therapeuticClass: 'Proton Pump Inhibitor (Antacid)',
        alternatives: ['Omeprazole 20mg'],
        prescriptionRequired: false,
        isChronic: false,
        maxOrderQty: 8,
        groundedGuidance: {
            indication: 'Gastritis, acid reflux, and stomach ulcer protection.',
            standardAdultDose: '1 tablet daily before breakfast.',
            warnings: 'Consult a doctor if symptoms include difficulty swallowing or severe abdominal pain.',
            nonDiagnosticNote: 'This is medication guidance only, not a medical diagnosis.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 160, price: 55, costPrice: 34, daysToExpiry: 340 },
            'PHARM-KPG-B': { stock: 120, price: 52, costPrice: 32, daysToExpiry: 330 },
            'PHARM-KPG-C': { stock: 100, price: 58, costPrice: 36, daysToExpiry: 280 },
            'PHARM-KPG-D': { stock: 95, price: 54, costPrice: 33, daysToExpiry: 315 }
        }
    },
    {
        key: 'cetirizine-10',
        name: 'Cetirizine 10mg',
        genericName: 'Cetirizine',
        strength: '10mg',
        dosage: '10mg',
        unitType: 'tablets',
        therapeuticClass: 'Antihistamine (Allergy)',
        alternatives: ['Loratadine 10mg'],
        prescriptionRequired: false,
        isChronic: false,
        maxOrderQty: 10,
        groundedGuidance: {
            indication: 'Sneezing, runny nose, skin itching, and seasonal allergies.',
            standardAdultDose: '1 tablet once daily, preferably at bedtime.',
            warnings: 'May cause mild drowsiness; avoid driving or alcohol after taking.',
            nonDiagnosticNote: 'This is general medication guidance, not a medical diagnosis.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 200, price: 18, costPrice: 10, daysToExpiry: 365 },
            'PHARM-KPG-B': { stock: 150, price: 16, costPrice: 9, daysToExpiry: 360 },
            'PHARM-KPG-C': { stock: 120, price: 19, costPrice: 11, daysToExpiry: 300 },
            'PHARM-KPG-D': { stock: 110, price: 17, costPrice: 10, daysToExpiry: 340 }
        }
    },
    {
        key: 'warfarin-5',
        name: 'Warfarin 5mg',
        genericName: 'Warfarin',
        strength: '5mg',
        dosage: '5mg',
        unitType: 'tablets',
        therapeuticClass: 'Anticoagulant (Blood Thinner)',
        alternatives: [],
        prescriptionRequired: true,
        isChronic: true,
        maxOrderQty: 3,
        groundedGuidance: {
            indication: 'Prevention of blood clots as prescribed by a cardiologist/physician.',
            standardAdultDose: 'Strictly follow physician INR-guided dose.',
            warnings: 'High bleeding risk with Aspirin, Ibuprofen, or herbal blood thinners.',
            nonDiagnosticNote: 'Requires close physician and lab monitoring.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 35, price: 75, costPrice: 50, daysToExpiry: 260 },
            'PHARM-KPG-B': { stock: 40, price: 72, costPrice: 48, daysToExpiry: 290 },
            'PHARM-KPG-C': { stock: 0, price: 76, costPrice: 51, daysToExpiry: 200 },
            'PHARM-KPG-D': { stock: 20, price: 74, costPrice: 49, daysToExpiry: 245 }
        }
    },
    {
        key: 'aspirin-75',
        name: 'Aspirin 75mg',
        genericName: 'Aspirin',
        strength: '75mg',
        dosage: '75mg',
        unitType: 'tablets',
        therapeuticClass: 'Antiplatelet / NSAID',
        alternatives: ['Clopidogrel 75mg'],
        prescriptionRequired: true,
        isChronic: true,
        maxOrderQty: 5,
        groundedGuidance: {
            indication: 'Cardiovascular clot prevention as prescribed.',
            standardAdultDose: 'Typically 1 tablet once daily after food if prescribed.',
            warnings: 'Do not combine with Warfarin or Ibuprofen without explicit physician approval due to bleeding risk.',
            nonDiagnosticNote: 'Cardiac preventive medicines require doctor review.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 110, price: 15, costPrice: 9, daysToExpiry: 320 },
            'PHARM-KPG-B': { stock: 95, price: 14, costPrice: 8, daysToExpiry: 340 },
            'PHARM-KPG-C': { stock: 70, price: 16, costPrice: 10, daysToExpiry: 280 },
            'PHARM-KPG-D': { stock: 80, price: 15, costPrice: 9, daysToExpiry: 300 }
        }
    },
    {
        key: 'ondansetron-4',
        name: 'Ondansetron 4mg',
        genericName: 'Ondansetron',
        strength: '4mg',
        dosage: '4mg',
        unitType: 'tablets',
        therapeuticClass: 'Antiemetic (Nausea / Vomiting)',
        alternatives: ['Domperidone 10mg'],
        prescriptionRequired: true,
        isChronic: false,
        maxOrderQty: 4,
        groundedGuidance: {
            indication: 'Control of nausea and vomiting as directed by a doctor.',
            standardAdultDose: '1 tablet every 8 hours as needed.',
            warnings: 'Avoid combining with Azithromycin due to additive heart rhythm (QT) risk.',
            nonDiagnosticNote: 'This is medication guidance, not a medical diagnosis.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 60, price: 48, costPrice: 32, daysToExpiry: 270 },
            'PHARM-KPG-B': { stock: 50, price: 45, costPrice: 30, daysToExpiry: 285 },
            'PHARM-KPG-C': { stock: 40, price: 50, costPrice: 33, daysToExpiry: 220 },
            'PHARM-KPG-D': { stock: 0, price: 47, costPrice: 31, daysToExpiry: 210 }
        }
    },
    {
        // Intentionally out-of-stock across all Kopargaon pharmacies for FR21 & FR24 testing
        key: 'crocin-advance',
        name: 'Crocin Advance',
        genericName: 'Paracetamol',
        strength: '500mg',
        dosage: '500mg',
        unitType: 'tablets',
        therapeuticClass: 'Analgesic / Antipyretic',
        alternatives: ['Paracetamol 500mg', 'Dolo 650'],
        prescriptionRequired: false,
        isChronic: false,
        maxOrderQty: 10,
        groundedGuidance: {
            indication: 'Fever and mild pain relief.',
            standardAdultDose: '1 tablet every 6 hours after food.',
            warnings: 'Do not combine with other Paracetamol products.',
            nonDiagnosticNote: 'This is general medication guidance, not a medical diagnosis.'
        },
        pharmacyInventory: {
            'PHARM-KPG-A': { stock: 0, price: 24, costPrice: 16, daysToExpiry: 200 },
            'PHARM-KPG-B': { stock: 0, price: 22, costPrice: 15, daysToExpiry: 200 },
            'PHARM-KPG-C': { stock: 0, price: 25, costPrice: 17, daysToExpiry: 200 },
            'PHARM-KPG-D': { stock: 0, price: 23, costPrice: 16, daysToExpiry: 200 }
        }
    }
];

const DRUG_INTERACTIONS = [
    {
        drugs: ['warfarin', 'aspirin'],
        severity: 'HIGH',
        risk: 'Severe internal bleeding risk when combining anticoagulants (Warfarin) with antiplatelets (Aspirin).',
        recommendation: 'Block automatic dispensing; requires explicit cardiologist/physician verification.'
    },
    {
        drugs: ['warfarin', 'ibuprofen'],
        severity: 'HIGH',
        risk: 'Major GI bleeding and elevated INR risk from combining Warfarin with NSAIDs (Ibuprofen).',
        recommendation: 'Flag and reject combination unless overridden by a licensed pharmacist/doctor.'
    },
    {
        drugs: ['ibuprofen', 'aspirin'],
        severity: 'MODERATE',
        risk: 'Increased stomach ulcer/bleeding risk and Ibuprofen can blunt low-dose Aspirin heart protection.',
        recommendation: 'Advise Paracetamol alternative or require pharmacist review.'
    },
    {
        drugs: ['ibuprofen', 'lisinopril'],
        severity: 'MODERATE',
        risk: 'NSAIDs (Ibuprofen) can reduce Lisinopril blood pressure control and increase kidney strain.',
        recommendation: 'Flag warning and suggest Paracetamol instead of Ibuprofen for pain.'
    },
    {
        drugs: ['azithromycin', 'ondansetron'],
        severity: 'HIGH',
        risk: 'Additive QT-interval prolongation risk (cardiac arrhythmia) when Azithromycin and Ondansetron are co-administered.',
        recommendation: 'Require pharmacist/physician override before fulfilling.'
    },
    {
        drugs: ['dolo 650', 'paracetamol'],
        severity: 'HIGH',
        risk: 'Duplicate Paracetamol (acetaminophen) ingredients can cause accidental hepatotoxicity / liver overdose.',
        recommendation: 'Warn user against taking both simultaneously.'
    },
    {
        drugs: ['paracetamol', 'crocin'],
        severity: 'HIGH',
        risk: 'Duplicate Paracetamol ingredients increase risk of liver toxicity.',
        recommendation: 'Warn user and prevent duplicate dispensing.'
    },
    {
        drugs: ['omeprazole', 'clopidogrel'],
        severity: 'HIGH',
        risk: 'Omeprazole inhibits CYP2C19 activation of Clopidogrel, reducing antiplatelet efficacy.',
        recommendation: 'Recommend Pantoprazole 40mg as a safer alternative after doctor check.'
    }
];

const TRIAGE_RULES = {
    HIGH: {
        keywords: [
            // English
            'chest pain', 'chest tightness', 'heart attack', 'can\'t breathe', 'cannot breathe',
            'difficulty breathing', 'shortness of breath', 'breathless', 'unconscious', 'fainted',
            'seizure', 'fits', 'stroke', 'paralysis', 'slurred speech', 'severe bleeding',
            'heavy bleeding', 'coughing blood', 'vomiting blood', 'suicide', 'overdose', 'poison',
            'anaphylaxis', 'throat swelling', 'crushing pain',
            // Hindi / Hinglish
            'सीने में दर्द', 'छाती में दर्द', 'सांस लेने में तकलीफ', 'सांस फूलना', 'बेहोश', 'खून की उल्टी',
            'sine me dard', 'seene mein dard', 'saans lene me dikkat', 'behosh',
            // Marathi / Romanized Marathi
            'छातीत दुखणे', 'छातीत दुखत', 'श्वास घ्यायला त्रास', 'श्वास लागत नाही', 'बेशुद्ध', 'रक्ताची उलटी',
            'chhatit dukhne', 'chhatit dukhat', 'shwas ghyayla tras', 'shwas lagat nahi', 'beshuddha'
        ],
        action: 'EMERGENCY_REFERRAL',
        ambulancePrompt: 'Seek emergency care immediately — call 108 Ambulance or visit the nearest hospital right away.'
    },
    MEDIUM: {
        keywords: [
            'high fever', 'persistent fever', 'vomiting', 'diarrhea', 'diarrhoea', 'infection',
            'migraine', 'wheezing', 'asthma', 'dizziness', 'palpitations', 'blood pressure',
            'sugar high', 'rash spreading', 'ear pain', 'urinary burning',
            'तेज बुखार', 'उल्टी', 'दस्त', 'चक्कर',
            'जास्त ताप', 'उलट्या', 'जुलाब', 'चक्कर येणे', 'taap jast', 'ultya', 'julab', 'chakkar'
        ],
        advice: 'Monitor symptoms closely, stay hydrated, and consult a doctor if symptoms persist beyond 24–48 hours or worsen.'
    },
    LOW: {
        keywords: [
            'mild fever', 'fever', 'headache', 'cold', 'cough', 'sore throat', 'acidity',
            'heartburn', 'gas', 'mild pain', 'body ache', 'allergy', 'sneezing', 'runny nose',
            'हल्का बुखार', 'सिर दर्द', 'जुकाम', 'खांसी', 'एसिडिटी',
            'ताप', 'डोकेदुखी', 'सर्दी', 'खोकला', 'पोटात जळजळ', 'taap', 'dokedukhi', 'sardi', 'khokla'
        ],
        advice: 'Rest, hydrate well, and consider standard OTC symptom relief if you have no allergies or interacting conditions.'
    }
};

const LANGUAGE_LEXICON = {
    marathiDevanagariMarkers: [
        'आहे', 'नाही', 'मला', 'माझ्या', 'पाहिजे', 'हवी', 'हवे', 'गोळी', 'गोळ्या',
        'औषध', 'दुखत', 'दुखणे', 'ताप', 'सर्दी', 'खोकला', 'डोकेदुखी', 'छातीत', 'कसे', 'घ्यायचे', 'किंमत'
    ],
    hindiDevanagariMarkers: [
        'है', 'नहीं', 'मुझे', 'मेरा', 'चाहिए', 'दवा', 'दवाई', 'गोली', 'गोलियां',
        'दर्द', 'बुखार', 'जुकाम', 'खांसी', 'सिर', 'सीने', 'कैसे', 'लेना', 'कितना'
    ],
    marathiRomanizedMarkers: [
        'mala', 'majhya', 'pahije', 'havi', 'hava', 'havey', 'aahe', 'ahe', 'goli', 'golya', 'aushadh',
        'dukhat', 'dukhne', 'taap', 'dokedukhi', 'chhatit', 'kasa', 'kase', 'ghyaychi', 'krupaya', 'ho'
    ],
    hindiRomanizedMarkers: [
        'mujhe', 'chahiye', 'dawai', 'dawa', 'dard', 'bukhar', 'jukam', 'khansi',
        'kaise', 'lena', 'kitna', 'batao', 'kya', 'hai', 'nahi', 'seene'
    ]
};

module.exports = {
    MEDICINE_CATALOG,
    DRUG_INTERACTIONS,
    TRIAGE_RULES,
    LANGUAGE_LEXICON
};
