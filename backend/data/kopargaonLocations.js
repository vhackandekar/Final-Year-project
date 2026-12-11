/**
 * Collected Geospatial & Healthcare Data for Kopargaon, Ahilyanagar (Maharashtra - 423601)
 * Used for:
 *  - FR11 & FR12: Nearby Hospital & Doctor Discovery + Ambulance Emergency Triage
 *  - FR2, FR21-FR25: Connected Multi-Pharmacy Stock, Distance Ranking & Selection
 *  - FR4: Map Rendering in Chat (Leaflet / OpenStreetMap)
 */

const KOPARGAON_LANDMARKS = [
    {
        id: 'bus-stand',
        name: 'Kopargaon Bus Stand (Town Center)',
        area: 'Central Kopargaon',
        lat: 19.8885,
        lng: 74.4780
    },
    {
        id: 'laxmi-nagar',
        name: 'Laxmi Nagar / Tehsil Office Area',
        area: 'Laxmi Nagar',
        lat: 19.8831,
        lng: 74.4694
    },
    {
        id: 'gandhi-nagar',
        name: 'Gandhi Nagar',
        area: 'Gandhi Nagar',
        lat: 19.8775,
        lng: 74.4723
    },
    {
        id: 'gurudwara-road',
        name: 'Gurudwara Road / Main Market',
        area: 'Gurudwara Road',
        lat: 19.8833,
        lng: 74.4775
    },
    {
        id: 'police-station',
        name: 'Police Station Road / Kopargaon Bet',
        area: 'Police Station Rd',
        lat: 19.8787,
        lng: 74.4791
    },
    {
        id: 'sanjivani',
        name: 'Sanjivani College / Station Road',
        area: 'Station Road',
        lat: 19.9019,
        lng: 74.4943
    },
    {
        id: 'railway-station',
        name: 'Kopargaon Railway Station (KPG)',
        area: 'Ambika Nagar / KPG',
        lat: 19.9034,
        lng: 74.5035
    },
    {
        id: 'kokamthan',
        name: 'Kokamthan (Shirdi–Kopargaon Highway)',
        area: 'Kokamthan',
        lat: 19.8635,
        lng: 74.5185
    }
];

const KOPARGAON_HOSPITALS = [
    {
        name: 'Rural Hospital, Kopargaon (Government Hospital)',
        type: 'HOSPITAL',
        specialty: '24/7 Emergency, Trauma & General Medicine',
        emergency24x7: true,
        phone: '02423-221020',
        alternatePhone: '02423-295195',
        ambulanceNumber: '108',
        address: 'Laxmi Nagar, Near Tehsil Karyalaya, Kopargaon, Maharashtra 423601',
        city: 'Kopargaon',
        location: {
            type: 'Point',
            coordinates: [74.4702, 19.8835] // [lng, lat]
        }
    },
    {
        name: 'Saijyoti Hospital',
        type: 'HOSPITAL',
        specialty: 'Multispeciality & Cardiac/Emergency Care',
        emergency24x7: true,
        phone: '02423-224450',
        alternatePhone: '7249683068',
        ambulanceNumber: '108',
        address: 'Chh. Sambhaji Maharaj Chowk, Indira Path, Dharangaon Rd, Kopargaon 423601',
        city: 'Kopargaon',
        location: {
            type: 'Point',
            coordinates: [74.4754, 19.8826]
        }
    },
    {
        name: 'Phadke Multispeciality Hospital',
        type: 'HOSPITAL',
        specialty: 'Multispeciality, General Surgery & ENT',
        emergency24x7: true,
        phone: '9822433647',
        alternatePhone: '02423-226799',
        ambulanceNumber: '108',
        address: 'Near Gautam Bank, Dharangaon Road, Kopargaon 423601',
        city: 'Kopargaon',
        location: {
            type: 'Point',
            coordinates: [74.4738, 19.8842]
        }
    },
    {
        name: 'Kothari Hospital',
        type: 'HOSPITAL',
        specialty: 'Multispeciality & Acute Medical Care',
        emergency24x7: true,
        phone: '9890016796',
        ambulanceNumber: '108',
        address: 'Shri Ram Mandir Road, Chh. Sambhaji Maharaj Chowk, Kopargaon 423601',
        city: 'Kopargaon',
        location: {
            type: 'Point',
            coordinates: [74.4731, 19.8850]
        }
    },
    {
        name: 'Adik Children Hospital',
        type: 'DOCTOR',
        specialty: 'Pediatrics & Child Emergency Care',
        emergency24x7: false,
        phone: '8830349757',
        alternatePhone: '9921189911',
        ambulanceNumber: '108',
        address: 'Behind Panchayat Samiti, Gurudwara Road, Kopargaon 423601',
        city: 'Kopargaon',
        location: {
            type: 'Point',
            coordinates: [74.4775, 19.8833]
        }
    },
    {
        name: 'Renuka Orthopedic Clinic',
        type: 'DOCTOR',
        specialty: 'Orthopedic, Bone & Trauma Care',
        emergency24x7: false,
        phone: '9422664376',
        ambulanceNumber: '108',
        address: 'Sambhaji Chowk, Indira Path, 13 Bunglow Area, Kopargaon 423601',
        city: 'Kopargaon',
        location: {
            type: 'Point',
            coordinates: [74.4761, 19.8819]
        }
    },
    {
        name: 'Atma Malik Hospital',
        type: 'HOSPITAL',
        specialty: 'Multispeciality & Highway Trauma Care',
        emergency24x7: true,
        phone: '9423942888',
        alternatePhone: '7030940967',
        ambulanceNumber: '108',
        address: 'Shirdi–Kopargaon Highway, Kokamthan, Taluka Kopargaon 423601',
        city: 'Kopargaon',
        location: {
            type: 'Point',
            coordinates: [74.5185, 19.8635]
        }
    }
];

