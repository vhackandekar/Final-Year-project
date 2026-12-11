const axios = require('axios');
const { calculateDistanceKm } = require('./geoHelper');

const TAVILY_ENDPOINT = 'https://api.tavily.com/search';
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';

/**
 * Execute a web search via Tavily API with strict timeout and safe fallback.
 */
async function searchTavily(query, options = {}) {
    const apiKey = process.env.TAVILY_API_KEY;
    if (!apiKey || !query) return null;

    const {
        maxResults = 4,
        searchDepth = 'basic',
        includeDomains = [],
        topic = 'general'
    } = options;

    try {
        const payload = {
            api_key: apiKey,
            query: String(query).slice(0, 400),
            search_depth: searchDepth,
            include_answer: true,
            max_results: maxResults,
            topic
        };
        if (Array.isArray(includeDomains) && includeDomains.length > 0) {
            payload.include_domains = includeDomains;
        }

        const { data } = await axios.post(TAVILY_ENDPOINT, payload, { timeout: 7000 });
        const results = Array.isArray(data?.results)
            ? data.results.map(r => ({
                title: r.title || 'Source',
                url: r.url || '',
                content: String(r.content || '').slice(0, 450)
            }))
            : [];

        return {
            answer: data?.answer || '',
            results
        };
    } catch (err) {
        console.warn('[TAVILY_SEARCH_NOTICE]', err.message);
        return null;
    }
}

/**
 * Search trusted clinical sources via Tavily for unlisted medicines, side effects, or general health queries (FR8).
 */
async function searchMedicalKnowledge(query) {
    const trustedDomains = ['medlineplus.gov', 'drugs.com', 'nhs.uk', 'mayoclinic.org', 'who.int', '1mg.com'];
    let res = await searchTavily(query, {
        maxResults: 3,
        searchDepth: 'basic',
        includeDomains: trustedDomains
    });
    if (!res || (!res.answer && (!res.results || res.results.length === 0))) {
        res = await searchTavily(query, { maxResults: 3, searchDepth: 'basic' });
    }
    return res;
}

/**
 * Live geocoding + web context lookup for unlisted hospitals, doctors, or pharmacies outside seeded data (FR12).
 */
async function searchLocationsOnline(query, userCenter = { lat: 19.8885, lng: 74.4780 }) {
    const cleaned = String(query || '')
        .replace(/\b(where is|can you|show me|on map|the map|map|directions to|address of|locate|please)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const geoQuery = cleaned.toLowerCase().includes('kopargaon') || cleaned.toLowerCase().includes('maharashtra')
        ? cleaned
        : `${cleaned} Kopargaon Maharashtra India`;

    const [nominatimRes, tavilyRes] = await Promise.all([
        axios.get(NOMINATIM_ENDPOINT, {
            params: { q: geoQuery, format: 'json', addressdetails: 1, limit: 5, countrycodes: 'in' },
            headers: { 'User-Agent': 'AutonomousPharmacySystem-Kopargaon/1.0' },
            timeout: 6000
        }).then(r => r.data).catch(() => []),
        searchTavily(`${cleaned} Kopargaon Maharashtra address phone`, { maxResults: 3 })
    ]);

    const pins = Array.isArray(nominatimRes)
        ? nominatimRes.map(item => {
            const pLat = parseFloat(item.lat);
            const pLng = parseFloat(item.lon);
            return {
                name: (item.display_name || cleaned).split(',')[0].trim(),
                address: item.display_name || '',
                lat: pLat,
                lng: pLng,
                distanceKm: Number.isFinite(pLat) && Number.isFinite(pLng)
                    ? calculateDistanceKm(userCenter.lat, userCenter.lng, pLat, pLng)
                    : 0
            };
        }).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng))
        : [];

    return {
        pins,
        webSummary: tavilyRes?.answer || '',
        sources: tavilyRes?.results || []
    };
}

module.exports = {
    searchTavily,
    searchMedicalKnowledge,
    searchLocationsOnline
};
