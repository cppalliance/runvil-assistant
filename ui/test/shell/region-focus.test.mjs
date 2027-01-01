import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, toNamespacedPath } from 'node:path';
import { session, chooseModel, savedState } from '../desktop.mjs';
const options={skip:process.platform !== 'win32',timeout:90000};
const focused=page=>page.evaluate(()=>document.activeElement?.id);
const selection=page=>page.locator('#prompt').evaluate(node=>[node.value,node.selectionStart,node.selectionEnd,node.selectionDirection]);
async function cycle(page,ids,key='F6') { for(const id of ids) { await page.keyboard.press(key); assert.equal(await focused(page),id); } }

test('F6 cycles visible regions without changing drafts, reading positions, Files or pending approval',options,async t=>{
  const {fixture,launch}=await session(t), desktop=await launch(), {page}=desktop;
  await page.setViewportSize({width:1440,height:850});
  const commands=[]; page.on('websocket',socket=>socket.on('framesent',({payload})=>commands.push(JSON.parse(String(payload)))));
  await page.reload(); await chooseModel(page);
  const prompt=page.locator('#prompt'); await prompt.fill('Focus cycle conversation'); await page.locator('#send').click();
  await page.locator('.answer').last().getByText('Hello',{exact:true}).waitFor(); fixture.finish(' reading position\n'.repeat(70)); await page.locator('.answer-actions').last().waitFor();
  await page.locator('#source').setInputFiles({name:'focus.txt',mimeType:'text/plain',buffer:Buffer.from('Retained file\n'.repeat(70))});
  fixture.requestTools({name:'Read',args:{path:'/focus.txt',offset:1,limit:1}});
  await prompt.fill('Review file'); await page.locator('#send').click(); await page.locator('.approval').waitFor();
  await prompt.fill('Keep my unsent selection'); await prompt.evaluate(node=>node.setSelectionRange(3,12,'backward'));
  const draft=await selection(page);
  await page.locator('#source').setInputFiles({name:'keep.txt',mimeType:'text/plain',buffer:Buffer.from('Retained file\n'.repeat(70))});
  await page.getByRole('button',{name:'Open file keep.txt',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('main').inert);
  await prompt.focus(); await prompt.evaluate(node=>node.setSelectionRange(3,12,'backward'));
  await page.locator('#transcript').evaluate(node=>{node.scrollTop=40;});
  const before=await page.evaluate(()=>({scroll:document.querySelector('#transcript').scrollTop,file:document.querySelector('#file-source').textContent}));
  const baseline=commands.length;
  await cycle(page,['file-viewer','sidebar','transcript','prompt']);
  assert.deepEqual(await selection(page),draft);
  await cycle(page,['transcript','sidebar','file-viewer','prompt'],'Shift+F6');
  await page.keyboard.down('F6'); await page.keyboard.down('F6'); assert.equal(await focused(page),'file-viewer'); await page.keyboard.up('F6');
  assert.deepEqual(await page.evaluate(()=>({scroll:document.querySelector('#transcript').scrollTop,file:document.querySelector('#file-source').textContent})),before);
  for(const theme of ['light','dark']) { await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme); if(process.env.ASSISTANT_SCREENSHOT) { await mkdir(process.env.ASSISTANT_SCREENSHOT,{recursive:true}); await page.screenshot({path:join(process.env.ASSISTANT_SCREENSHOT,`region-focus-${theme}-1440.png`),scale:'css'}); } }
  await page.keyboard.press('Control+Shift+f'); await page.waitForFunction(()=>document.querySelector('main').inert);
  await cycle(page,['sidebar','file-viewer']);
  await page.keyboard.press('Control+Shift+f'); await page.waitForFunction(()=>!document.querySelector('main').inert);
  await prompt.focus(); await prompt.dispatchEvent('compositionstart'); await page.keyboard.press('F6'); assert.equal(await focused(page),'prompt'); await prompt.dispatchEvent('compositionend');
  await prompt.press('Control+Shift+p'); const query=page.locator('#command-query'); await query.waitFor(); await query.press('F6'); assert.equal(await focused(page),'command-query'); await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Alt+b'); await page.locator('#file-viewer').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Hide sidebar',exact:true}).click(); await prompt.focus(); await cycle(page,['transcript','prompt'],'Shift+F6');
  await prompt.press('Control+Shift+e'); await page.keyboard.press('F6'); assert.equal(await focused(page),'prompt'); await prompt.press('Control+Shift+e');
  await page.setViewportSize({width:390,height:760}); await page.getByRole('button',{name:'Show sidebar',exact:true}).click();
  await page.locator('#sidebar').focus(); await page.keyboard.press('F6'); assert.equal(await focused(page),'sidebar'); await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Alt+b'); await page.locator('#file-viewer').waitFor(); await page.waitForFunction(()=>document.querySelector('main').inert);
  await page.locator('#file-source').focus(); await page.keyboard.press('F6'); assert.equal(await focused(page),'file-source');
  for(const theme of ['light','dark']) { await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme); if(process.env.ASSISTANT_SCREENSHOT) { await mkdir(process.env.ASSISTANT_SCREENSHOT,{recursive:true}); await page.screenshot({path:join(process.env.ASSISTANT_SCREENSHOT,`region-focus-${theme}-390.png`),scale:'css'}); } }
  assert.deepEqual(commands.slice(baseline).filter(command=>['ask','askQueued','decide','stop','steer','renameProject'].includes(command.kind)),[]);
  assert.equal(await page.locator('.approval').count(),1); assert.deepEqual(await selection(page),draft);
  await desktop.close(true);
});

