// ORIJ TRADING AI PRO
// Cloudflare Worker + OTCFeed

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...HEADERS, "Content-Type": "application/json" }
  });

async function otc(path, params, env) {
  const url = new URL("https://otcfeed.com" + path);

  Object.entries(params || {}).forEach(([k, v]) =>
    url.searchParams.set(k, String(v))
  );

  const r = await fetch(url, {
    headers: {
      Authorization: `Bearer ${env.OTCFEED_API_KEY}`,
      Accept: "application/json"
    }
  });

  const data = await r.json();

  if (!r.ok) {
    throw new Error(data.error || `OTCFeed error ${r.status}`);
  }

  return data;
}

function page() {
return `<!DOCTYPE html>
<html lang="ht">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ORIJ TRADING AI PRO</title>
<style>
*{box-sizing:border-box}
body{
margin:0;padding:15px;
background:#071426;color:white;
font-family:Arial,sans-serif
}
header{
text-align:center;
padding:20px;
background:#102b4c;
border-radius:15px;
border:1px solid #168cff
}
.logo{font-size:30px;font-weight:bold;color:#36aaff}
.sub{color:#a9c9e8;font-size:12px}
.box{
background:#10233d;
padding:15px;
border-radius:13px;
margin-top:14px;
border:1px solid #234b70
}
label{display:block;margin:10px 0 6px}
select,button{
width:100%;padding:13px;
border-radius:9px;
border:1px solid #3275a8;
background:#071b32;color:white;
font-size:15px
}
button{
background:#087bd5;
font-weight:bold;
margin-top:12px
}
.signal{
font-size:30px;
text-align:center;
font-weight:bold;
padding:18px;
border-radius:12px;
background:#071426;
margin-top:12px
}
.buy{color:#20e69a}
.sell{color:#ff5555}
.wait{color:#ffd34e}
.row{
display:flex;
justify-content:space-between;
padding:10px 0;
border-bottom:1px solid #29435c
}
.small{font-size:12px;color:#a9c9e8}
.green{color:#20e69a}
.red{color:#ff5555}
#status{color:#50baff;margin-top:10px}
input[type=checkbox]{width:20px;height:20px}
</style>
</head>
<body>

<header>
<div class="logo">ORIJ TRADING AI</div>
<div style="font-size:17px;font-weight:bold">
PROFESSIONAL SIGNAL SYSTEM
</div>
<div class="sub">POCKET OPTION OTC • LIVE DATA</div>
</header>

<div class="box">
<h3>📊 MARKET SELECTION</h3>

<label>Pè OTC</label>
<select id="symbol">
<option>Chaje pè yo...</option>
</select>

<label>Timeframe analiz</label>
<select id="tf">
<option value="1m">M1</option>
<option value="5m">M5</option>
<option value="15m">M15</option>
</select>

<button onclick="loadSymbols()">CHARGE TOUT PÈ DISPONIB</button>
<button onclick="analyze()">ANALYZE MARKET</button>

<div id="status">Sistèm pare.</div>
</div>

<div class="box">
<h3>🎯 TRADING SIGNAL</h3>
<div id="signal" class="signal wait">WAIT</div>

<div class="row">
<span>Direksyon</span><b id="direction">WAIT</b>
</div>
<div class="row">
<span>Konfimasyon</span><b id="confirm">0/3</b>
</div>
<div class="row">
<span>Antre M1</span><b id="entry">WAIT</b>
</div>
<div class="row">
<span>Pri aktyèl</span><b id="price">--</b>
</div>
<div class="row">
<span>Stop Loss</span><b id="sl">--</b>
</div>
<div class="row">
<span>Take Profit</span><b id="tp">--</b>
</div>
<div class="row">
<span>Payout</span><b id="payout">--</b>
</div>
</div>

<div class="box">
<h3>📈 MULTI-TIMEFRAME</h3>
<div class="row"><span>M1</span><b id="m1">--</b></div>
<div class="row"><span>M5</span><b id="m5">--</b></div>
<div class="row"><span>M15</span><b id="m15">--</b></div>
</div>

<div class="box">
<h3>⚙️ AUTOMATIC ANALYSIS</h3>
<label>
<input type="checkbox" id="auto">
Aktive analiz otomatik
</label>
<div class="small">
Analiz la ap fèt lè nouvo peryòd la kòmanse.
Mòd otomatik bezwen ase demann API disponib.
</div>
<div id="clock" class="signal">--:--</div>
</div>

<div class="box">
<h3>🔌 CONNECTION</h3>
<div class="row">
<span>OTCFeed</span><b class="green" id="connection">VERIFYING</b>
</div>
<div class="row">
<span>Broker</span><b>POCKET OPTION</b>
</div>
<div class="row">
<span>System</span><b class="green">ORIJ PRO</b>
</div>
</div>

<script>
const $ = id => document.getElementById(id);

let busy=false;
let lastAuto="";
let timer=null;

function message(t){
$("status").textContent=t;
}

async function api(path){
const r=await fetch(path);
const d=await r.json();
if(!r.ok) throw new Error(d.error || "API error");
return d;
}

async function loadSymbols(){
try{
message("Chajman pè OTC yo...");
const d=await api("/symbols");

const list=d.symbols || [];
const select=$("symbol");
select.innerHTML="";

const pairs=list.filter(x =>
(x.symbol || "").startsWith("po.") &&
x.symbol.endsWith("_otc")
);

pairs.forEach(x=>{
const op=document.createElement("option");
op.value=x.symbol;
op.textContent=
(x.name || x.symbol) +
" • " + (x.status || "UNKNOWN") +
(x.payout?.value ? " • "+x.payout.value+"%" : "");
select.appendChild(op);
});

if(!pairs.length){
message("Pa gen pè Pocket Option disponib pou afiche.");
return;
}

$("connection").textContent="CONNECTED";
message(pairs.length+" pè jwenn nan sous OTCFeed.");

}catch(e){
message("Erè: "+e.message);
$("connection").textContent="ERROR";
}
}

function ema(values,period){
if(values.length<period)return null;
let k=2/(period+1);
let result=values.slice(0,period).reduce((a,b)=>a+b,0)/period;
for(let i=period;i<values.length;i++)
result=values[i]*k+result*(1-k);
return result;
}

function rsi(values){
if(values.length<15)return 50;
let gains=0,losses=0;
for(let i=values.length-14;i<values.length;i++){
let d=values[i]-values[i-1];
if(d>0)gains+=d;
else losses-=d;
}
if(losses===0)return 100;
return 100-100/(1+gains/losses);
}

function atr(c){
if(c.length<15)return 0;
let sum=0;
for(let i=c.length-14;i<c.length;i++){
sum+=Math.max(
c[i].high-c[i].low,
Math.abs(c[i].high-c[i-1].close),
Math.abs(c[i].low-c[i-1].close)
);
}
return sum/14;
}

function evaluate(candles){
const c=candles.filter(x=>x.complete!==false);
if(c.length<30)throw new Error("Pa gen ase chandèl konplè.");

const closes=c.map(x=>Number(x.close));
const e9=ema(closes,9);
const e21=ema(closes,21);
const rv=rsi(closes);

let buy=0,sell=0;

if(e9>e21)buy++;
if(e9<e21)sell++;

if(rv>52 && rv<72)buy++;
if(rv<48 && rv>28)sell++;

const last=c[c.length-1];
const prev=c[c.length-2];

if(last.close>last.open && last.close>prev.close)buy++;
if(last.close<last.open && last.close<prev.close)sell++;

let direction="WAIT";
if(buy>=2 && buy>sell)direction="BUY";
if(sell>=2 && sell>buy)direction="SELL";

return {
direction,
buy,sell,
price:last.close,
atr:atr(c)
};
}

async function getAnalysis(tf){
const symbol=$("symbol").value;
const d=await api(
"/candles?symbol="+encodeURIComponent(symbol)+
"&tf="+tf+"&limit=200"
);
return {
result:evaluate(d.candles),
payout:d.payout
};
}

function showTF(id,result){
$(id).textContent=result.direction;
$(id).className=
result.direction==="BUY"?"green":
result.direction==="SELL"?"red":"wait";
}

async function analyze(){
if(busy)return;
if(!$("symbol").value){
message("Chwazi yon pè OTC.");
return;
}

busy=true;
message("Analiz ap fèt...");

try{
const [a,b,c]=await Promise.all([
getAnalysis("1m"),
getAnalysis("5m"),
getAnalysis("15m")
]);

showTF("m1",a.result);
showTF("m5",b.result);
showTF("m15",c.result);

const results=[a.result,b.result,c.result];

let buys=results.filter(x=>x.direction==="BUY").length;
let sells=results.filter(x=>x.direction==="SELL").length;

let direction="WAIT";
if(buys>=2 && buys>sells)direction="BUY";
if(sells>=2 && sells>buys)direction="SELL";

const current=a.result;
const distance=Math.max(current.atr*1.5,0.00001);

$("signal").textContent=direction;
$("signal").className="signal "+
(direction==="BUY"?"buy":
direction==="SELL"?"sell":"wait");

$("direction").textContent=direction;
$("entry").textContent=a.result.direction;
$("confirm").textContent=Math.max(buys,sells)+"/3";
$("price").textContent=current.price;
$("payout").textContent=
a.payout?.value ? a.payout.value+"%" : "--";

$("sl").textContent=direction==="WAIT"?"--":
(current.price+(direction==="BUY"?-distance:distance)).toFixed(6);

$("tp").textContent=direction==="WAIT"?"--":
(current.price+(direction==="BUY"?distance*2:-distance*2)).toFixed(6);

message("Analiz fini. Done OTCFeed.");

}catch(e){
message("Analiz pa reyisi: "+e.message);
$("signal").textContent="WAIT";
$("signal").className="signal wait";
$("direction").textContent="WAIT";
$("entry").textContent="WAIT";
}finally{
busy=false;
}
}

function updateClock(){
const now=new Date();
const seconds=now.getSeconds();
const left=60-seconds;
$("clock").textContent=
"Nouvo minit nan: "+left+" segonn";

const key=Math.floor(Date.now()/60000);

if($("auto").checked && left===1 && lastAuto!==key){
lastAuto=key;
analyze();
}
}

loadSymbols();
updateClock();
timer=setInterval(updateClock,1000);
</script>
</body>
</html>`;
}

