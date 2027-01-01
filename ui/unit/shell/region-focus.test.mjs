import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadSource } from '../load-source.mjs';
const { regionFocus } = await loadSource('shell/region-focus.ts');
class Node {
  parent; children=[]; isConnected=true; hidden=false; inert=false; disabled=false; visible=true;
  classList={ add() {} }; calls=0;
  append(child) { child.parent=this; this.children.push(child); }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  closest(selector) {
    if (selector === '.composer') return this.parent;
    if (selector === 'main') return this.parent;
    return this.hidden || this.inert || this.disabled ? this : this.parent?.closest(selector) ?? null;
  }
  checkVisibility() { return this.visible && !this.hidden && (!this.parent || this.parent.checkVisibility()); }
  focus(options) { assert.equal(options.preventScroll,true); this.calls++; document.activeElement=this; }
}
class Input extends Node {
  value='draft'; selectionStart=1; selectionEnd=4; selectionDirection='backward';
  focus(options) { super.focus(options); this.selectionStart=this.selectionEnd=0; }
  setSelectionRange(start,end,direction) { this.selectionStart=start; this.selectionEnd=end; this.selectionDirection=direction; }
}
function fixture(t) {
  const previous = new Map(['HTMLElement','HTMLTextAreaElement','document'].map(name => [name,Object.getOwnPropertyDescriptor(globalThis,name)]));
  const sidebar=new Node(), transcript=new Node(), prompt=new Input(), files=new Node(), main=new Node(), composer=new Node(), tree=new Node(), child=new Node();
  main.append(transcript); main.append(composer); composer.append(prompt); files.append(tree); tree.append(child);
  const nodes={sidebar,transcript,prompt,'file-viewer':files}; const listeners=new Map();
  const state={overlay:false,modal:false};
  globalThis.HTMLElement=Node; globalThis.HTMLTextAreaElement=Input;
  globalThis.document={activeElement:prompt,getElementById:id=>nodes[id],querySelector:()=>state.modal ? {} : null,
    addEventListener:(name,fn)=>listeners.set(name,fn)};
  t.after(()=>{ for (const [name,descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis,name,descriptor); else delete globalThis[name]; } });
  const owner=regionFocus(()=>state.overlay);
  const key=(fields={})=>{ const event={key:'F6',getModifierState:()=>false,preventDefault(){this.defaultPrevented=true;},...fields}; const handled=owner.handleKey(event); return {event,handled}; };
  return {sidebar,transcript,prompt,files,main,composer,child,state,listeners,key};
}
test('forward/reverse wrap uses region containers, including Files tree and composer descendants',t=>{
  const f=fixture(t);
  for(const target of [f.files,f.sidebar,f.transcript,f.prompt]) { assert.equal(f.key().handled,true); assert.equal(document.activeElement,target); }
  assert.deepEqual([f.prompt.selectionStart,f.prompt.selectionEnd,f.prompt.selectionDirection],[1,4,'backward']);
  for(const target of [f.transcript,f.sidebar,f.files,f.prompt]) { f.key({shiftKey:true}); assert.equal(document.activeElement,target); }
  document.activeElement=f.child; f.key(); assert.equal(document.activeElement,f.sidebar);
  const button=new Node(); f.composer.append(button); document.activeElement=button; f.key(); assert.equal(document.activeElement,f.files);
  document.activeElement=new Node(); f.key(); assert.equal(document.activeElement,f.sidebar);
  document.activeElement=new Node(); f.key({shiftKey:true}); assert.equal(document.activeElement,f.files);
});
test('live availability skips unavailable regions and sole-region traversal retains child focus',t=>{
  const f=fixture(t); f.sidebar.hidden=true; f.transcript.visible=false; f.prompt.disabled=true;
  document.activeElement=f.child; f.key(); assert.equal(document.activeElement,f.child); assert.equal(f.files.calls,0);
  document.activeElement=new Node(); f.key(); assert.equal(document.activeElement,f.files);
  f.files.inert=true; const origin=document.activeElement; assert.equal(f.key().event.defaultPrevented,true); assert.equal(document.activeElement,origin);
  f.files.inert=false; f.files.isConnected=false; f.prompt.disabled=false; f.main.inert=true; f.key(); assert.equal(document.activeElement,origin);
  f.main.inert=false; f.key(); assert.equal(document.activeElement,f.prompt);
});
test('modal, popover, overlay and held F6 are consumed; modifiers and composition remain untouched',t=>{
  const f=fixture(t), origin=document.activeElement;
  for(const field of ['modal','overlay']) { f.state[field]=true; const result=f.key(); assert.equal(result.handled,true); assert.equal(result.event.defaultPrevented,true); assert.equal(document.activeElement,origin); f.state[field]=false; }
  f.key({repeat:true}); assert.equal(document.activeElement,origin);
  for(const fields of [{ctrlKey:true},{metaKey:true},{altKey:true},{isComposing:true},{getModifierState:()=>true},{defaultPrevented:true},{key:'F7'}]) assert.equal(f.key(fields).handled,false);
  f.listeners.get('compositionstart')(); assert.equal(f.key().handled,false); f.listeners.get('compositionend')(); f.key(); assert.equal(document.activeElement,f.files);
});
test('return to Message restores its current range rather than a stale saved draft range',t=>{
  const f=fixture(t); f.key(); f.prompt.value='changed draft'; f.prompt.setSelectionRange(3,8,'forward');
  f.key({shiftKey:true}); assert.equal(document.activeElement,f.prompt);
  assert.deepEqual([f.prompt.value,f.prompt.selectionStart,f.prompt.selectionEnd,f.prompt.selectionDirection],['changed draft',3,8,'forward']);
});