test('F6 respects project rename popover and preserves inline chat edits; Files tree belongs to Files',options,async t=>{
  const {profile,launch}=await session(t), project={id:'focus-project',name:'Focus project',path:toNamespacedPath(join(profile,'project'))};
  await mkdir(project.path); await writeFile(join(project.path,'note.txt'),'Project file'); await mkdir(join(profile,'state'));
  await writeFile(join(profile,'state','drafts.json'),JSON.stringify(savedState({projects:[project],items:[{text:'Keep draft',project:project.id,model:''}],selected:0})));
  const desktop=await launch(),{page}=desktop; await page.setViewportSize({width:1440,height:850});
  const commands=[]; page.on('websocket',socket=>socket.on('framesent',({payload})=>commands.push(JSON.parse(String(payload))))); await page.reload();
  await page.locator('.folder').first().click({button:'right'}); await page.getByRole('menuitem',{name:'Rename project',exact:true}).click();
  const name=page.getByRole('textbox',{name:'Project name',exact:true}); await name.fill('Uncommitted name');
  await name.press('F6'); await name.press('Shift+F6'); assert.equal(await name.evaluate(node=>node===document.activeElement),true);
  assert.equal(commands.filter(command=>command.kind==='renameProject').length,0); await name.press('Escape'); await page.keyboard.press('Escape');
  await page.locator('button.chat').filter({hasText:'Keep draft'}).dblclick(); const input=page.locator('.chat-rename-inline input'); await input.fill('Unsubmitted chat title');
  await input.press('F6'); assert.equal(await focused(page),'prompt'); assert.equal(await input.inputValue(),'Unsubmitted chat title'); await input.focus(); await input.press('Escape');
  await page.locator('#prompt').focus(); await page.keyboard.press('Control+Alt+b'); await page.locator('#project-files').waitFor();
  const tree=page.locator('#project-files [role=treeitem]').first(); await tree.focus(); await page.keyboard.press('F6'); assert.equal(await focused(page),'sidebar');
  await desktop.close(true);
});

test('startup isolation leaves F6 with no destination and history release restores fresh traversal',options,async t=>{
  const {launch}=await session(t),desktop=await launch(),{page}=desktop;
  const held=Promise.withResolvers(); let release;
  await page.routeWebSocket('**/socket',client=>{const server=client.connectToServer();client.onMessage(frame=>server.send(frame));server.onMessage(frame=>{if(JSON.parse(frame).kind==='historyComplete'){release=()=>client.send(frame);held.resolve();}else client.send(frame);});});
  await page.reload(); await held.promise; await page.locator('#startup').waitFor(); const origin=await focused(page);
  await page.keyboard.press('F6'); assert.equal(await focused(page),origin); release(); await page.locator('#startup').waitFor({state:'hidden'});
  await page.locator('#prompt').focus(); await page.keyboard.press('F6'); assert.equal(await focused(page),'sidebar'); await desktop.close(true);
});
