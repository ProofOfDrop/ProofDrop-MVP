// api/score.js
// Vercel serverless function (CommonJS)
// Requires these environment variables set in your deployment:
// COVALENT_KEY, MORALIS_KEY (optional), ZAPPER_KEY (optional), DEBANK_KEY (optional)
// THEGRAPH_AIRDROP_ENDPOINTS (optional JSON string with keys "airdrops" and/or "governance")
const cache = new Map();
const CACHE_TTL_MS = 1000 * 60 * 1; // 1 minute cache for MVP

const normalize = (value, min, max) => {
  if (isNaN(value) || value <= min) return 0;
  if (value >= max) return 1;
  return (value - min) / (max - min);
};

module.exports = async (req, res) => {
  // Basic CORS handling for browser widget usage
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  try {
    const body = req.method === 'GET' ? req.query : req.body || {};
    const wallet = (body.wallet || '').trim();
    if (!wallet || !wallet.startsWith('0x')) return res.status(400).json({ error: 'missing or invalid wallet' });

    // Check cache
    const cacheKey = wallet.toLowerCase();
    const now = Date.now();
    const cached = cache.get(cacheKey);
    if (cached && now - cached.t < CACHE_TTL_MS) {
      return res.json({ ...cached.v, cached: true });
    }

    // Load env vars
    const COVALENT_KEY = process.env.COVALENT_KEY || '';
    const MORALIS_KEY = process.env.MORALIS_KEY || '';
    const ZAPPER_KEY = process.env.ZAPPER_KEY || '';
    const DEBANK_KEY = process.env.DEBANK_KEY || '';
    let THEGRAPH_ENDPOINTS = {};
    try { THEGRAPH_ENDPOINTS = JSON.parse(process.env.THEGRAPH_AIRDROP_ENDPOINTS || '{}'); } catch(e){ THEGRAPH_ENDPOINTS = {}; }

    const result = { wallet, metrics: {}, raw: {}, score: 0, badge: null };

    // 1) Covalent (if present)
    if (COVALENT_KEY) {
      try {
        // Using chain id 1 (Ethereum mainnet) for MVP; extend later for multi-chain support
        const txUrl = `https://api.covalenthq.com/v1/1/address/${wallet}/transfers_v2/?key=${COVALENT_KEY}`;
        const balUrl = `https://api.covalenthq.com/v1/1/address/${wallet}/balances_v2/?key=${COVALENT_KEY}`;
        const [txRes, balRes] = await Promise.all([fetch(txUrl), fetch(balUrl)]);
        const txJson = await txRes.json();
        const balJson = await balRes.json();
        const txs = txJson?.data?.items || [];
        const balances = balJson?.data?.items || [];

        const txCount = txs.length;
        const firstTxTs = txs.length ? Math.min(...txs.map(t => new Date(t.block_signed_at).getTime())) : null;
        const walletAgeDays = firstTxTs ? Math.floor((Date.now() - firstTxTs) / (1000*60*60*24)) : 0;

        let totalGas = 0;
        try {
          totalGas = txs.reduce((acc,t) => acc + (Number(t.gas_offered) || 0) * (Number(t.gas_price) || 0), 0);
        } catch(e) {
          totalGas = txs.length * 1e9;
        }

        const tokenCount = balances.filter(b => (b.type === 'cryptocurrency' || b.type === 'token')).length;
        const nftCount = balances.filter(b => b.type === 'nft').length;

        result.raw.covalent = { txCount, walletAgeDays, totalGas, tokenCount, nftCount };
        result.metrics.walletAgeDays = walletAgeDays;
        result.metrics.tokenCount = tokenCount;
        result.metrics.nftCount = nftCount;
        result.metrics.txCount = txCount;
        result.metrics.totalGas = totalGas;
      } catch(e) {
        console.warn('Covalent error', e.message);
      }
    }

    // 2) The Graph (airdrops)
    if (THEGRAPH_ENDPOINTS.airdrops) {
      try {
        const q = {
          query: `query($wallet: String!) { airdropClaims(where:{claimer: $wallet}) { id } }`,
          variables: { wallet: wallet.toLowerCase() }
        };
        const tgRes = await fetch(THEGRAPH_ENDPOINTS.airdrops, { method: 'POST', body: JSON.stringify(q), headers: { 'Content-Type': 'application/json' }});
        const tgJson = await tgRes.json();
        const claims = (tgJson?.data?.airdropClaims || []).length;
        result.raw.thegraph_airdrops = { claims };
        result.metrics.airdrops = claims;
      } catch(e) { console.warn('TheGraph airdrops error', e.message); }
    }

    // 3) The Graph (governance)
    if (THEGRAPH_ENDPOINTS.governance) {
      try {
        const q = {
          query: `query($wallet: String!) { votes(where:{voter:$wallet}) { id } }`,
          variables: { wallet: wallet.toLowerCase() }
        };
        const tgRes = await fetch(THEGRAPH_ENDPOINTS.governance, { method: 'POST', body: JSON.stringify(q), headers: { 'Content-Type': 'application/json' }});
        const tgJson = await tgRes.json();
        const votes = (tgJson?.data?.votes || []).length;
        result.raw.thegraph_gov = { votes };
        result.metrics.governanceVotes = votes;
      } catch(e) { console.warn('TheGraph gov error', e.message); }
    }

    // 4) Moralis (optional)
    if (MORALIS_KEY) {
      try {
        const moralisUrl = `https://deep-index.moralis.io/api/v2/${wallet}/erc20`;
        const mRes = await fetch(moralisUrl, { headers: { 'X-API-Key': MORALIS_KEY }});
        const mJson = await mRes.json();
        result.raw.moralis = { tokenAssets: (mJson||[]).length };
        result.metrics.moralisTokens = (mJson||[]).length;
      } catch(e) { console.warn('Moralis error', e.message); }
    }

    # 5) Zapper / DeBank for DeFi exposure
    if (process.env.ZAPPER_KEY) {
      try {
        const zUrl = `https://api.zapper.fi/v1/protocols/balances?addresses[]=${wallet}&api_key=${process.env.ZAPPER_KEY}`;
        const zRes = await fetch(zUrl);
        const zJson = await zRes.json();
        const totalProtocols = (zJson?.[0]?.protocols || []).length || 0;
        result.raw.zapper = { totalProtocols };
        result.metrics.defiProtocols = totalProtocols;
      } catch(e) { console.warn('Zapper error', e.message); }
    } else if (process.env.DEBANK_KEY) {
      try {
        const dbUrl = `https://pro-openapi.debank.com/v1/user/portfolio?id=${wallet}`;
        const dbRes = await fetch(dbUrl, { headers: { 'AccessKey': process.env.DEBANK_KEY }});
        const dbJson = await dbRes.json();
        const hasDeFi = dbJson && Object.keys(dbJson).length > 0 ? 1 : 0;
        result.raw.debank = { hasDeFi };
        result.metrics.defiProtocols = hasDeFi;
      } catch(e) { console.warn('DeBank error', e.message); }
    }

    # Compute normalized score (weights sum to >100 but we clamp)
    const weights = { walletAge:15, gas:20, airdrops:20, uniqueInteractions:15, walletTransfersPenalty:-10, governance:15, defi:15 };

    const walletAgeDays = result.metrics.walletAgeDays || 0;
    const totalGas = result.metrics.totalGas || 0;
    const airdrops = result.metrics.airdrops || 0;
    const txCount = result.metrics.txCount || 0;
    const tokenCount = result.metrics.tokenCount || 0;
    const governanceVotes = result.metrics.governanceVotes || 0;
    const defiProtocols = result.metrics.defiProtocols || 0;

    const ageNorm = normalize(walletAgeDays, 0, 3650);
    const ethGas = totalGas / 1e18;
    const gasNorm = normalize(ethGas, 0, 10);
    const airdropNorm = normalize(airdrops, 0, 20);
    const uniqueNorm = normalize(Math.min(tokenCount, txCount), 0, 200);

    let transferPenalty = 0;
    if (txCount > 5000) transferPenalty = -10;
    else if (txCount > 1000) transferPenalty = -5;

    const govNorm = normalize(governanceVotes, 0, 50);
    const defiNorm = normalize(defiProtocols, 0, 10);

    const positiveSum = ageNorm*weights.walletAge + gasNorm*weights.gas + airdropNorm*weights.airdrops + uniqueNorm*weights.uniqueInteractions + govNorm*weights.governance + defiNorm*weights.defi;
    let rawScore = positiveSum + transferPenalty;
    rawScore = Math.max(0, Math.min(100, Math.round(rawScore)));

    result.score = rawScore;
    if (rawScore >= 80) result.badge = 'Gold';
    else if (rawScore >= 60) result.badge = 'Silver';
    else if (rawScore >= 40) result.badge = 'Bronze';
    else result.badge = 'Low Trust';

    result.breakdown = { walletAgeDays, ethGas: (totalGas/1e18), airdrops, txCount, tokenCount, governanceVotes, defiProtocols, transferPenalty };

    // Store in cache
    cache.set(cacheKey, { t: now, v: result });

    return res.json(result);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'internal error', details: err.message });
  }
};
