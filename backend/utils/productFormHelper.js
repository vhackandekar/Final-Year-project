/**
 * Product-form-aware unit labels and realistic dosage examples for conversational slot-filling.
 */
function detectDosageForm(medicineName = '', unitType = '') {
    const combined = `${medicineName || ''} ${unitType || ''}`.toLowerCase();
    if (/\b(eye\s*drops?|ear\s*drops?|nasal\s*drops?|drops?|ophthalmic|otic)\b/i.test(combined)) return 'DROPS';
    if (/\b(syrup|syp|suspension|susp|liquid|solution|tonic)\b/i.test(combined)) return 'SYRUP';
    if (/\b(ointment|oint|cream|gel|lotion|paste|spray)\b/i.test(combined)) return 'TOPICAL';
    if (/\b(inhaler|rotacap|respule|puff|nebuli)\b/i.test(combined)) return 'INHALER';
    if (/\b(injection|inj|vial|ampoule)\b/i.test(combined)) return 'INJECTION';
    if (/\b(capsule|capsules|cap|caps)\b/i.test(combined)) return 'CAPSULE';
    return 'TABLET';
}

const FORM_PROMPTS = {
    DROPS: {
        English: {
            qtyLabel: 'bottles',
            dosageExample: '1-2 drops twice a day in the affected eye, or as directed by your doctor'
        },
        Marathi: {
            qtyLabel: 'बॉटल्स',
            dosageExample: 'प्रभावित डोळ्यात दिवसातून 2 वेळा 1-2 थेंब, किंवा डॉक्टरांच्या सल्ल्यानुसार'
        },
        Hindi: {
            qtyLabel: 'बोतलें',
            dosageExample: 'प्रभावित आँख में दिन में 2 बार 1-2 बूँदें, या डॉक्टर के निर्देशानुसार'
        }
    },
    SYRUP: {
        English: {
            qtyLabel: 'bottles',
            dosageExample: '5 ml twice daily after food, or as directed by your doctor'
        },
        Marathi: {
            qtyLabel: 'बॉटल्स',
            dosageExample: 'जेवणानंतर दिवसातून 2 वेळा 5 ml, किंवा डॉक्टरांच्या सल्ल्यानुसार'
        },
        Hindi: {
            qtyLabel: 'बोतलें',
            dosageExample: 'खाने के बाद दिन में 2 बार 5 ml, या डॉक्टर के निर्देशानुसार'
        }
    },
    TOPICAL: {
        English: {
            qtyLabel: 'tubes/packs',
            dosageExample: 'apply thinly twice daily on the affected area, or as directed by your doctor'
        },
        Marathi: {
            qtyLabel: 'ट्यूब्ज',
            dosageExample: 'प्रभावित भागावर दिवसातून 2 वेळा हलकेच लावावे, किंवा डॉक्टरांच्या सल्ल्यानुसार'
        },
        Hindi: {
            qtyLabel: 'ट्यूब',
            dosageExample: 'प्रभावित हिस्से पर दिन में 2 बार हल्के से लगाएँ, या डॉक्टर के निर्देशानुसार'
        }
    },
    INHALER: {
        English: {
            qtyLabel: 'inhalers/packs',
            dosageExample: '1-2 puffs twice daily or as needed, as directed by your doctor'
        },
        Marathi: {
            qtyLabel: 'इनहेलर/पॅक',
            dosageExample: 'दिवसातून 2 वेळा 1-2 पफ किंवा डॉक्टरांच्या सल्ल्यानुसार'
        },
        Hindi: {
            qtyLabel: 'इनहेलर/पैक',
            dosageExample: 'दिन में 2 बार 1-2 पफ या डॉक्टर के निर्देशानुसार'
        }
    },
    INJECTION: {
        English: {
            qtyLabel: 'vials/units',
            dosageExample: 'dose schedule as directed by your doctor'
        },
        Marathi: {
            qtyLabel: 'व्हायल्स/युनिट्स',
            dosageExample: 'डॉक्टरांनी सांगितलेल्या वेळापत्रकानुसार'
        },
        Hindi: {
            qtyLabel: 'वायल/यूनिट',
            dosageExample: 'डॉक्टर द्वारा बताए गए समय और खुराक के अनुसार'
        }
    },
    CAPSULE: {
        English: {
            qtyLabel: 'capsules',
            dosageExample: '1 capsule per day, twice daily 1-0-1 after food, or as directed by your doctor'
        },
        Marathi: {
            qtyLabel: 'कॅप्सूल',
            dosageExample: 'दररोज 1 कॅप्सूल, 1-0-1 जेवणानंतर, किंवा डॉक्टरांच्या सल्ल्यानुसार'
        },
        Hindi: {
            qtyLabel: 'कैप्सूल',
            dosageExample: 'दिन में 1 कैप्सूल, 1-0-1 खाने के बाद, या डॉक्टर के निर्देशानुसार'
        }
    },
    TABLET: {
        English: {
            qtyLabel: 'tablets/units',
            dosageExample: '1 tablet per day, twice daily 1-0-1 after food, or as directed by your doctor'
        },
        Marathi: {
            qtyLabel: 'गोळ्या/युनिट',
            dosageExample: 'दिवसातून 1 वेळा, सकाळ-संध्याकाळ 1-0-1 जेवणानंतर, किंवा डॉक्टरांच्या सल्ल्यानुसार'
        },
        Hindi: {
            qtyLabel: 'गोलियाँ/यूनिट',
            dosageExample: 'दिन में 1 बार, खाने के बाद सुबह-शाम 1-0-1, या डॉक्टर के निर्देशानुसार'
        }
    }
};

function getProductFormPromptMeta(medicineName = '', unitType = '', lang = 'English') {
    const form = detectDosageForm(medicineName, unitType);
    const lowerLang = String(lang || '').toLowerCase();
    const langKey = lowerLang.includes('marathi')
        ? 'Marathi'
        : (lowerLang.includes('hindi') ? 'Hindi' : 'English');
    return {
        form,
        ...FORM_PROMPTS[form][langKey]
    };
}

module.exports = {
    detectDosageForm,
    getProductFormPromptMeta
};
