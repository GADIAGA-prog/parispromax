// ParisPromax · CinetPay sandbox BF. No live endpoints, subscriber data or persistent sessions.
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { PLANS, getPlan } = require('../backend/src/plans');
const env = process.env;
const online = Boolean(env.RENDER_EXTERNAL_URL);
if (env.RENDER && !online) throw Error('URL de test non configurée');
const port = Number(online ? env.PORT : 4186);
const origin = online ? new URL(env.RENDER_EXTERNAL_URL).origin : 'http://127.0.0.1:' + port;
if (online && (!/^https:\/\/parispromax-essai[-a-z0-9]*\.onrender\.com$/.test(origin))) throw Error('Adresse de test requise');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const safeEqual = (a,b) => typeof a==='string' && typeof b==='string' && crypto.timingSafeEqual(Buffer.from(sha256(a)),Buffer.from(sha256(b)));
const id = () => crypto.randomBytes(24).toString('hex');
const sessions = new Map();
const orders = new Map();
const callback = '/payments/cinetpay/webhook';
let attempts = 0, minute = 0;
function throttle() {
  const now = Math.floor(Date.now()/60000);
  if (now !== minute) { minute=now; attempts=0; }
  return ++attempts > 15;
}
class SandboxLoginError extends Error {}
// Only display IPv4s in this sandbox service's two Render Frankfurt ranges.
function renderIP(value) {
  return typeof value==='string' && /^74\.220\.(51|59)\.\d{1,3}$/.test(value)
    && require('node:net').isIPv4(value) ? value : null;
}
async function ipHint(data) {
  if (!online) return '';
  const matches = JSON.stringify(data || {}).match(/\b74\.220\.(?:51|59)\.\d{1,3}\b/g) || [];
  const observed = [...new Set(matches.filter(renderIP))];
  if (observed.length===1) return ' IP indiquée dans la réponse CinetPay : '+observed[0]+'.';
  try {
    // No credentials, cookies, API request or other user data sent to this IP reflector.
    const check=await fetch('https://checkip.amazonaws.com/',{
      method:'GET',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(4000)
    });
    const candidate=check.ok && renderIP((await check.text()).trim());
    if (candidate) return ' IP de sortie observée par AWS : '+candidate+'. Adresse partagée et variable, à confirmer avec CinetPay.';
  } catch { /* Keep the original provider error. */ }
  return ' IP de sortie non confirmée.';
}
async function explainLogin(httpStatus, data, credentials) {
  // Never echo provider text, credentials or arbitrary response fields.
  const code = /^\d{3,5}$/.test(String(data?.code)) ? ' · code '+Number(data.code) : '';
  const header = 'CinetPay Sandbox · HTTP '+httpStatus+code+'. ';
  if (data?.status === 'NOT_ALLOWED' || Number(data?.code) === 2011)
    return header+'Adresse IP du serveur refusée par CinetPay. Vérifiez la liste blanche IP du compte Sandbox. Aucun paiement lancé.'+await ipHint(data);
  const pass = credentials.api_password;
  if (data?.status === 'INVALID_CREDENTIALS' || Number(data?.code) === 1005) {
    let detail = 'CinetPay a refusé la combinaison clé et mot de passe API. Vérifiez la paire du même compte Sandbox.';
    if (pass !== pass.trim()) detail += ' Vérifiez les espaces ou retours à la ligne en début ou fin du mot de passe.';
    if (/^["'].*["']$/.test(pass)) detail += ' Vérifiez les guillemets entourant le mot de passe.';
    if (pass === credentials.api_key) detail += ' La clé a été saisie dans les deux champs.';
    return header + detail;
  }
  if (data?.errors?.api_key || data?.errors?.api_password) return header+'Le format des identifiants API doit être vérifié.';
  return header+'Connexion refusée. Aucun paiement lancé.';
}
async function call(path, token, body) {
  const raw=await fetch('https://api.cinetpay.net/v1/'+path,{
    method: body ? 'POST' : 'GET', redirect:'error', signal: AbortSignal.timeout(7000),
    headers:{Accept:'application/json','Content-Type':'application/json',...(token ? {Authorization:'Bearer '+token} : {})},
    body:body ? JSON.stringify(body) : undefined
  });
  if (!raw.ok) {
    // Keep diagnostics limited to the HTTP status. Never log tokens or response bodies.
    console.warn('Sandbox API', path==='oauth/login'?'login':body?'create':'check',raw.status);
    if (path==='oauth/login') {
      const data=await raw.json().catch(()=>null);
      throw new SandboxLoginError(await explainLogin(raw.status,data,body));
    }
    throw Error('Échec API');
  }
  return raw.json();
}
async function authenticate(api_key,api_password) {
  if(!/^sk_test_\S+$/.test(api_key) || !api_password) throw Error('Identifiants test requis');
  const result=await call('oauth/login',null,{api_key,api_password});
  if(typeof result.access_token !== 'string' || !result.access_token) throw Error('Accès refusé');
  return result.access_token;
}
async function createOrder(session, plan) {
  const ref='PPM-'+crypto.randomBytes(12).toString('hex');
  const back=origin+'/retour';
  const data=await call('payment',session.token,{
    merchant_transaction_id:ref,amount:plan.pricePromo,currency:'XOF',lang:'fr',direct_pay:false,
    designation:'ParisPromax TEST '+plan.label,client_first_name:'Client',client_last_name:'Essai',
    client_email:'essai@example.com',success_url:back,failed_url:back,notify_url:origin+callback
  });
  if(data.merchant_transaction_id!==ref || !data.transaction_id || typeof data.notify_token!=='string' ||
    !data.notify_token || data.details?.must_be_redirected!==true) throw Error('Initialisation refusée');
  const url=new URL(data.payment_url);
  if(!['https://secure.cinetpay.net','https://secure.sandbox.cinetpay.net'].includes(url.origin) || url.username || url.password)
    throw Error('Guichet de test invalide');
  const order={ref,plan,providerId:data.transaction_id,notifyHash:sha256(data.notify_token),
    status:'pending',notified:false,expires:session.expires,session,checkout:url.href};
  orders.set(ref,order);
  session.order=order;
  return order;
}
async function verify(order) {
  if(order.status!=='pending') return;
  if(order.verification) return order.verification;
  order.verification=(async()=>{
    const v=await call('payment/'+order.ref,order.session.token);
    if(v.merchant_transaction_id!==order.ref || v.transaction_id!==order.providerId ||
       (v.amount!=null && Number(v.amount)!==order.plan.pricePromo) ||
       (v.currency!=null && v.currency!=='XOF')) throw Error('Référence incohérente');
    if(v.status==='SUCCESS' && Number(v.code)===100) {
      order.status='success';
      // One fictitious entitlement per order, once even if several callbacks arrive.
      order.session.until=Math.max(Date.now(),order.session.until||0)+order.plan.days*86400000;
    }
    else if(['FAILED','REFUSED','EXPIRED','CANCELLED','CANCELED'].includes(v.status)) order.status='failed';
  })();
  try { await order.verification; } finally { order.verification=null; }
}
function endSession(sid) {
  const session=sessions.get(sid);
  if(!session) return;
  for(const [k,o] of orders) if(o.session===session) orders.delete(k);
  session.token=null;
  sessions.delete(sid);
}
setInterval(()=>{for(const [sid,s] of sessions) if(s.expires<Date.now()) endSession(sid)},30000).unref();
async function readBody(req) {
  let size=0;
  const chunks=[];
  for await(const x of req) {
    size+=x.length;
    if(size>16384) throw Error('Requête trop longue');
    chunks.push(x);
  }
  const data=Buffer.concat(chunks).toString('utf8');
  if(req.headers['content-type']?.includes('application/json')) return JSON.parse(data);
  return Object.fromEntries(new URLSearchParams(data));
}
const money = n=>n.toLocaleString('fr-FR')+' FCFA';
function page(session,notice='') {
  const o=session?.order;
  const access=session?.until ? '<section><small>CLIENT FICTIF</small><h2>Accès simulé actif</h2>Fin simulée le '+new Date(session.until).toLocaleString('fr-FR',{timeZone:'Africa/Ouagadougou'})+' (GMT). Aucun accès réel.</section>' : '';
  const form=online ?
    '<label>Code privé de l’espace d’essai<input type="password" name="code" autocomplete="off" required></label><small>Utilisez le code d’accès défini sur Render. Ne saisissez aucune clé API dans cette page.</small>' :
    '<label>Clé API de test<input type="password" name="key" placeholder="sk_test_…" autocomplete="off" required></label><label>Mot de passe API de test<input type="password" name="password" autocomplete="off" required></label><small>Ces deux valeurs vont au serveur local, puis à CinetPay Sandbox pour authentification. Ne saisissez aucun mot de passe de messagerie ou de connexion.</small>';
  const result=o ? '<section><small>DERNIER ESSAI</small><h2>'+o.plan.label+' · '+money(o.plan.pricePromo)+'</h2><b>'+
    ({pending:'Confirmation en attente',success:'Paiement fictif confirmé',failed:'Paiement fictif refusé'})[o.status]+
    '</b><p>'+(o.status==='success'?'Durée simulée de l’accès : '+o.plan.days+' j.':'Cet essai n’a ajouté aucun jour.')+'</p><p>'+
    (!online?'Confirmation automatique indisponible sur PC. Vérifiez le statut ci-dessous.':o.notified?'Notification CinetPay reçue et authentifiée.':'Notification CinetPay non reçue.')+
    '</p><form action="/status" method="post"><button>Vérifier auprès de CinetPay</button></form>'+
    (o.status==='pending'?'<form action="/checkout" method="post"><button class="plain">Rouvrir le guichet de test</button></form>':'')+'</section>':'';
  const plans='<section><h2>Choisir une formule</h2><form method="post" action="/start">'+
    '<p>Orange Money Burkina Faso indique un minimum de 300 FCFA. Pour cet essai, choisissez une formule à partir de ce montant.</p>'+
    PLANS.map(p=>'<label class="row"><input type="radio" name="plan" value="'+p.id+'" '+(p.id==='weekly'?'checked':'')+'><span>'+p.label+'<small>'+p.days+' j'+(p.pricePromo<300?' · Sous le minimum Orange BF':'')+'</small></span><strong>'+money(p.pricePromo)+'</strong></label>').join('')+
    '<p>Le guichet CinetPay s’ouvrira avec un profil fictif. Utilisez uniquement les numéros de simulation.</p><button>Ouvrir le guichet de test →</button></form></section>';
  const scenarios='<section><h2>Orange Money · Burkina Faso</h2><p>Dans le guichet de test, choisissez le Burkina Faso (+226) et entrez uniquement les huit chiffres du scénario.</p><div class="row">Succès immédiat <b>05050700</b></div><div class="row">Refus immédiat <b>05050703</b></div><div class="row">Succès différé <b>05050701</b></div><div class="row">Refus différé <b>05050704</b></div><small>Si un débit réel, un PIN ou votre propre numéro est demandé, interrompez l’essai.</small></section>';
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ParisPromax · Essais CinetPay</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#eef4f7;color:#112946;font:16px/1.5 system-ui,sans-serif}main{max-width:620px;margin:auto;padding:26px 16px}
header{background:linear-gradient(110deg,#092341,#0d4467);padding:25px;border-radius:20px;color:white;box-shadow:0 8px 20px #08203b1a}
.brand{font-size:23px;font-weight:950;font-style:italic;letter-spacing:-1px}i{color:#47e8a1}header small{font-weight:750;color:#8effd2;letter-spacing:1px}
h1{font-size:clamp(24px,5vw,33px);line-height:1.15;margin:18px 0 10px}h2{margin:2px 0 14px;font-size:20px}
section{margin:16px 0;background:white;border:1px solid #d6e3e9;border-radius:16px;padding:22px;box-shadow:0 4px 9px #13294208}
small{display:block;color:#48617c;font-size:13px;margin:6px 0}p{margin:8px 0 14px}label{display:block;font-weight:600}
input[type=password]{display:block;width:100%;border-radius:9px;border:1px solid #9eb0c2;padding:13px;font-size:16px;margin:6px 0 14px}
button{border:0;background:#00684e;color:white;font-weight:700;font-size:16px;padding:14px;border-radius:10px;cursor:pointer;width:100%;margin-top:12px}
button:hover{background:#004738}.plain{color:#103453;background:#dcebf4}.plain:hover{background:#c8e0f1}.row{display:flex;align-items:center;gap:10px;border-top:1px solid #e5eaef;padding:12px 0;flex-wrap:wrap}.row b,strong{margin-left:auto;font-variant-numeric:tabular-nums;color:#00684e}
.row small{display:inline;margin-left:6px}input[type=radio]{accent-color:#00785b;width:18px;height:18px}.warn{border-left:5px solid #bb6900;background:#fff3df}
</style><main><header><div class="brand">PARISPRO<i>MAX</i></div><small>BURKINA FASO · SANDBOX</small><h1>Test de paiement CinetPay</h1>Montants fictifs · Aucun abonnement réel</header>
${notice?'<section role="alert" class="warn">'+notice+'</section>':''}
${session?access+result+scenarios+plans+'<form method="post" action="/logout"><button class="plain">Fermer la session de test</button></form>':'<section><h2>Connexion de test</h2><form action="/login" method="post" autocomplete="off">'+form+'<button>Vérifier l’accès à CinetPay</button></form></section>'}
<small>Session de 30 minutes en mémoire. CinetPay peut conserver les opérations de test.</small></main></html>`;
}
const server=http.createServer(async(req,res)=>{
  const send=(code,data='',type='text/plain')=>{
    // Preserve Origin on same-site form POSTs while withholding referrers from third parties.
    res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin',
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://secure.cinetpay.net https://secure.sandbox.cinetpay.net",
      'X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'});
    res.end(data);
  };
  const go=(to)=>{res.setHeader('Location',to);send(303)};
  const path=req.url.split('?')[0];
  if(path==='/ready')return send(200,'OK');
  if(req.headers.host!==new URL(origin).host) return send(403);
  const sid=req.headers.cookie?.match(/(?:^|; *)ppm_trial=([a-f0-9]{48})(?:;|$)/)?.[1];
  if(sessions.get(sid)?.expires<=Date.now())endSession(sid);
  const s=sessions.get(sid);
  const view=(message='')=>send(200,page(s,message),'text/html');
  try{
    if(path===callback && req.method==='GET') return send(200,'OK');
    if(path===callback && req.method==='POST'){
      const body=await readBody(req);
      const o=orders.get(body.merchant_transaction_id);
      if(!o || o.expires<=Date.now())return send(404);
      if(o.providerId!==body.transaction_id || typeof body.notify_token!=='string' || !safeEqual(o.notifyHash,sha256(body.notify_token)))return send(401);
      o.notified=true;
      await verify(o);
      return send(o.status==='pending'?503:200);
    }
    if(req.method==='GET' && (path==='/'||path==='/retour')) {
      if(path==='/retour' && s?.order) await verify(s.order);
      return view();
    }
    if(req.method!=='POST')return send(404);
    if(req.headers.origin!==origin)return send(403);
    const form=await readBody(req);
    if(path==='/login'){
      if(throttle())return view('Trop de tentatives. Patientez une minute.');
      if(online && (!env.PPM_TEST_ACCESS || env.PPM_TEST_ACCESS.length<16 || !safeEqual(form.code,env.PPM_TEST_ACCESS)))
        return view('Accès privé indisponible. Vérifiez le code et la configuration Render.');
      const key=online?env.CINETPAY_TEST_API_KEY:form.key;
      const password=online?env.CINETPAY_TEST_API_PASSWORD:form.password;
      if(!key?.startsWith('sk_test_') || !password)return view('Clé sk_test_ et mot de passe API de test requis. Aucun envoi à CinetPay.');
      const token=await authenticate(key,password);
      if(s)endSession(sid);
      const secret=id();
      sessions.set(secret,{token,expires:Date.now()+1800000});
      res.setHeader('Set-Cookie','ppm_trial='+secret+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800'+(online?'; Secure':''));
      return go('/');
    }
    if(!s)return go('/');
    if(path==='/logout'){
      endSession(sid);
      res.setHeader('Set-Cookie','ppm_trial=; Path=/; HttpOnly; Max-Age=0'+(online?'; Secure':''));
      return go('/');
    }
    if(path==='/status' && s.order){await verify(s.order);return go('/')}
    if(path==='/checkout' && s.order?.status==='pending')return go(s.order.checkout);
    if(path==='/start'){
      const plan=getPlan(form.plan);
      if(!plan || s.busy || (s.next && s.next>Date.now())) return view('Patientez quelques secondes avant un nouvel essai.');
      s.busy=true;
      s.next=Date.now()+5000;
      try {const o=await createOrder(s,plan);return go(o.checkout)} finally{s.busy=false}
    }
    send(404);
  }catch(error){
    if(path===callback)return send(503);
    if(path==='/login' && error instanceof SandboxLoginError)return view(error.message);
    return view(path==='/login'?'Accès non confirmé. Vérifiez les identifiants API Sandbox et votre connexion.':
      'Opération de test non confirmée. Vérifiez le statut avant de recommencer.');
  }
});
if(require.main===module)server.listen(port,online?'0.0.0.0':'127.0.0.1',()=>{
  console.log('ParisPromax Sandbox · '+origin);
  if(!online && process.platform==='win32')require('node:child_process').execFile('rundll32.exe',['url.dll,FileProtocolHandler',origin],()=>{});
});
module.exports={server,origin};
