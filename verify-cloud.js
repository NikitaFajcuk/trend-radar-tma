// Cloud & Telegram Bot Verification Script for TrendRadar
import https from 'node:https';
import http from 'node:http';

const BASE_URL = 'https://trend-radar-tma.onrender.com';
const BOT_TOKEN = '9131153133:AAEFm10FDKYTN_YOjU2pU3hLN7u6h6jduHk';
const TG_API = `https://api.telegram.org/bot${BOT_TOKEN}`;

async function request(url, options = {}) {
    const start = performance.now();
    let ttfb = null;
    return new Promise((resolve, reject) => {
        const parsed = new URL(url);
        const req = https.request(parsed, {
            method: options.method || 'GET',
            headers: options.headers || {},
            timeout: options.timeout || 30000,
        }, (res) => {
            ttfb = performance.now() - start;
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => {
                const total = performance.now() - start;
                const body = Buffer.concat(chunks).toString('utf-8');
                resolve({
                    status: res.statusCode,
                    statusText: res.statusMessage,
                    headers: res.headers,
                    ttfb,
                    total,
                    body,
                    size: Buffer.byteLength(body)
                });
            });
        });

        req.on('error', (err) => {
            const total = performance.now() - start;
            resolve({
                error: err.message,
                total,
                status: 0
            });
        });

        req.on('timeout', () => {
            req.destroy();
            resolve({
                error: 'TIMEOUT',
                total: performance.now() - start,
                status: 0
            });
        });

        req.end();
    });
}

async function run() {
    console.log('=== 1. LIVE CLOUD DEPLOYMENT VERIFICATION ===');
    const endpoints = [
        '/',
        '/api/trends',
        '/api/trends/more'
    ];

    for (const ep of endpoints) {
        console.log(`\nTesting GET ${BASE_URL}${ep}...`);
        const res = await request(`${BASE_URL}${ep}`);
        if (res.error) {
            console.log(`FAILED: ${res.error} (${res.total.toFixed(1)}ms)`);
            continue;
        }
        console.log(`Status: ${res.status} ${res.statusText}`);
        console.log(`TTFB: ${res.ttfb.toFixed(1)}ms | Total Duration: ${res.total.toFixed(1)}ms | Size: ${res.size} bytes`);
        console.log(`CORS headers:`);
        console.log(`  access-control-allow-origin: ${res.headers['access-control-allow-origin'] || 'NONE'}`);
        console.log(`  access-control-allow-methods: ${res.headers['access-control-allow-methods'] || 'NONE'}`);
        console.log(`  access-control-allow-headers: ${res.headers['access-control-allow-headers'] || 'NONE'}`);
        console.log(`Content-Type: ${res.headers['content-type']}`);
        console.log(`Server / Hosting headers:`);
        console.log(`  cf-ray: ${res.headers['cf-ray'] || 'N/A'}`);
        console.log(`  x-render-origin-server: ${res.headers['x-render-origin-server'] || 'N/A'}`);
        console.log(`  server: ${res.headers['server'] || 'N/A'}`);

        if (res.headers['content-type'] && res.headers['content-type'].includes('application/json')) {
            try {
                const parsed = JSON.parse(res.body);
                console.log(`JSON Payload valid!`);
                if (Array.isArray(parsed)) {
                    console.log(`Array length: ${parsed.length}`);
                    if (parsed.length > 0) {
                        console.log(`Sample item keys: ${Object.keys(parsed[0]).join(', ')}`);
                    }
                } else if (typeof parsed === 'object') {
                    console.log(`Keys: ${Object.keys(parsed).join(', ')}`);
                    if (parsed.trends) {
                        console.log(`trends length: ${parsed.trends.length}`);
                    }
                }
            } catch (e) {
                console.log(`JSON parse error: ${e.message}`);
                console.log(`Snippet: ${res.body.slice(0, 200)}`);
            }
        } else {
            console.log(`HTML/Text snippet: ${res.body.slice(0, 200).replace(/\s+/g, ' ')}`);
        }
    }

    console.log('\n=== 2. TELEGRAM BOT CONFIGURATION VERIFICATION ===');
    const tgMethods = ['getMe', 'getChatMenuButton', 'getWebhookInfo'];
    for (const m of tgMethods) {
        console.log(`\nCalling ${m}...`);
        const res = await request(`${TG_API}/${m}`);
        if (res.error) {
            console.log(`FAILED: ${res.error}`);
            continue;
        }
        console.log(`Status: ${res.status}`);
        try {
            const data = JSON.parse(res.body);
            console.log(JSON.stringify(data, null, 2));
        } catch (e) {
            console.log(res.body);
        }
    }

    console.log('\n=== 3. COLD START & UPTIME ANALYSIS ===');
    console.log('Sending 3 sequential requests to evaluate warm latency vs cold start...');
    for (let i = 1; i <= 3; i++) {
        const res = await request(`${BASE_URL}/api/trends`);
        console.log(`Probe #${i}: status=${res.status}, TTFB=${res.ttfb?.toFixed(1)}ms, total=${res.total.toFixed(1)}ms`);
    }

    console.log('\n=== 4. STRESS TEST (10 CONCURRENT REQUESTS) ===');
    console.log('Dispatching 10 concurrent requests to /api/trends...');
    const t0 = performance.now();
    const promises = Array.from({ length: 10 }, (_, i) => 
        request(`${BASE_URL}/api/trends`).then(r => ({ idx: i + 1, ...r }))
    );
    const results = await Promise.all(promises);
    const totalWallTime = performance.now() - t0;

    const successful = results.filter(r => r.status === 200);
    const failed = results.filter(r => r.status !== 200);
    const totals = results.map(r => r.total).sort((a, b) => a - b);
    const ttfbs = results.map(r => r.ttfb || 0).sort((a, b) => a - b);

    const p50 = totals[Math.floor(totals.length * 0.5)];
    const p95 = totals[Math.floor(totals.length * 0.95)];
    const min = totals[0];
    const max = totals[totals.length - 1];
    const avg = totals.reduce((a, b) => a + b, 0) / totals.length;

    console.log(`\nStress Test Results:`);
    console.log(`Total Wall Time: ${totalWallTime.toFixed(1)}ms`);
    console.log(`Successful (200 OK): ${successful.length} / 10`);
    console.log(`Failed: ${failed.length} / 10`);
    console.log(`Latency Percentiles:`);
    console.log(`  Min: ${min.toFixed(1)}ms`);
    console.log(`  Max: ${max.toFixed(1)}ms`);
    console.log(`  Avg: ${avg.toFixed(1)}ms`);
    console.log(`  p50: ${p50.toFixed(1)}ms`);
    console.log(`  p95: ${p95.toFixed(1)}ms`);

    results.forEach(r => {
        console.log(`  Req #${r.idx}: status=${r.status}, TTFB=${r.ttfb?.toFixed(1)}ms, Total=${r.total.toFixed(1)}ms, Size=${r.size}`);
    });
}

run();
