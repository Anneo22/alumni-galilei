// Local-only HTTP contract checks. No target URL, remote bindings, real accounts or real providers.
const assert = require('node:assert/strict');
const {randomUUID, randomBytes, createHmac, createHash} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const {getPlatformProxy, unstable_splitSqlQuery, unstable_dev} = require('wrangler');
const site = path.resolve(__dirname, '..');
const {SITE, createMember, hashPassword} = require('../src/area.js');
const store = require('../src/store.js');
const port = 8803, local = `https://127.0.0.1:${port}`;
const temp = () => randomBytes(24).toString('hex');
const signKey = temp(), hmacKey = temp(), password = temp();
const wa = 'https://chat.whatsapp.com/FixtureOnly', meta = 'Vault Fixture Index';
const cardEmail = 'published-card@example.com', hiddenEmail = 'private-card@example.com';
const hiddenContacts = [hiddenEmail,'+12025550129','fixturehidden','fixture-private-li'];
const names = {}, emails = {}, ids = {}, cookies = {}, checks = [];
const pathOf = action => '/api/fondatori/' + action;
const routes = ['esito','accesso','mail','telegram/reset','telegram/revoca-tutti','telegram/webhook','whatsapp','segreti','testimone','segnalazioni/archivia'].map(pathOf);
const pages = ['/area','/area/profilo','/area/impostazioni'];
const secretFields = {action:'add', nome:meta, sblocca:'Fixture service', dove:'Vault fixture', chi:'Test team'};
let requests = 0;
async function check(label, run) {
  try { await run(); checks.push([label,'PASS']); }
  catch (err) { checks.push([label,'FAIL',err.message.split('\n')[0]]); }
}
function need(ok, msg) { if (!ok) throw Error(msg); }
function http(route, {role, method='GET', origin=SITE, data, extra={}}={}) {
  need(route.startsWith('/') && !route.startsWith('//'), 'only loopback paths accepted');
  const headers = {...extra};
  if (role && cookies[role]) headers.Cookie = cookies[role];
  if (method === 'POST' && origin !== null) headers.Origin = origin;
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  requests++;
  return new Promise((resolve,reject) => {
    // Only the self-signed loopback TLS certificate is exempt. Never follow a redirect.
    const req = https.request(local + route, {headers, method, rejectUnauthorized:false, timeout:10000}, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', chunk => body += chunk);
      res.on('end', () => resolve({status:res.statusCode, headers:res.headers, body}));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(Error('local request timed out')));
    req.on('error',reject); req.end(data === undefined ? undefined : JSON.stringify(data));
  });
}
function guarded(r) {
  need(/(?:^|,)\s*no-store\b/i.test(r.headers['cache-control'] || ''), 'missing no-store');
  const csp = r.headers['content-security-policy'] || '';
  need(/default-src\s/.test(csp) && /frame-ancestors 'none'/.test(csp), 'missing CSP or frame-ancestors');
  need(r.headers['x-frame-options'] === 'DENY', 'missing frame denial');
}
async function response(route, options, status) {
  const r = await http(route, options);
  need(r.status === status, `${options.method || 'GET'} ${route.split('?')[0]}: expected ${status}, received ${r.status}`);
  guarded(r); return r;
}
const post = (route,role,data,status=200) => response(route,{method:'POST',role,data},status);
function absent(body, markers) {
  for (const x of markers) need(!body.includes(x) && !body.includes(encodeURIComponent(x)), 'private fixture value appeared in response');
}
function denyBody(r) {
  absent(r.body, [...Object.values(names),...Object.values(emails),cardEmail,hiddenEmail,meta,wa,'id="tile-segreti"','id="tile-collegamenti"','id="members-list"','data-grip=','chat.whatsapp.com/','t.me/+','t.me/joinchat/']);
}
function errorJson(r, code) { denyBody(r); assert.deepEqual(JSON.parse(r.body), {ok:false,error:code}); }
function signed(route, id, action) {
  const payload = `${route}?id=${id}&a=${action}&exp=${Math.floor(Date.now()/1000)+3600}`;
  return payload + '&s=' + createHmac('sha256',signKey).update(payload).digest('hex').slice(0,32);
}
async function seed(proxy) {
  const env = {...proxy.env,EMAIL_HMAC_KEY:hmacKey};
  const migrations = path.join(site,'migrations');
  for (const f of fs.readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort()) {
    const stmts = unstable_splitSqlQuery(fs.readFileSync(path.join(migrations,f),'utf8'));
    await env.DB.batch(stmts.map(s=>env.DB.prepare(s)));
  }
  const pw = await hashPassword(password);
  for (const role of ['pending','approve','adult','minor','revoked','founder','card']) {
    names[role] = 'Fixture ' + role; emails[role] = 'registration-'+role+'@example.com';
    const v = {nome:names[role],email:emails[role],ruolo:role==='minor'?'studente':'ex',maggiorenne:role!=='minor',anno:new Date().getFullYear()-2,sezione:'A'};
    if (role === 'pending' || role === 'approve') {
      ids[role] = randomUUID(); await store.createPending(env,{id:ids[role],v}); continue;
    }
    ids[role] = await createMember(env,{...v, presentabile:role==='card', fondatore:role==='founder'});
    const m = await store.getMember(env,ids[role]); m.pw = pw;
    if (role==='card') m.v.contatti = [{t:'email',v:cardEmail,vis:true},{t:'email',v:hiddenEmail,vis:false},{t:'tel',v:hiddenContacts[1],vis:false},{t:'tg',v:'@'+hiddenContacts[2],vis:false},{t:'li',v:'https://www.linkedin.com/in/'+hiddenContacts[3]+'/',vis:false}];
    await store.saveMember(env,m);
  }
  // An actually expired founder session row, distinct from an unknown random cookie.
  const expired = temp(); cookies.expired = 'ag_s='+expired; cookies.unknown = 'ag_s='+temp();
  await store.createSession(env,{token:expired,memberId:ids.founder,sid:'old',ttl:5},Date.now()-60000);
}
async function login(role) {
  const r = await post('/api/chiave/entra-password',null,{email:emails[role],pw:password});
  const session = (r.headers['set-cookie'] || []).find(c=>c.startsWith('ag_s='));
  need(session && ['HttpOnly','Secure','SameSite=Lax'].every(flag=>session.split('; ').includes(flag)), 'session cookie flags missing');
  cookies[role] = session.split(';')[0];
}
async function contracts(dbEnv) {
  await check('Founder route inventory matches handlers and dashboard client', async()=>{
    const found = new Set(['worker.js','area.js','fondatori.js'].flatMap(f=>Array.from(fs.readFileSync(path.join(site,'src',f),'utf8').matchAll(/['"](\/api\/fondatori\/[\w/-]+)['"]/g), m=>m[1])));
    assert.deepEqual(new Set(routes),found);
  });
  await check('Public home, rules, privacy and login pages contain no invites or private fixtures',async()=>{
    for (const route of ['/','/privacy','/regole','/accedi']) {
      const r = await http(route); need(r.status===200,'public page did not load: '+route); denyBody(r);
    }
  });
  for (const role of ['founder','adult','minor','revoked','card']) await check(`Real login and protected cookie: ${role}`,()=>login(role));
  await check('Pending applicant cannot obtain a cookie',async()=>{
    const r = await post('/api/chiave/entra-password',null,{email:emails.pending,pw:password},401);
    errorJson(r,'credenziali'); need(!r.headers['set-cookie'],'issued session');
  });
  await check('Founder revocation kills a previously working session',async()=>{
    await response('/area',{role:'revoked'},200);
    await post(pathOf('accesso'),'founder',{a:'revoca',id:ids.revoked,currentPw:password});
    const r = await response('/area',{role:'revoked'},303); denyBody(r); assert.equal(r.headers.location,'/accedi');
  });
  const fakeToken = 'ghp_'+'fixture'.repeat(6);
  await check('Secrets index rejects token-shaped values; accepts only metadata fields',async()=>{
    for (const [field,value] of [['nome',fakeToken],['sblocca',temp()],['dove','https://share.1password.com/fixture-only'],['chi',fakeToken],['rinnovo',fakeToken]]) {
      const rejected = await post(pathOf('segreti'),'founder',{...secretFields,[field]:value,currentPw:password},400);
      assert.equal(JSON.parse(rejected.body).error,'segreto'); absent(rejected.body,[value]);
    }
    const r = await post(pathOf('segreti'),'founder',{...secretFields,value:fakeToken,currentPw:password});
    absent(r.body,[fakeToken]); const {items} = JSON.parse(r.body); assert.equal(items.length,1);
    assert.deepEqual(Object.keys(items[0]).sort(),['id','nome','sblocca','dove','chi','rinnovo','overdue'].sort());
    assert.equal(items[0].nome,meta);
  });
  await check('Founder can see requests, members, consoles and metadata, not secret values',async()=>{
    const r = await response('/fondatori',{role:'founder'},200);
    for (const v of [meta,names.minor,emails.pending,'id="members-list"','id="tile-collegamenti"','data-grip=','id="tile-segreti"']) need(r.body.includes(v),'missing dashboard control');
    absent(r.body,[signKey,hmacKey,password,fakeToken,...hiddenContacts]);
  });
  const actions = [signed('/api/esito',ids.pending,'no'),signed('/api/esito',ids.pending,'ok'),...['nuovo','revoca','maggiorenne'].map(a=>signed('/api/accesso',a==='maggiorenne'?ids.minor:ids.adult,a))];
  const inviteCount = () => dbEnv.DB.prepare('SELECT COUNT(*) AS n FROM invites WHERE member_id=?').bind(ids.adult).first('n');
  const initialInvites = await inviteCount();
  for (const role of ['anonymous','pending','unknown','expired','revoked','adult','minor']) {
    const member = role==='adult'||role==='minor';
    await check(`${role}: dashboard and ALL ${routes.length} founder APIs (GET/POST, body and status)`,async()=>{
      for (const method of ['GET','POST']) {
        const r = await response('/fondatori',{role,method},303); assert.equal(r.headers.location,member?'/area':'/accedi?next=%2Ffondatori'); denyBody(r);
      }
      for (const route of routes) {
        errorJson(await response(route,{role},405),'method');
        errorJson(await post(route,role,{},member?403:401),member?'fondatori':'accesso');
      }
    });
    await check(`${role}: signed approval/access links cannot disclose or act`,async()=>{
      for (const route of actions) for (const method of ['GET','POST']) {
        const r = await response(route,{role,method},member?403:method==='GET'?303:401); denyBody(r);
        if (r.status===303) need(r.headers.location.startsWith('/accedi?next='),'wrong sign-in redirect');
      }
    });
    if (!member) await check(`${role}: personal pages and Telegram deny without links`,async()=>{
      for (const route of pages) { const r = await response(route,{role},303); assert.equal(r.headers.location,'/accedi'); denyBody(r); }
      errorJson(await post('/api/area/telegram',role,{},401),'accesso');
    });
  }
  await check('Founder: GET is read-only; invalid signed links fail even when logged in',async()=>{
    for (const route of actions) {
      const marker = route.startsWith('/api/esito?') ? emails.pending : route.includes('a=maggiorenne') ? emails.minor : emails.adult;
      for (let j=0;j<2;j++) need((await response(route,{role:'founder'},200)).body.includes(marker),'confirmation not visible');
      for (const method of ['GET','POST']) denyBody(await response(route.replace(/&s=./,'&s=x'),{role:'founder',method},400));
    }
    for (const route of routes) errorJson(await response(route,{role:'founder'},405),'method');
    assert.equal(await inviteCount(),initialInvites);
    need(!!await store.getPending(dbEnv,ids.pending),'GET or denied action consumed application');
  });
  for (const origin of [null,'https://foreign.example.com']) await check(`Origin ${origin===null?'missing':'foreign'}: authenticated founder POST denied`,async()=>{
    for (const route of routes) errorJson(await response(route,{role:'founder',method:'POST',data:{},origin},403),'origin');
    for (const route of [...actions,'/esci']) denyBody(await response(route,{role:'founder',method:'POST',origin},403));
  });
  await check('Peer routes: authenticated origin checks, private random IDs and no word disclosure',async()=>{
    const api = '/api/area/conferme', page = '/area/conferma?id=';
    const application = {nome:'Fixture Candidatura Peer', email:'fixture-peer@example.com', anno:String(new Date().getFullYear()-4), sezione:'C', informativa:true, regole:true};
    const nominate = async (email, applicantEmail) => JSON.parse((await post('/api/iscrizione',null,{...application,email:applicantEmail,testimoni:[{email}]})).body);
    const matched = await nominate(emails.founder, application.email);
    const missing = await nominate('not-a-member@example.com', 'fixture-peer-other@example.com');
    for (const j of [matched,missing]) {
      assert.deepEqual(Object.keys(j).sort(), ['ok','parole']);
      assert.equal(j.parole.length,1);
      assert.deepEqual(Object.keys(j.parole[0]).sort(), ['parola','testimone']);
    }
    const founderArea = await response('/area',{role:'founder'},200);
    const id = founderArea.body.match(/data-peer-card="([a-f0-9-]+)"/)?.[1];
    assert.match(id || '', /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    assert.ok(founderArea.body.includes(application.nome));
    absent(founderArea.body,[application.email,matched.parole[0].parola]);
    const guess = randomUUID(), attempt = {id,action:'flagged'};
    errorJson(await response(api,{role:'founder'},405),'method');
    errorJson(await post(api,null,attempt,401),'accesso');
    assert.equal((await response(page+id,{},303)).headers.location,'/accedi');
    for (const origin of [null,'https://foreign.example.com']) {
      errorJson(await response(api,{role:'founder',method:'POST',data:attempt,origin},403),'origin');
      errorJson(await response(page+id,{role:'founder',method:'POST',origin},403),'origin');
    }
    for (const role of ['adult','minor']) {
      const denied = await response(page+id,{role},404);
      assert.equal(denied.body,(await response(page+guess,{role},404)).body);
      absent(denied.body,[application.nome,application.email,matched.parole[0].parola]);
      errorJson(await post(api,role,attempt,404),'mancante');
      errorJson(await post(api,role,{id:guess,action:'flagged'},404),'mancante');
    }
    errorJson(await post(api,'founder',{id:guess,action:'flagged'},404),'mancante');
    const own = await response(page+id,{role:'founder'},200);
    assert.ok(own.body.includes('Parola di conferma'));
    absent(own.body,[application.email,matched.parole[0].parola]);
    await post(api,'founder',attempt);
    assert.ok((await response('/fondatori',{role:'founder'},200)).body.includes('Possibile furto d’identità'));
    await response(page+id,{role:'founder'},404);
  });
  for (const role of ['adult','minor']) await check(`${role}: directory, hidden contacts and group privacy`,async()=>{
    for (const route of pages) {
      const r = await response(route,{role},200);
      absent(r.body,[...hiddenContacts,emails.card,names.pending,names.founder,meta,...(role==='adult'?[names.minor,emails.minor]:[names.card,cardEmail])]);
      if (route==='/area') {
        need(r.body.includes(wa),'WhatsApp invite missing');
        if (role==='adult') need(r.body.includes(names.card)&&r.body.includes(cardEmail),'visible card/contact missing');
      }
    }
    if (role==='minor') {
      errorJson(await post('/api/area/telegram',role,{},403),'accesso');
      errorJson(await post('/api/area/profilo',role,{visibile:true},403),'accesso');
    }
  });
  await check('Profile updates are scoped to the logged-in owner, not a supplied member ID',async()=>{
    const payload={id:ids.card,memberId:ids.card,citta:'Fixture owner city',visibile:false};
    const r = await post('/api/area/profilo','adult',payload); assert.deepEqual(JSON.parse(r.body),{ok:true});
    need((await response('/area/profilo',{role:'adult'},200)).body.includes(payload.citta),'owner was not updated');
    const other = await response('/area/profilo',{role:'card'},200); absent(other.body,[payload.citta]);
    for (const value of [hiddenEmail,...hiddenContacts.slice(2)]) need(other.body.includes(value),'private contact missing from its owner');
  });
  for (const [action,role] of [['no','pending'],['ok','approve']]) await check(`Decision mail (${action}): recipient comes from the application`,async()=>{
    const d = JSON.parse((await post(pathOf('esito'),'founder',{a:action,eta:'minore',id:ids[role],currentPw:password})).body);
    need(d.email===emails[role] && !!d.mailToken,'wrong decision recipient');
    const recipient = await store.getMailToken(dbEnv,d.mailToken);
    need(recipient?.recipient === emails[role] && recipient.kind === action,'mail token not bound to the applicant and decision');
    const mail = {mailToken:d.mailToken,subject:d.message.subject,text:d.message.body};
    const bad = await post(pathOf('mail'),'founder',{...mail,to:emails.adult},400); assert.equal(JSON.parse(bad.body).error,'destinatario');
    const mixed = await post(pathOf('mail'),'founder',{...mail,memberId:ids.adult},400); assert.equal(JSON.parse(mixed.body).error,'destinatario');
    const sent = await post(pathOf('mail'),'founder',mail); need(JSON.parse(sent.body).id?.startsWith('dev-'),'expected fake mail provider');
    assert.equal(JSON.parse((await post(pathOf('mail'),'founder',mail,410)).body).error,'scaduto');
  });
  await check('Segnala: adults only, same Origin, visible cards only, one open report; founders archive',async()=>{
    const api = '/api/area/segnala', body = {id:ids.card,motivo:'falso',nota:'Fixture note'};
    errorJson(await post(api,null,body,401),'accesso');
    errorJson(await post(api,'minor',body,403),'accesso');
    for (const origin of [null,'https://foreign.example.com']) errorJson(await response(api,{role:'adult',method:'POST',origin,data:body},403),'origin');
    errorJson(await post(api,'adult',{id:ids.minor,motivo:'falso'},404),'mancante');
    errorJson(await post(api,'adult',{id:ids.adult,motivo:'falso'},404),'mancante');
    errorJson(await post(api,'adult',{...body,motivo:'altro'},400),'campi');
    assert.deepEqual(JSON.parse((await post(api,'adult',body)).body),{ok:true});
    errorJson(await post(api,'adult',body,409),'doppia');
    const dash = (await response('/fondatori',{role:'founder'},200)).body;
    const id = dash.match(/data-rep-archive="([a-f0-9-]+)"/)?.[1]; need(id && dash.includes('Fixture note'),'report missing from the dashboard');
    for (const role of ['adult','card']) errorJson(await post(pathOf('segnalazioni/archivia'),role,{id},403),'fondatori');
    for (const origin of [null,'https://foreign.example.com']) errorJson(await response(pathOf('segnalazioni/archivia'),{role:'founder',method:'POST',origin,data:{id}},403),'origin');
    assert.deepEqual(JSON.parse((await post(pathOf('segnalazioni/archivia'),'founder',{id})).body),{ok:true});
    need(!(await response('/fondatori',{role:'founder'},200)).body.includes('data-rep-archive="'+id),'archived report still listed');
  });
  await assistants();
  await check('Logout kills the old cookie server-side',async()=>{
    await response('/area',{role:'card'},200); await response('/esci',{role:'card',method:'POST'},303);
    const r = await response('/area',{role:'card'},303); assert.equal(r.headers.location,'/accedi'); denyBody(r);
  });
}
// ---- AI assistants: /mcp (src/mcp.js) and its OAuth sign-in (src/oauth.js) ----
const mcpCall = (name,args,token,origin=null) => http('/mcp',{method:'POST',origin,data:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}},extra:token?{Authorization:'Bearer '+token}:{}});
const b64u = b => Buffer.from(b).toString('base64url');
async function assistants() {
  let client;
  const CHALLENGE = 'Bearer resource_metadata="https://alumnigalileipz.org/.well-known/oauth-protected-resource/mcp", scope="membro"';
  await check('AI assistants: discovery metadata carries no private data and advertises CIMD',async()=>{
    for (const route of ['/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-authorization-server']) {
      const r = await http(route); need(r.status===200,'metadata missing: '+route); denyBody(r); absent(r.body,[signKey,hmacKey]);
    }
    const prm = JSON.parse((await http('/.well-known/oauth-protected-resource')).body);
    assert.equal(prm.resource,SITE+'/mcp'); assert.deepEqual(prm.authorization_servers,[SITE]);
    const as = JSON.parse((await http('/.well-known/oauth-authorization-server')).body);
    assert.equal(as.client_id_metadata_document_supported,true); assert.deepEqual(as.token_endpoint_auth_methods_supported,['none']);
  });
  await check('AI assistants: every MCP message without a token, initialize included, gets the 401 challenge and no data',async()=>{
    for (const [method,params] of [['initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'probe',version:'1'}}],['tools/list',{}],['resources/read',{uri:'ui://alumni-galilei/schede-v1.html'}]]) {
      const r = await http('/mcp',{method:'POST',origin:null,data:{jsonrpc:'2.0',id:1,method,params}});
      need(r.status===401,`${method}: expected 401, received ${r.status}`); guarded(r); denyBody(r);
      assert.equal(r.headers['www-authenticate'],CHALLENGE); need(!/"result"|serverInfo|cerca_persone/.test(r.body),`${method}: data before sign-in`);
    }
    for (const name of ['leggi_regolamento','spiega_iscrizione']) { const r = await mcpCall(name,{}); need(r.status===401,`${name}: expected 401, received ${r.status}`); guarded(r); denyBody(r); }
  });
  await check('AI assistants: member tools without a valid token get the 401 challenge, never data',async()=>{
    for (const token of [null,'agt_'+'x'.repeat(43),'not-a-token']) for (const name of ['leggi_profilo','modifica_profilo','cerca_persone']) {
      const r = await mcpCall(name,{testo:'Fixture',citta:'x'},token); need(r.status===401,`${name}: expected 401, received ${r.status}`); guarded(r); denyBody(r);
      need(/resource_metadata="https:\/\/alumnigalileipz\.org\/\.well-known\/oauth-protected-resource\/mcp"/.test(r.headers['www-authenticate']||''),'missing WWW-Authenticate challenge');
    }
    need((await http('/mcp',{method:'POST',origin:'https://foreign.example.com',data:{jsonrpc:'2.0',id:1,method:'tools/list'}})).status===403,'foreign Origin accepted on /mcp');
  });
  await check('AI assistants: registration refuses redirects outside the allowlist',async()=>{
    const bad = await http('/oauth/register',{method:'POST',origin:null,data:{client_name:'x',redirect_uris:['https://foreign.example.com/cb']}});
    need(bad.status===400,'foreign redirect registered');
    const ok = await http('/oauth/register',{method:'POST',origin:null,data:{client_name:'Claude',redirect_uris:['https://claude.ai/api/mcp/auth_callback']}});
    need(ok.status===201,'registration failed'); client = JSON.parse(ok.body);
  });
  const pk = () => { const verifier = b64u(randomBytes(32)); return {verifier, challenge: b64u(createHash('sha256').update(verifier).digest())}; };
  const params = challenge => ({response_type:'code',client_id:client.client_id,redirect_uri:client.redirect_uris[0],code_challenge:challenge,code_challenge_method:'S256',state:'s1',resource:SITE+'/mcp'});
  const authorizeRoute = challenge => '/oauth/authorize?'+new URLSearchParams(params(challenge));
  await check('AI assistants: CIMD client_id URLs that are not public https documents are refused without a fetch',async()=>{
    for (const id of ['http://claude.ai/oauth/x','https://127.0.0.1/client.json','https://[::1]/client.json','https://localhost/client.json','https://claude.ai:8443/client.json','https://claude.ai/client.json?x=1','https://intranet/client.json']) {
      const route = '/oauth/authorize?'+new URLSearchParams({response_type:'code',client_id:id,redirect_uri:'https://claude.ai/api/mcp/auth_callback',code_challenge:'a'.repeat(43),code_challenge_method:'S256',state:'s1'});
      const r = await response(route,{role:'adult'},400); denyBody(r); need(!r.headers.location,'redirected for '+id);
    }
  });
  await check('AI assistants: anonymous, pending and minor sessions never obtain a code',async()=>{
    const p = pk();
    for (const role of ['anonymous','unknown','expired']) {
      const r = await response(authorizeRoute(p.challenge),{role},303); need(r.headers.location.startsWith('/accedi?next='),'no sign-in redirect'); denyBody(r);
      errorJson(await post('/oauth/consenso',role,{params:params(p.challenge),consenti:true},401),'accesso');
    }
    const page = await response(authorizeRoute(p.challenge),{role:'minor'},200); need(page.body.includes('Riservato ai maggiorenni'),'minor consent page');
    const d = JSON.parse((await post('/oauth/consenso','minor',{params:params(p.challenge),consenti:true})).body);
    const u = new URL(d.redirect); need(u.searchParams.get('error')==='access_denied' && !u.searchParams.get('code'),'minor received a code');
    for (const origin of [null,'https://foreign.example.com']) errorJson(await response('/oauth/consenso',{role:'adult',method:'POST',origin,data:{params:params(p.challenge),consenti:true}},403),'origin');
  });
  await check('AI assistants: adult flow; search shows visible cards without contacts, no minors; Revoca is immediate',async()=>{
    const p = pk();
    const page = await response(authorizeRoute(p.challenge),{role:'adult'},200);
    need(page.body.includes('Collega Claude') && page.body.includes(names.adult),'consent page missing');
    const d = JSON.parse((await post('/oauth/consenso','adult',{params:params(p.challenge),consenti:true})).body);
    const code = new URL(d.redirect).searchParams.get('code'); need(code,'no code');
    const tok = await http('/oauth/token',{method:'POST',origin:null,data:{grant_type:'authorization_code',code,code_verifier:p.verifier,client_id:client.client_id,redirect_uri:client.redirect_uris[0],resource:SITE+'/mcp'}});
    need(tok.status===200,'token exchange failed: '+tok.status); const {access_token} = JSON.parse(tok.body);
    const init = await http('/mcp',{method:'POST',origin:null,data:{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'probe',version:'1'}}},extra:{Authorization:'Bearer '+access_token}});
    need(init.status===200 && JSON.parse(init.body).result.serverInfo.name==='alumni-galilei','initialize with a token failed'); guarded(init);
    const list = await http('/mcp',{method:'POST',origin:null,data:{jsonrpc:'2.0',id:2,method:'tools/list'},extra:{Authorization:'Bearer '+access_token}});
    assert.deepEqual(JSON.parse(list.body).result.tools.map(t=>t.name),['leggi_regolamento','spiega_iscrizione','leggi_profilo','modifica_profilo','cerca_persone']);
    const rules = await mcpCall('leggi_regolamento',{},access_token); need(rules.status===200,'regolamento with a token failed'); denyBody(rules);
    const search = await mcpCall('cerca_persone',{testo:'Fixture'},access_token); guarded(search);
    need(search.body.includes(names.card),'visible card not found');
    absent(search.body,[cardEmail,...hiddenContacts,emails.card,emails.adult,names.minor,emails.minor,names.pending,meta,wa,signKey,hmacKey]);
    const me = await mcpCall('leggi_profilo',{},access_token); need(me.body.includes(names.adult),'own profile missing'); absent(me.body,[emails.adult,cardEmail]);
    const settings = await response('/area/impostazioni',{role:'adult'},200); need(settings.body.includes('Assistenti collegati'),'Assistenti collegati missing');
    const grant = (settings.body.match(/data-ai-revoke="([^"]+)"/)||[])[1]; need(grant,'no Revoca button');
    errorJson(await response('/api/area/assistenti/revoca',{role:'adult',method:'POST',origin:'https://foreign.example.com',data:{id:grant}},403),'origin');
    errorJson(await post('/api/area/assistenti/revoca','minor',{id:grant},404),'assistente');
    await post('/api/area/assistenti/revoca','adult',{id:grant});
    need((await mcpCall('leggi_profilo',{},access_token)).status===401,'token alive after Revoca');
  });
}
async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'ag-security-')); const cwd = process.cwd();
  let server,proxy;
  try {
    process.chdir(tmp);
    // Never inherit the site's .dev.vars, database IDs, rate limiter, scheduled jobs or mail binding.
    fs.cpSync(path.join(site,'src'),'src',{recursive:true});
    const date = fs.readFileSync(path.join(site,'wrangler.toml'),'utf8').match(/^compatibility_date = "([^"]+)"/m)[1];
    const config = path.join(tmp,'wrangler.json');
    fs.writeFileSync(config,JSON.stringify({name:'ag-security',main:'src/worker.js',compatibility_date:date,assets:{directory:path.join(site,'public'),binding:'ASSETS',run_worker_first:true},d1_databases:[{binding:'DB',database_name:'fixtures',database_id:randomUUID()}]}));
    fs.writeFileSync('.dev.vars',`SIGN_KEY=${signKey}\nEMAIL_HMAC_KEY=${hmacKey}\nWHATSAPP_URL=${wa}\nRESEND_API_KEY=dev-fake\nAREA=1\nTO=inbox@example.com\n`,{mode:0o600});
    proxy = await getPlatformProxy({configPath:config,remoteBindings:false}); await seed(proxy);
    const start = vars=>unstable_dev(path.join(tmp,'src/worker.js'),{config,ip:'127.0.0.1',port,local:true,localProtocol:'https',persist:true,vars,logLevel:'error',experimental:{disableDevRegistry:true,disableExperimentalWarning:true,watch:false}});
    server = await start({DEV:'0'}); need(server.port===port,'reserved loopback port not acquired');
    await contracts(proxy.env); await server.stop(); server=null;
    // Only this phase enables the worker's Telegram fake. DEV bypasses Origin; never use it for the CSRF assertions above.
    server = await start({DEV:'1',TELEGRAM_BOT_TOKEN:'dev-fake',TELEGRAM_CHAT_ID:'-100'});
    need(server.port===port,'reserved loopback port not acquired');
    await check('Configured Telegram: adult receives mock invite; minor is refused',async()=>{
      const r = await post('/api/area/telegram','adult',{}); need(JSON.parse(r.body).link?.startsWith('https://t.me/+dev'),'missing fake invite');
      errorJson(await post('/api/area/telegram','minor',{},403),'accesso');
      for (const role of ['anonymous','pending','revoked']) errorJson(await post('/api/area/telegram',role,{},401),'accesso');
      for (const route of pages) absent((await response(route,{role:'minor'},200)).body,['t.me/+']);
    });
  } finally {
    try { if (server) await server.stop(); if (proxy) await proxy.dispose(); }
    finally { process.chdir(cwd); fs.rmSync(tmp,{recursive:true,force:true}); }
  }
}
main().catch(e=>{checks.push(['Harness setup/cleanup','FAIL',e.message.split('\n')[0]]);}).finally(()=>{
  console.table(checks.map(([check,result,reason])=>({result,check,...reason && {reason}})));
  const failures = checks.filter(c=>c[1]==='FAIL').length;
  console.log(`security: ${checks.length-failures} passed, ${failures} failed; ${requests} loopback requests`);
  if (failures) process.exitCode = 1;
});
