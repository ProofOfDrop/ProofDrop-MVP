# ProofDrop MVP

This repo contains a simple serverless scoring API (Vercel-style) and a demo frontend.
The API aggregates wallet data from Covalent, The Graph, Moralis, Zapper/DeBank to compute a 0-100 reputation score.

## Files
- `api/score.js` - Serverless function (POST { wallet }) -> returns score JSON
- `public/index.html` - Demo page that calls `/api/score`
- `package.json` - project file

## Environment Variables (set these in Vercel / Netlify)
- `COVALENT_KEY` (recommended) - your Covalent API key
- `MORALIS_KEY` (optional) - Moralis API key
- `ZAPPER_KEY` (optional) - Zapper API key
- `DEBANK_KEY` (optional) - Debank API key
- `THEGRAPH_AIRDROP_ENDPOINTS` (optional) - JSON string, e.g.:
  { "airdrops": "https://api.thegraph.com/subgraphs/name/owner/airdrop-subgraph", "governance": "https://api.thegraph.com/subgraphs/name/owner/governance-subgraph" }

## Deploy to Vercel (quick)
1. Create a new GitHub repository and push this project.
2. Sign in to https://vercel.com and import the repository.
3. Add the Environment Variables in your Vercel project settings.
4. Deploy. The demo will be at https://your-project.vercel.app and the API at https://your-project.vercel.app/api/score

## Notes
- Keep your API keys secret (do NOT put them client-side).
- Free tiers have rate limits — consider caching results or adding a queue for heavy load.
- For production, replace simple cache with Redis/Upstash and add monitoring.
