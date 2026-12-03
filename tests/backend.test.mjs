import {test} from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {pathToFileURL} from 'node:url';
const dir=await mkdtemp(tmpdir()+'/translate-test-');
async function bundle(path){const outfile=dir+'/'+path.split('/').at(-1)+'.mjs';await build({entryPoints:[path],outfile,bundle:true,platform:'node',format:'esm'});return import(pathToFileURL(outfile));}
const {defaults,settingsSchema,publicSettings,sitePolicy,matchesSite}=await bundle('src/core/settings.ts');
const {TranslationEngine,cacheKey}=await bundle('src/background/engine.ts');
const {createProvider,parseTranslations,endpointURL,TranslationError,language}=await bundle('src/background/providers.ts');
process.on('exit',()=>{void rm(dir,{recursive:true,force:true});});
test('settings reject malformed styles, keys stay out of public settings',()=>{assert.ok(settingsSchema.safeParse(defaults).success);assert.equal('providers' in publicSettings(defaults),false);assert.equal(settingsSchema.safeParse({...defaults,style:{...defaults.style,color:'url(https://example.com)'}}).success,false);assert.equal(settingsSchema.safeParse({...defaults,batchSize:0}).success,false);});
test('site blocklist wins and subdomain matching is boundary-aware',()=>{const s={...publicSettings(defaults),autoTranslate:true,blockSites:['*.example.com']};assert.equal(sitePolicy('a.example.com',s),'blocked');assert.equal(sitePolicy('notexample.com',s),'auto');assert.equal(matchesSite('example.com','*.example.com'),true);assert.equal(matchesSite('evil-example.com','*.example.com'),false);});
test('provider boundaries reject redirects in URL, credentials, insecure remote endpoints',()=>{for(const url of ['http://evil.test/v1','https://key:secret@example.com','https://example.com?key=secret','https://example.com/#key'])assert.throws(()=>endpointURL(url));assert.equal(endpointURL('http://127.0.0.1:1234/v1').hostname,'127.0.0.1');assert.equal(language('zh-TW'),'ZH-HANT');});
test('model output must contain exact array count and strings',()=>{assert.deepEqual(parseTranslations('```json\n["好"]\n```',1),['好']);for(const output of ['{}','[1]','[]','not JSON'])assert.throws(()=>parseTranslations(output,1));});
test('OpenAI request headers, prompt and hostile output remain plain strings',async()=>{const original=globalThis.fetch;let captured;globalThis.fetch=async(url,init)=>{captured={url,init};return Response.json({choices:[{message:{content:JSON.stringify(['<img onerror=alert(1)>'])}}],usage:{prompt_tokens:4,completion_tokens:2}});};try{const result=await createProvider('openai').translate({texts:['hello'],source:'en',target:'zh-TW',config:{...defaults.providers.openai,apiKey:'test-secret'}});assert.deepEqual(result.texts,['<img onerror=alert(1)>']);assert.equal(result.inputTokens,4);assert.equal(captured.init.headers.Authorization,'Bearer test-secret');assert.equal(captured.init.redirect,'error');assert.equal(captured.init.credentials,'omit');assert.equal(captured.url.toString().includes('test-secret'),false);assert.match(JSON.parse(captured.init.body).messages[0].content,/zh-TW/);}finally{globalThis.fetch=original;}});
test('Gemini and DeepL response mapping, language codes, key headers',async()=>{const original=globalThis.fetch;let requests=[];globalThis.fetch=async(url,init)=>{requests.push({url:String(url),init});return String(url).includes('generateContent')?Response.json({candidates:[{content:{parts:[{text:'["你好"]'}]}}],usageMetadata:{promptTokenCount:8,candidatesTokenCount:3}}):Response.json({translations:[{text:'你好'}]});};try{for(const id of ['gemini','deepl']){const r=await createProvider(id).translate({texts:['hello'],source:'auto',target:'zh-TW',config:{...defaults.providers[id],apiKey:'secret'}});assert.deepEqual(r.texts,['你好']);}assert.equal(requests[0].init.headers['x-goog-api-key'],'secret');assert.equal(requests[0].url.includes('secret'),false);assert.equal(JSON.parse(requests[1].init.body).target_lang,'ZH-HANT');assert.equal('source_lang' in JSON.parse(requests[1].init.body),false);}finally{globalThis.fetch=original;}});
test('HTTP errors never include provider error body or API secrets',async()=>{const original=globalThis.fetch;globalThis.fetch=async()=>new Response('test-secret full private response',{status:429,headers:{'retry-after':'2'}});try{await assert.rejects(createProvider('openai').translate({texts:['x'],source:'en',target:'zh-TW',config:{...defaults.providers.openai,apiKey:'test-secret'}}),e=>e instanceof TranslationError&&e.retryable&&e.retryAfterMs===2000&&!e.message.includes('test-secret'));}finally{globalThis.fetch=original;}});
function fixture(){let saved={};let calls=0;const store={load:async()=>saved,save:async(cache,stats)=>{saved=structuredClone({cache,stats});}};const engine=new TranslationEngine(store,()=>({translate:async i=>{calls++;return {texts:i.texts.map(t=>'譯:'+t),inputTokens:5,outputTokens:3};}}),async()=>{});return {engine,store,get calls(){return calls;}};}
test('deduplicates batch/concurrent requests, persists cache and stats across worker restart',async()=>{const f=fixture();const [a,b]=await Promise.all([f.engine.translate(['one','one','two'],defaults),f.engine.translate(['one'],defaults)]);assert.deepEqual(a,['譯:one','譯:one','譯:two']);assert.deepEqual(b,['譯:one']);assert.equal(f.calls,1);const next=new TranslationEngine(f.store,()=>({translate:async()=>{throw Error('cache missed');}}));assert.deepEqual(await next.translate(['two'],defaults),['譯:two']);const stats=await next.getStats();assert.equal(stats.requests,1);assert.equal(stats.cacheHits,2);assert.equal(stats.inputTokens,5);await next.clear('cache');assert.equal((await next.getStats()).requests,1);await next.clear('stats');assert.equal((await next.getStats()).requests,0);});
test('cache identity changes with model, prompt, provider and language but excludes secret',async()=>{const key=await cacheKey(defaults,'en','zh-TW','hello');for(const modified of [{...defaults,provider:'gemini'},{...defaults,providers:{...defaults.providers,openai:{...defaults.providers.openai,model:'other'}}},{...defaults,providers:{...defaults.providers,openai:{...defaults.providers.openai,prompt:'other'}}}])assert.notEqual(await cacheKey(modified,'en','zh-TW','hello'),key);assert.notEqual(await cacheKey(defaults,'en','ja','hello'),key);assert.equal(await cacheKey({...defaults,providers:{...defaults.providers,openai:{...defaults.providers.openai,apiKey:'new'}}},'en','zh-TW','hello'),key);});
test('failed batch does not poison queue or populate results',async()=>{let fail=true;const engine=new TranslationEngine({load:async()=>({}),save:async()=>{}},()=>({translate:async i=>{if(fail)throw Error('failed');return {texts:i.texts,inputTokens:0,outputTokens:0};}}),async()=>{});await assert.rejects(engine.translate(['hello'],defaults));fail=false;assert.deepEqual(await engine.translate(['hello'],defaults),['hello']);assert.equal((await engine.getStats()).errors,1);});
test('engine retries transient HTTP errors, rate-limits attempts, never retries authentication errors',async()=>{const original=globalThis.fetch;let calls=0;const sleeps=[];globalThis.fetch=async()=>{calls++;return calls===1?new Response('',{status:429,headers:{'retry-after':'1'}}):Response.json({choices:[{message:{content:'["好"]'}}]});};try{const s=structuredClone(defaults);s.providers.openai.apiKey='test';const engine=new TranslationEngine({load:async()=>({}),save:async()=>{}},undefined,async ms=>{sleeps.push(ms);});assert.deepEqual(await engine.translate(['hello'],s),['好']);assert.equal(calls,2);assert.ok(sleeps.some(ms=>ms>=1000));assert.equal((await engine.getStats()).requests,2);globalThis.fetch=async()=>{calls++;return new Response('',{status:401});};await assert.rejects(engine.translate(['different'],s),/401/);assert.equal(calls,3);}finally{globalThis.fetch=original;}});
test('fresh install uses plain style with hover disabled and old styles migrate',()=>{assert.equal(defaults.style.theme,'plain');assert.equal(defaults.hover,false);const old=structuredClone(defaults);delete old.style.theme;assert.equal(settingsSchema.parse(old).style.theme,'highlight');assert.equal(settingsSchema.safeParse({...defaults,style:{...defaults.style,theme:'unsafe'}}).success,false);});
test('subtitle jobs run before waiting page work, without concurrent provider calls',async()=>{
 let unblock;let enter;const entered=new Promise(r=>enter=r);const order=[];
 const engine=new TranslationEngine({load:async()=>({}),save:async()=>{}},()=>({translate:async i=>{order.push(i.texts[0]);if(i.texts[0]==='running'){enter();await new Promise(r=>unblock=r);}return {texts:i.texts,inputTokens:0,outputTokens:0};}}),async()=>{});
 const first=engine.translate(['running'],defaults);await entered;
 const normal=engine.translate(['comment'],defaults);const captions=engine.translate(['caption'],defaults,'en','zh-TW',true);unblock();await Promise.all([first,normal,captions]);assert.deepEqual(order,['running','caption','comment']);
});
test('long normal translation yields between batches to subtitles',async()=>{
 let unblock;let enter;const entered=new Promise(r=>enter=r);const order=[];
 const engine=new TranslationEngine({load:async()=>({}),save:async()=>{}},()=>({translate:async i=>{order.push(i.texts[0]);if(i.texts[0]==='one'){enter();await new Promise(r=>unblock=r);}return {texts:i.texts,inputTokens:0,outputTokens:0};}}),async()=>{});
 const s={...defaults,batchSize:1};const page=engine.translate(['one','two'],s);await entered;const caption=engine.translate(['caption'],s,'en','zh-TW',true);unblock();await Promise.all([page,caption]);assert.deepEqual(order,['one','caption','two']);
});
test('active role composes prompt, isolates cache keys, and leaves useRole=false unaltered',async()=>{
 const old=structuredClone(defaults);delete old.activeRole;delete old.customRoles;
 const migrated=settingsSchema.parse(old);assert.equal(migrated.activeRole,'general');assert.deepEqual(migrated.customRoles,[]);
 assert.equal('activeRole' in publicSettings(defaults),true);assert.equal('customRoles' in publicSettings(defaults),true);
 assert.equal(settingsSchema.safeParse({...defaults,activeRole:'bad id!'}).success,false);

 const custom={id:'custom-docs',name:'Docs',description:'',prompt:'Keep CLI flags intact.',translateCodeComments:true,preserveInlineCode:true,builtIn:false};
 const s1={...defaults,activeRole:'general',customRoles:[custom]};
 const s2={...defaults,activeRole:'code-article',customRoles:[custom]};
 const s3={...defaults,activeRole:'custom-docs',customRoles:[custom]};
 const k1=await cacheKey(s1,'en','zh-TW','hello');
 const k2=await cacheKey(s2,'en','zh-TW','hello');
 const k3=await cacheKey(s3,'en','zh-TW','hello');
 assert.notEqual(k1,k2);assert.notEqual(k1,k3);assert.notEqual(k2,k3);

 const prompts=[];
 const engine=new TranslationEngine({load:async()=>({}),save:async()=>{}},()=>({translate:async i=>{prompts.push(i.config.prompt);return {texts:i.texts.map(t=>t+':'+prompts.length),inputTokens:0,outputTokens:0};}}),async()=>{});
 const r1=await engine.translate(['Run `npm test`'],s1);
 const r2=await engine.translate(['Run `npm test`'],s2);
 assert.notEqual(r1[0],r2[0]);
 assert.match(prompts[1],/Code Article Translator/);
 assert.match(prompts[1],/`\.\.\.`/);
 await engine.translate(['dict'],{...s2,providers:{...s2.providers,openai:{...s2.providers.openai,prompt:'DICTIONARY_ONLY'}}},'en','zh-TW',true,undefined,false);
 assert.equal(prompts[2],'DICTIONARY_ONLY');
});
test('untranslated Latin sentence echoed for non-Latin target is not cached',async()=>{
 let calls=0;
 let saved={};
 const store={load:async()=>saved,save:async(cache,stats)=>{saved=structuredClone({cache,stats});}};
 const engine=new TranslationEngine(store,()=>({translate:async i=>{calls++;return {texts:calls===1?i.texts:['已翻譯的句子'],inputTokens:1,outputTokens:1};}}),async()=>{});
 const sentence='Build the change and clean the diff.';
 assert.deepEqual(await engine.translate([sentence],defaults,'en','zh-TW'),[sentence]);
 assert.deepEqual(await engine.translate([sentence],defaults,'en','zh-TW'),['已翻譯的句子']);
 assert.equal(calls,2);
 assert.deepEqual(await engine.translate([sentence],defaults,'en','zh-TW'),['已翻譯的句子']);
 assert.equal(calls,2);
});
