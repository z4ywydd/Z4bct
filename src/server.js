import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({limit:'32kb'}));
app.use(express.static(path.join(__dirname,'../public')));
const PORT = Number(process.env.PORT || 8080);
const BINANCE = 'https://api.binance.com';
const GAMMA = 'https://gamma-api.polymarket.com';
const CLOB = 'https://clob.polymarket.com';
let dailyRealizedLoss = 0;
let killSwitch = false;
let liveOrders = [];
let lastGeoCheck = null;
let tradingClientPromise = null;
const liveEnabled = () => process.env.LIVE_TRADING_ENABLED === 'true';
const hasTradingSecrets = () => Boolean(process.env.POLY_API_KEY && process.env.POLY_SECRET && process.env.POLY_PASSPHRASE && process.env.POLY_PRIVATE_KEY);

async function getJson(url, options={}) {
  const r = await fetch(url, { ...options, headers: { 'accept':'application/json', ...(options.headers||{}) }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`Upstream ${r.status}: ${url}`);
  return r.json();
}
app.get('/api/health', (_req,res)=>res.json({ok:true,app:'Z4BCT',liveTradingConfigured:hasTradingSecrets(),liveTradingEnabled:liveEnabled(),killSwitch,at:new Date().toISOString()}));
app.get('/api/btc/klines', async(req,res)=>{try{const interval=['5m','15m'].includes(req.query.interval)?req.query.interval:'5m';const limit=Math.min(150,Math.max(20,Number(req.query.limit)||100));const d=await getJson(`${BINANCE}/api/v3/klines?symbol=BTCUSDT&interval=${interval}&limit=${limit}`);res.json(d.map(k=>({time:k[0],open:+k[1],high:+k[2],low:+k[3],close:+k[4],volume:+k[5]})));}catch(e){res.status(502).json({error:e.message});}});
app.get('/api/btc/ticker',async(_req,res)=>{try{const d=await getJson(`${BINANCE}/api/v3/ticker/24hr?symbol=BTCUSDT`);res.json({price:+d.lastPrice,changePct:+d.priceChangePercent,high:+d.highPrice,low:+d.lowPrice,volumeBTC:+d.volume,quoteVolume:+d.quoteVolume});}catch(e){res.status(502).json({error:e.message});}});
app.get('/api/btc/book',async(_req,res)=>{try{const d=await getJson(`${BINANCE}/api/v3/depth?symbol=BTCUSDT&limit=20`);res.json({bids:d.bids.map(x=>({price:+x[0],qty:+x[1]})),asks:d.asks.map(x=>({price:+x[0],qty:+x[1]}))});}catch(e){res.status(502).json({error:e.message});}});
app.get('/api/btc/volume',async(req,res)=>{try{const seconds=Math.min(300,Math.max(15,Number(req.query.window)||60));const from=Date.now()-seconds*1000;const d=await getJson(`${BINANCE}/api/v3/aggTrades?symbol=BTCUSDT&startTime=${from}&limit=1000`);let buy=0,sell=0,buyCount=0,sellCount=0;for(const t of d){const q=Number(t.p)*Number(t.q);if(t.m){sell+=q;sellCount++;}else{buy+=q;buyCount++;}}const total=buy+sell;res.json({windowSeconds:seconds,buyUSDT:buy,sellUSDT:sell,totalUSDT:total,buyPct:total?buy/total*100:0,sellPct:total?sell/total*100:0,buyTrades:buyCount,sellTrades:sellCount,at:new Date().toISOString(),definition:'Aggressor-side executed BTCUSDT quote volume; not resting order-book liquidity.'});}catch(e){res.status(502).json({error:e.message});}});
app.get('/api/btc/derivatives',async(_req,res)=>{try{const [fund,oi]=await Promise.all([getJson('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT'),getJson('https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT')]);res.json({fundingRate:+fund.lastFundingRate,nextFundingTime:fund.nextFundingTime,openInterestBTC:+oi.openInterest});}catch(e){res.status(502).json({error:e.message});}});
app.get('/api/backtest',async(req,res)=>{try{const interval=['5m','15m'].includes(req.query.interval)?req.query.interval:'5m';const limit=Math.min(1000,Math.max(100,Number(req.query.limit)||500));const feeBps=Math.min(100,Math.max(0,Number(req.query.feeBps)||20));const d=await getJson(`${BINANCE}/api/v3/klines?symbol=BTCUSDT&interval=${interval}&limit=${limit}`);const bars=d.map(k=>({time:+k[0],close:+k[4]}));const trades=[];let equity=1,peak=1,maxDD=0;for(let i=20;i<bars.length-1;i++){const closes=bars.slice(i-14,i+1).map(x=>x.close);const diffs=closes.slice(1).map((v,j)=>v-closes[j]);const gains=diffs.filter(x=>x>0).reduce((a,b)=>a+b,0)/14;const losses=Math.abs(diffs.filter(x=>x<0).reduce((a,b)=>a+b,0)/14);const rsi=losses===0?100:100-100/(1+gains/losses);const mom=(bars[i].close-bars[i-5].close)/bars[i-5].close;let side=null;if(rsi>55&&mom>0.0004)side='UP';else if(rsi<45&&mom<-.0004)side='DOWN';if(!side)continue;const entry=bars[i+1].close,exit=bars[i+2]?.close;if(!exit)break;const gross=side==='UP'?(exit-entry)/entry:(entry-exit)/entry;const net=gross-(feeBps/10000*2);equity*=1+net;peak=Math.max(peak,equity);maxDD=Math.max(maxDD,(peak-equity)/peak);trades.push({time:bars[i+1].time,side,entry,exit,netPct:net*100,win:net>0});i++;}const wins=trades.filter(t=>t.win).length;res.json({interval,bars:bars.length,trades:trades.length,wins,losses:trades.length-wins,winRatePct:trades.length?wins/trades.length*100:0,netReturnPct:(equity-1)*100,maxDrawdownPct:maxDD*100,feeBpsEachSide:feeBps,method:'Illustrative RSI/momentum rule; enter next candle close, exit following candle close. Includes assumed fee bps each side; excludes funding, queue position, market impact and partial fills.',results:trades.slice(-100)});}catch(e){res.status(502).json({error:e.message});}});
app.get('/api/polymarket/markets',async(_req,res)=>{try{const data=await getJson(`${GAMMA}/markets?limit=100&active=true&closed=false`);const rows=data.filter(m=>/bitcoin|btc/i.test(`${m.question||''} ${m.slug||''}`)).slice(0,30);res.json(rows.map(m=>({id:m.id,question:m.question,slug:m.slug,conditionId:m.conditionId,clobTokenIds:typeof m.clobTokenIds==='string'?JSON.parse(m.clobTokenIds):m.clobTokenIds,volume:m.volume,liquidity:m.liquidity,endDate:m.endDate,active:m.active})));}catch(e){res.status(502).json({error:e.message});}});
app.get('/api/polymarket/book/:token',async(req,res)=>{try{const d=await getJson(`${CLOB}/book?token_id=${encodeURIComponent(req.params.token)}`);res.json(d);}catch(e){res.status(502).json({error:e.message});}});
// Polymarket checks the public IP of the machine making this request. Run this
// backend on the same device/network as the trader; do not deploy it in another
// country or use a VPN/proxy to alter the result. Fail closed on any ambiguity.
async function checkGeo() {
  const d = await getJson('https://polymarket.com/api/geoblock');
  if (typeof d.blocked !== 'boolean' || !d.country) throw new Error('Incomplete Polymarket geoblock response');
  const closeOnly = Boolean(d.closedOnly || d.closeOnly);
  const result = { checked:true, blocked:d.blocked, closeOnly, country:d.country, region:d.region || null, checkedAt:new Date().toISOString() };
  lastGeoCheck = result;
  return result;
}
app.get('/api/polymarket/eligibility',async(_req,res)=>{try{res.json(await checkGeo());}catch(e){lastGeoCheck=null;res.status(503).json({checked:false,blocked:true,error:'Could not verify location eligibility. Live orders remain disabled.',detail:e.message});}});
function assertLocalLiveRequest(req) {
  if (process.env.LOCAL_ONLY_LIVE !== 'true') return;
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/,'');
  const local = ip === '127.0.0.1' || ip === '::1' || ip.startsWith('10.') || ip.startsWith('192.168.') || /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(ip) || ip.startsWith('fc') || ip.startsWith('fd');
  if (!local) throw new Error('Live trading is restricted to a backend accessed locally on your own device/network.');
}
async function getTradingClient() {
  if (!hasTradingSecrets()) throw new Error('Missing POLY_API_KEY, POLY_SECRET, POLY_PASSPHRASE or POLY_PRIVATE_KEY in server .env');
  if (!tradingClientPromise) tradingClientPromise = (async()=>{
    const [{createSecureClient, OrderSide}, {privateKey}] = await Promise.all([import('@polymarket/client'), import('@polymarket/client/viem')]);
    const credentials = { key:process.env.POLY_API_KEY, secret:process.env.POLY_SECRET, passphrase:process.env.POLY_PASSPHRASE };
    const client = await createSecureClient({ wallet:process.env.POLY_FUNDER_ADDRESS || undefined, signer:privateKey(process.env.POLY_PRIVATE_KEY), credentials });
    return {client, OrderSide};
  })().catch(e=>{tradingClientPromise=null;throw e;});
  return tradingClientPromise;
}
app.get('/api/polymarket/orders',async(req,res)=>{try{assertLocalLiveRequest(req);const {client}=await getTradingClient();const orders=[];for await (const page of client.listOpenOrders()) orders.push(...page.items);res.json({orders});}catch(e){res.status(400).json({error:e.message});}});
app.get('/api/polymarket/trades',async(req,res)=>{try{assertLocalLiveRequest(req);const {client}=await getTradingClient();const trades=[];for await (const page of client.listAccountTrades()) trades.push(...page.items);res.json({trades});}catch(e){res.status(400).json({error:e.message});}});
app.post('/api/polymarket/order',async(req,res)=>{try{
  if(killSwitch) return res.status(423).json({error:'Kill switch is active.'});
  if(!liveEnabled()) return res.status(403).json({error:'Live trading is disabled by default. Complete the local eligibility and credential checks, review the risk settings, then explicitly enable it in .env.'});
  assertLocalLiveRequest(req);
  const geo=await checkGeo();
  if(geo.blocked || geo.closeOnly) return res.status(403).json({error:'Polymarket location check does not permit opening orders.',country:geo.country,region:geo.region,closeOnly:geo.closeOnly});
  const {tokenId,side,price,size,confirmLive}=req.body||{};
  if(confirmLive!==true) return res.status(400).json({error:'Explicit live order confirmation required.'});
  if(typeof tokenId!=='string'||tokenId.length<8||tokenId.length>200||!['BUY','SELL'].includes(side)||!Number.isFinite(+price)||+price<=0||+price>=1||!Number.isFinite(+size)||+size<=0) return res.status(400).json({error:'Invalid order fields.'});
  const notional=Number(price)*Number(size);
  if(notional>Number(process.env.MAX_ORDER_USD||10)) return res.status(400).json({error:'Order exceeds configured per-order USD cap.'});
  const {client,OrderSide}=await getTradingClient();
  const currentOpen=[];for await (const page of client.listOpenOrders()) currentOpen.push(...page.items);
  if(currentOpen.length>=Number(process.env.MAX_OPEN_ORDERS||3)) return res.status(400).json({error:'Maximum open order count reached.'});
  const result=await client.placeLimitOrder({assetId:tokenId,price:Number(price),size:Number(size),side:side==='BUY'?OrderSide.BUY:OrderSide.SELL});
  if(result?.error) return res.status(502).json({error:'Polymarket rejected the order.',detail:result.error});
  const orderId=result?.orderId||result?.id||result?.orderID||null;
  if(orderId) liveOrders.push({orderId,createdAt:new Date().toISOString(),notional});
  res.json({ok:true,order:result,warning:'Order submitted. Confirm its status and fills in the account order list.'});
}catch(e){res.status(503).json({error:'Preflight or order submission failed. Check account eligibility and credentials; do not assume an order was placed.',detail:e.message});}});
app.post('/api/polymarket/cancel/:id',async(req,res)=>{try{if(!liveEnabled())return res.status(403).json({error:'Live trading is disabled.'});assertLocalLiveRequest(req);const geo=await checkGeo();if(geo.blocked) return res.status(403).json({error:'Geographic check blocked account actions.'});const {client}=await getTradingClient();const result=await client.cancelOrder({orderId:req.params.id});liveOrders=liveOrders.filter(o=>o.orderId!==req.params.id);res.json({ok:true,result});}catch(e){res.status(503).json({error:e.message});}});
app.post('/api/polymarket/cancel-all',async(req,res)=>{try{if(!liveEnabled())return res.status(403).json({error:'Live trading is disabled.'});assertLocalLiveRequest(req);const geo=await checkGeo();if(geo.blocked) return res.status(403).json({error:'Geographic check blocked account actions.'});const {client}=await getTradingClient();const result=await client.cancelAll();liveOrders=[];res.json({ok:true,result});}catch(e){res.status(503).json({error:e.message});}});
app.get('/api/risk',(_req,res)=>res.json({killSwitch,dailyRealizedLoss,maxDailyLoss:Number(process.env.MAX_DAILY_LOSS_USD||25),dailyLossGuardActive:false,maxOrderUsd:Number(process.env.MAX_ORDER_USD||10),maxOpenOrders:Number(process.env.MAX_OPEN_ORDERS||3),openOrders:liveOrders.length}));
app.post('/api/risk/kill',async(req,res)=>{killSwitch=true;let cancelResult={attempted:0,cancelled:0,failed:0};try{if(liveEnabled()&&hasTradingSecrets()){assertLocalLiveRequest(req);const {client}=await getTradingClient();const result=await client.cancelAll();cancelResult={result};}}catch(e){cancelResult.error=e.message;}res.json({ok:true,killSwitch:true,cancelResult,message:'New order submissions disabled. Pending open orders cancellation was attempted; existing positions are not liquidated.'});});
app.post('/api/risk/reset',(_req,res)=>{killSwitch=false;res.json({ok:true,killSwitch:false});});
app.get('/api/integrations',(_req,res)=>res.json({wallets:{arkhamConfigured:!!process.env.ARKHAM_API_KEY,bitqueryConfigured:!!process.env.BITQUERY_API_KEY,status:'Provider credentials required; no wallet identity is inferred from raw transfer size.'},news:{configured:!!process.env.NEWS_API_KEY},macro:{fredConfigured:!!process.env.FRED_API_KEY},polymarket:{apiCredentialsConfigured:!!(process.env.POLY_API_KEY&&process.env.POLY_SECRET&&process.env.POLY_PASSPHRASE),walletSignerConfigured:!!process.env.POLY_PRIVATE_KEY,liveTradingEnabled:liveEnabled(),geoCheck:lastGeoCheck}}));
app.listen(PORT,()=>console.log(`Z4BCT running on http://localhost:${PORT}`));
