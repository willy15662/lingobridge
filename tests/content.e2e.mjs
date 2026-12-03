/** Real Chromium DOM/observer tests. Translation transport is deliberately simulated.
 * Run: CHROME_PATH=/path/to/chrome node tests/content.e2e.mjs
 * This is not evidence that an external provider works.
 */
import {chromium} from 'playwright-core';
import {build} from 'esbuild';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const temporary=await mkdtemp(join(tmpdir(),'content-browser-'));
const bundle=join(temporary,'content.js');
await build({entryPoints:['src/content/controller.ts'],outfile:bundle,bundle:true,format:'iife',globalName:'ContentHarness',target:'chrome120'});
const settingsBundle=join(temporary,'settings.mjs');
await build({entryPoints:['src/core/settings.ts'],outfile:settingsBundle,bundle:true,format:'esm',platform:'node'});
const {defaults,publicSettings}=await import('file://'+settingsBundle);
let browser;
const checks=[];
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
 const page=await browser.newPage({viewport:{width:1000,height:800}});
 await page.setContent('<!doctype html><html><body><main><p id="first">Hello <a href="#anchor" id="link">world</a>!</p><p id="second">Read a second sentence.</p><p translate="no">Do not translate this.</p><div contenteditable="true">User secret draft.</div><pre>const code = 1;</pre><div hidden><p>Hidden private content.</p></div><div inert><p>Inert background content.</p></div><p id="ruby" translate="no"><ruby>漢字<rt>かんじ</rt></ruby></p></main></body></html>');
 await page.addScriptTag({path:bundle});
 await page.evaluate(settings=>{
  window.contentCalls=[];window.linkClicks=0;document.querySelector('#link').addEventListener('click',event=>{event.preventDefault();window.linkClicks++;});
  window.controller=new ContentHarness.PageTranslator(settings,async texts=>{window.contentCalls.push(texts);return texts.map(text=>'譯文：'+text);});window.controller.setMode('bilingual');
 },publicSettings(defaults));
 await page.waitForFunction(()=>document.querySelectorAll('[data-local-translate="result"]').length===2);
 assert.equal(await page.locator('#first > [data-local-translate="result"]').count(),1);
 assert.equal(await page.locator('#first > [data-local-translate="result"]').evaluate(element=>getComputedStyle(element).backgroundColor),'rgba(0, 0, 0, 0)');
 assert.equal(await page.locator('#first > [data-local-translate="result"]').evaluate(element=>getComputedStyle(element).marginTop),'8px');
 assert.equal(await page.locator('pre [data-local-translate], [contenteditable] [data-local-translate], [translate="no"] [data-local-translate], [hidden] [data-local-translate], [inert] [data-local-translate]').count(),0);
 await page.locator('#link').click();assert.equal(await page.evaluate(()=>window.linkClicks),1);checks.push('bilingual paragraph extraction excludes editable/code/translate=no and preserves link listener');
 await page.waitForTimeout(450);const before=await page.evaluate(()=>window.contentCalls.length);await page.waitForTimeout(450);assert.equal(await page.evaluate(()=>window.contentCalls.length),before);checks.push('own DOM writes cause no repeat API requests');
 await page.evaluate(()=>{const p=document.createElement('p');p.id='dynamic';p.textContent='A dynamically inserted paragraph.';document.querySelector('main').append(p);});
 await page.waitForFunction(()=>document.querySelector('#dynamic [data-local-translate]')?.textContent.includes('dynamically'));
 await page.evaluate(()=>document.querySelector('#dynamic').firstChild.data='Changed by the application.');
 await page.waitForFunction(()=>document.querySelector('#dynamic [data-local-translate]')?.textContent.includes('Changed by'));
 await page.evaluate(()=>document.querySelector('#dynamic').append(document.createTextNode(' Newly appended text.')));
 await page.waitForFunction(()=>document.querySelector('#dynamic [data-local-translate]')?.textContent.includes('Newly appended'));
 checks.push('MutationObserver handles inserted paragraphs, changed text nodes, and new direct text nodes');
 await page.evaluate(()=>window.controller.setMode('translated'));
 assert.match(await page.locator('#first').textContent(),/^譯文：/);
 await page.evaluate(()=>window.controller.setMode('original'));
 assert.equal(await page.locator('#first').textContent(),'Hello world!');await page.locator('#link').click();assert.equal(await page.evaluate(()=>window.linkClicks),2);
 assert.equal(await page.locator('[data-local-translate="result"]').count(),0);checks.push('translated/original round trip preserves exact source text and listeners');
 // Recreate with serializable settings, then hold an in-flight provider response.
 await page.evaluate(settings=>{window.controller.dispose();window.controller=new ContentHarness.PageTranslator(settings,texts=>new Promise(resolve=>{window.resolveTranslation=()=>resolve(texts.map(()=>'遲到的譯文'));}));window.controller.setMode('bilingual');},publicSettings(defaults));
 await page.waitForFunction(()=>typeof window.resolveTranslation==='function');
 await page.evaluate(()=>{window.controller.setMode('original');window.resolveTranslation();});
 await page.waitForTimeout(200);assert.equal(await page.locator('[data-local-translate="result"]').count(),0);checks.push('late result after original mode cannot insert translated DOM');
 await page.evaluate(settings=>{window.controller.dispose();window.controller=new ContentHarness.PageTranslator(settings,async texts=>texts.map(()=>'<img src=x onerror="window.XSS=1">'));window.controller.setMode('bilingual');},publicSettings(defaults));
 await page.waitForFunction(()=>document.querySelector('[data-local-translate="result"]'));
 assert.equal(await page.locator('[data-local-translate="result"] img').count(),0);assert.equal(await page.evaluate(()=>window.XSS),undefined);checks.push('HTML-like provider response is inserted as inert text');
 // Navigation and framework reconciliation regression fixture.
 await page.evaluate(()=>window.controller.dispose());
 await page.setContent('<header><h1 id="title">API Keys</h1><nav><div id="nav">Dashboard</div></nav></header><aside><div role="tree"><div>references</div><div>SKILL.md</div></div></aside><main><p id="prose">Read this complete sentence.</p><div id="identifier">gen-lang-client-0841033463</div><div id="file">SKILL.md</div><div id="number">62</div></main>');
 await page.evaluate(settings=>{
  window.contentCalls=[];
  window.controller=new ContentHarness.PageTranslator(settings,async texts=>{window.contentCalls.push(...texts);return texts.map(text=>'譯文：'+text);});
  window.controller.setMode('bilingual');
 },publicSettings(defaults));
 await page.waitForFunction(()=>document.querySelectorAll('[data-local-translate="result"]').length===3);
 assert.equal(await page.locator('#title [data-local-translate]').evaluate(el=>getComputedStyle(el).display),'inline');
 assert.equal(await page.locator('#nav [data-local-translate]').evaluate(el=>getComputedStyle(el).display),'inline');
 assert.equal(await page.locator('#prose [data-local-translate]').evaluate(el=>getComputedStyle(el).display),'block');
 assert.equal(await page.locator('[role="tree"] [data-local-translate],#identifier [data-local-translate],#file [data-local-translate],#number [data-local-translate]').count(),0);
 const callsBefore=await page.evaluate(()=>window.contentCalls.length);
 await page.evaluate(()=>{
  document.querySelector('#nav [data-local-translate]').remove();
  document.querySelector('#title').setAttribute('translate','yes');
 });
 await page.waitForTimeout(400);
 assert.equal(await page.locator('#nav [data-local-translate]').count(),0);
 assert.equal(await page.evaluate(()=>window.contentCalls.length),callsBefore);
 checks.push('compact navigation stays inline; file trees and identifiers remain original; framework-removed output is not repeatedly inserted');
 // Inline code, GitHub prose links, standalone /blob/ rows, and code-article comment translation.
 await page.evaluate(()=>window.controller.dispose());
 await page.setContent(`
  <main>
   <p id="inline-prose">In Claude Code, run <code>/plugin add</code>, press <kbd>Ctrl+C</kbd>, inspect <samp>ok</samp>, then <code>/plugin install</code>. The <a href="/org/repo/blob/main/doc.md">Claude Code adapter</a> covers it.</p>
   <div id="file-row"><a id="blob-row" href="/org/repo/blob/main/README.md">Project overview file</a><a id="tree-row" href="/org/repo/tree/main/docs">Documentation folder</a></div>
   <pre id="plain-code">// Initialize client\nconst url = "https://example.com";\nconst count = 1; // Item count</pre>
   <pre id="highlighted-code"><span class="pl-c">// Load settings</span>\nconst cfg = {}; <span class="hljs-comment">/* Inline note */</span></pre>
  </main>
 `);
 await page.evaluate(settings=>{
  window.roleCalls=[];
  window.controller=new ContentHarness.PageTranslator(settings,async texts=>{
   window.roleCalls.push(...texts);
   return texts.map(text=>{
    if(text.includes('In Claude Code'))return '在 Claude Code 中，執行 `/plugin add`，按下 `Ctrl+C`，檢查 `ok`，接著執行 `/plugin install` 與 `<img src=x onerror=alert(1)>`。Claude Code adapter 涵蓋了這部分。';
    if(text==='Initialize client')return '初始化用戶端';
    if(text==='Item count')return '項目數量';
    if(text==='Load settings')return '載入設定';
    if(text==='Inline note')return '行內備註';
    return '譯文：'+text;
   });
  });
  window.controller.setMode('bilingual');
 },publicSettings(defaults));
 await page.waitForFunction(()=>document.querySelector('#inline-prose [data-local-translate="result"]'));
 assert.ok(await page.evaluate(()=>window.roleCalls.some(t=>t.includes('`/plugin add`')&&t.includes('`Ctrl+C`')&&t.includes('`ok`')&&t.includes('Claude Code adapter'))),'inline code, kbd, samp, and prose /blob/ link extracted intact');
 assert.equal(await page.locator('#file-row [data-local-translate="result"]').count(),0,'standalone /blob/ and /tree/ file browser links stay excluded');
 assert.equal(await page.locator('#inline-prose [data-local-translate="result"] code').count(),5,'backticked spans render as styled code elements');
 assert.equal(await page.locator('#inline-prose [data-local-translate="result"] img').count(),0,'XSS inside backticks stays plain text inside code');
 assert.equal(await page.locator('#plain-code + [data-local-translate="result"]').count(),0,'general role does not translate code comments');
 // Switch active role to code-article and verify code comments translate while code stays untouched.
 await page.evaluate(settings=>{
  window.roleCalls=[];
  window.controller.reset({...settings,activeRole:'code-article'});
 },publicSettings(defaults));
 await page.waitForFunction(()=>document.querySelector('#plain-code + pre[data-local-translate="result"]')&&document.querySelectorAll('#highlighted-code [data-local-translate="result"]').length===2);
 const bilingualPlain=await page.locator('#plain-code + pre[data-local-translate="result"]').textContent();
 assert.match(bilingualPlain,/\/\/ Initialize client\n\/\/ 初始化用戶端/);
 assert.match(bilingualPlain,/const url = "https:\/\/example\.com";/);
 assert.match(bilingualPlain,/const count = 1; \/\/ Item count — 項目數量/);
 assert.equal(await page.evaluate(()=>window.roleCalls.some(t=>t.includes('const url')||t.includes('const cfg'))),false,'code statements are never sent for translation');
 assert.match(await page.locator('#highlighted-code').textContent(),/\/\/ 載入設定/);
 assert.match(await page.locator('#highlighted-code').textContent(),/\/\* 行內備註 \*\//);
 await page.evaluate(()=>window.controller.setMode('translated'));
 assert.match(await page.locator('#plain-code').textContent(),/\/\/ 初始化用戶端/);
 assert.equal((await page.locator('#plain-code').textContent()).includes('Initialize client'),false);
 await page.evaluate(()=>window.controller.setMode('original'));
 assert.equal(await page.locator('#plain-code').textContent(),'// Initialize client\nconst url = "https://example.com";\nconst count = 1; // Item count');
 assert.equal(await page.locator('[data-local-translate="result"]').count(),0);
 checks.push('inline code/kbd/samp, prose /blob/ links, and code-article comment translation work across bilingual, translated, and original modes');
 // Mermaid SVG flowchart label translation and original restoration.
 await page.evaluate(()=>window.controller.dispose());
 await page.setContent(`<!doctype html><html><body><main>
  <svg width="400" height="220" class="flowchart">
   <g class="node"><foreignObject width="140" height="32"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel" id="m-prompt">Your prompt</span></div></foreignObject></g>
   <g class="node"><foreignObject width="140" height="32"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel" id="m-ident">poteto-mode</span></div></foreignObject></g>
   <g class="edgeLabel"><foreignObject width="140" height="32"><div xmlns="http://www.w3.org/1999/xhtml"><span class="edgeLabel" id="m-edge">Read-only question</span></div></foreignObject></g>
   <g class="node"><foreignObject width="140" height="32"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel" id="m-bug">Bug fix</span></div></foreignObject></g>
  </svg>
 </main></body></html>`);
 await page.evaluate(settings=>{
  window.diagramCalls=[];
  window.controller=new ContentHarness.PageTranslator(settings,async texts=>{
   window.diagramCalls.push(...texts);
   return texts.map(t=>t==='Your prompt'?'你的提示詞':t==='Read-only question'?'唯讀問題':t==='Bug fix'?'修復 Bug':'譯文：'+t);
  });
  window.controller.setMode('bilingual');
 },publicSettings(defaults));
 await page.waitForFunction(()=>document.querySelector('#m-prompt')?.textContent==='你的提示詞'&&document.querySelector('#m-edge')?.textContent==='唯讀問題'&&document.querySelector('#m-bug')?.textContent==='修復 Bug');
 assert.equal(await page.locator('#m-ident').textContent(),'poteto-mode','identifier-like diagram node stays untouched');
 assert.equal(await page.locator('#m-bug').getAttribute('title'),'Bug fix','original label preserved in title tooltip');
 await page.evaluate(()=>window.controller.setMode('original'));
 assert.equal(await page.locator('#m-prompt').textContent(),'Your prompt');
 assert.equal(await page.locator('#m-edge').textContent(),'Read-only question');
 assert.equal(await page.locator('#m-bug').textContent(),'Bug fix');
 assert.equal(await page.locator('#m-bug').getAttribute('title'),null);
 checks.push('Mermaid SVG flowchart labels translate in place with tooltip and restore cleanly to original');
 await mkdir('evidence',{recursive:true});await page.screenshot({path:'evidence/content-dom.png',fullPage:true});await writeFile('evidence/content-e2e.json',JSON.stringify({passed:true,transport:'simulated',checks},null,2));
 console.log(JSON.stringify({passed:true,checks},null,2));
}finally{await browser?.close();await rm(temporary,{recursive:true,force:true});}