export default {
async fetch(request, env) {
if(request.method==="OPTIONS"){
return new Response(null,{status:204,headers:HEADERS});
}

const url=new URL(request.url);

if(url.pathname==="/"){
return new Response(page(),{
headers:{
...HEADERS,
"Content-Type":"text/html;charset=UTF-8"
}
});
}

if(url.pathname==="/health"){
return json({
ok:true,
service:"ORIJ TRADING AI PRO",
otcfeed_key_configured:!!env.OTCFEED_API_KEY
});
}

if(!env.OTCFEED_API_KEY){
return json({error:"OTCFeed API key missing"},500);
}

try{
if(url.pathname==="/symbols"){
const data=await otc("/v1/symbols",{},env);
return json(data);
}

if(url.pathname==="/candles"){
const symbol=url.searchParams.get("symbol")||"";
const tf=url.searchParams.get("tf")||"1m";
const limit=Number(url.searchParams.get("limit")||200);

if(!/^po\.[A-Z0-9]+_otc$/.test(symbol)){
return json({error:"Invalid Pocket Option OTC symbol"},400);
}

if(!["1m","5m","15m"].includes(tf)||
!Number.isInteger(limit)||limit<30||limit>5000){
return json({error:"Invalid timeframe or limit"},400);
}

const data=await otc("/v1/candles",{
symbol,tf,limit
},env);

return json({
ok:true,
source:"OTCFeed",
broker:"Pocket Option",
symbol,
timeframe:tf,
count:data.candles?.length||0,
payout:data.payout||null,
candles:data.candles||[]
});
}

return json({error:"Unknown endpoint"},404);

}catch(e){
return json({error:e.message||"Server error"},502);
}
}
};