const KOPARGAON_PHARMACIES = [
    {
        code: 'PHARM-KPG-A',
        name: 'Vilas Medical & General Stores',
        address: 'Near Bhaji Market, Gurudwara Road, Kopargaon 423601',
        city: 'Kopargaon',
        phone: '02423-223110',
        rating: 4.7,
        isOpen24x7: false,
        deliveryMinutes: 25,
        location: {
            type: 'Point',
            coordinates: [74.4775, 19.8833] // Central Market / Gurudwara Rd
        },
        rules: {
            maxOtcQtyPerOrder: 10,
            maxControlledQtyPerOrder: 5,
            requirePrescriptionAboveQty: 6,
            blockOutOfStock: true
        }
    },
    {
        code: 'PHARM-KPG-B',
        name: 'Sanket Medical (24x7)',
        address: 'Near Mulay Hospital, Gandhi Nagar, Kopargaon 423601',
        city: 'Kopargaon',
        phone: '02423-224890',
        rating: 4.8,
        isOpen24x7: true,
        deliveryMinutes: 20,
        location: {
            type: 'Point',
            coordinates: [74.4723, 19.8775] // Gandhi Nagar
        },
        rules: {
            maxOtcQtyPerOrder: 15,
            maxControlledQtyPerOrder: 5,
            requirePrescriptionAboveQty: 10,
            blockOutOfStock: true
        }
    },
    {
        code: 'PHARM-KPG-C',
        name: 'Om Jay Janardhan Medical & General Stores',
        address: 'Station Road, Ambika Nagar (Opp. Sanjivani Gate), Kopargaon 423601',
        city: 'Kopargaon',
        phone: '02423-225412',
        rating: 4.4,
        isOpen24x7: false,
        deliveryMinutes: 30,
        location: {
            type: 'Point',
            coordinates: [74.4892, 19.9038] // Station Rd / Ambika Nagar
        },
        rules: {
            maxOtcQtyPerOrder: 8,
            maxControlledQtyPerOrder: 3,
            requirePrescriptionAboveQty: 5,
            blockOutOfStock: true
        }
    },
    {
        code: 'PHARM-KPG-D',
        name: 'Aaradhya Medical (24x7)',
        address: 'Near Swami Samarth Kendra, Police Station Road, Kopargaon Bet 423601',
        city: 'Kopargaon',
        phone: '02423-226015',
        rating: 4.5,
        isOpen24x7: true,
        deliveryMinutes: 25,
        location: {
            type: 'Point',
            coordinates: [74.4791, 19.8787] // Kopargaon Police Station Road
        },
        rules: {
            maxOtcQtyPerOrder: 10,
            maxControlledQtyPerOrder: 5,
            requirePrescriptionAboveQty: 6,
            blockOutOfStock: true
        }
    }
];

module.exports = {
    KOPARGAON_LANDMARKS,
    KOPARGAON_HOSPITALS,
    KOPARGAON_PHARMACIES
};
