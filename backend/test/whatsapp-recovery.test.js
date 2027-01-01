const test = require('node:test');
const assert = require('node:assert/strict');
const {createRecovery} = require('../src/services/whatsappRecovery');
const env = {TWILIO_ACCOUNT_SID:'AC'+'a'.repeat(32), TWILIO_AUTH_TOKEN:'mock',
  PPM_WHATSAPP_VERIFY_SID:'VA'+'b'.repeat(32),PPM_WHATSAPP_RECOVERY:'true',REDIS_URL:'mock'};
const user = {id:'demo', passwordHash:'mock', authVersion:0, phone:'+22600000000'};
function fixture(channel='whatsapp') {
  const flags = new Set(), attempts = new Map();
  const store = {
    incrementWindow:async key => {attempts.set(key, (attempts.get(key)||0)+1);return attempts.get(key)},
    setFlag:async (ns,id,ms)=>{assert.equal(ms,300000);flags.add(id);return true},
    readFlag:async (ns,id)=>flags.has(id),
    clearKeys:async ([[ns,id]])=>flags.delete(id),
  };
  let calls=0;
  const request = async (url,{body})=>{
    calls++;
    const start=url.endsWith('/Verifications');
    if(start)assert.equal(body.get('Channel'),'whatsapp');
    return {ok:true,json:async()=>({service_sid:env.PPM_WHATSAPP_VERIFY_SID,channel,to:user.phone,
      status:!start && body.get('Code')==='123456'?'approved':'pending',sid:'VE'+'e'.repeat(32)})};
  };
  return {r:createRecovery({env,store,request}),flags,store,calls:()=>calls};
}
test('disabled without configuration, no legacy reset',async()=>{
  assert.equal(createRecovery({env:{}}).enabled,false);
  const {r,calls}=fixture();assert.equal(await r.start(null),false);
  assert.equal(await r.start({...user,passwordHash:null}),false);assert.equal(calls(),0);
});
test('one use only, bound to account version and phone',async()=>{
  const {r}=fixture();assert.ok(await r.start(user));assert.equal(await r.start(user),false);
  assert.equal(await r.check(user,'000000'),false);
  assert.equal(await r.check({...user,authVersion:1},'123456'),false);
  assert.equal(await r.check({...user,phone:'+22611111111'},'123456'),false);
  assert.ok(await r.check(user,'123456'));assert.equal(await r.check(user,'123456'),false);
});
test('expiry, wrong channel and outage',async()=>{
  const {r,flags,store}=fixture();await r.start(user);flags.clear();
  assert.equal(await r.check(user,'123456'),false);
  assert.equal(await fixture('sms').r.start(user),false);
  store.incrementWindow=async()=>null;assert.equal(await r.start(user),false);
});
test('five attempts then block',async()=>{
  const {r,calls}=fixture();await r.start(user);
  for(let i=0;i<5;i++)assert.equal(await r.check(user,'000000'),false);
  assert.equal(await r.check(user,'123456'),false);assert.equal(calls(),6);
});
