import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const source=readFileSync(new URL('../dist/client.js',import.meta.url),'utf8')
assert.equal((source.match(/__ModuleLoader__\.load\(/g)||[]).length,1)
assert(!/^\s*(import|export)\s/m.test(source))
let factory;globalThis.window={__ModuleLoader__:{load:r=>{factory=r.factory}}}
const nodes=[],attrs=new Map(),events=new Map(),effects=[],store=new Map();let preference='light',rafCount=0,cancelCount=0
const media={matches:false,addEventListener:(k,f)=>events.set('reduce',f),removeEventListener:()=>{}}
const view={innerWidth:1200,innerHeight:800,devicePixelRatio:1,matchMedia:()=>media,requestAnimationFrame:()=>++rafCount,cancelAnimationFrame:()=>cancelCount++,addEventListener:(k,f)=>events.set(k,f),removeEventListener:()=>{}}
const ctx2d={setTransform(){},clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},arc(){},fill(){},createLinearGradient:()=>({addColorStop(){}}),createRadialGradient:()=>({addColorStop(){}})}
const element=tag=>({tag,style:{},attrs:{},children:[],setAttribute(k,v){this.attrs[k]=v},appendChild(c){this.children.push(c)},remove(){this.removed=true},getContext:()=>ctx2d})
globalThis.document={hidden:false,defaultView:view,activeElement:null,documentElement:{setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k)},head:{appendChild:e=>nodes.push(e)},body:{prepend:e=>nodes.push(e)},createElement:element,addEventListener:(k,f)=>events.set(k,f),removeEventListener(){},querySelector:()=>null}
globalThis.localStorage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
const React={createElement:(type,props,...children)=>({type,props:props||{},children}),useState:v=>[v,()=>{}],useRef:v=>({current:v}),useEffect:()=>{}}
await import(new URL('../dist/client.js',import.meta.url));const mod=factory(id=>id==='react'?React:id==='react-dom'?{createPortal:(node)=>node}:id==='@deepseek-ai/dsh-client-ui-primitives'?{MenuItemButton:p=>p}:assert.fail(id))
const registrations=[],themes=[],themeListeners=new Set(); const emitTheme=()=>{for(const f of themeListeners)f()}
mod.apply({on:(_,f)=>{themeListeners.add(f);return()=>themeListeners.delete(f)},theme:{getTheme:()=>({preference}),setTheme:id=>{preference=id;emitTheme()},register:def=>{themes.push(def);return()=>themes.splice(themes.indexOf(def),1)}},effect:fn=>effects.push(fn()),slots:{inject:(_,fn)=>fn(),register:(def,component)=>registrations.push({def,component})}})
assert.equal(themes.length,5,'five actual palettes registered')
const luminance=hex=>{const rgb=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722}
const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
for(const def of themes){const t=def.tokens;for(const key of ['--dsw-alias-label-primary','--dsw-alias-label-secondary','--dsw-alias-label-tertiary','--dsw-alias-link'])assert(contrast(t[key],t['--dsw-alias-bg-layer-1'])>=4.5,def.id+' '+key);assert(contrast(t['--dsw-alias-label-primary-foreground'],t['--dsw-alias-brand-primary'])>=4.5,def.id+' button ink')}
assert.equal(preference,'dsh-ui-shell-starfield-leo','new users see a real dark theme')
assert.equal(attrs.get('data-dsh-ui-shell-skin'),'starfield-leo')
assert(!nodes.find(n=>n.attrs['data-dsh-skin-backdrop'])?.style.pointerEvents,'pointer handling comes from stylesheet')
assert(registrations.some(r=>r.def.id==='entry-customization'&&r.def.priority<0),'官方两行由本插件接管（遮蔽原行）');
const rows=registrations.filter(r=>r.def.name==='sidebar.panellist.actions'&&typeof r.def.order==='number'&&r.def.order>=100).map(r=>r.def.id).sort();
assert.deepEqual(rows,['ui-browse-plugins','ui-create-plugin'],'低频项 order 100/101 排到最底部');
assert(registrations.some(r=>r.def.name==='sidebar.panellist'&&r.def.id==='plugins'),'0.6.7 顶栏「插件」位由本插件占位并隐藏');
assert(registrations.some(r=>r.def.name==='sidebar.panellist.actions'&&r.def.id==='ui-skins'))
assert(registrations.some(r=>r.def.name==='shell.overlay'&&r.def.id==='ui-immersive-fullscreen'),'fullscreen has its own sidebar overlay');
assert(!registrations.some(r=>r.def.name==='conversation.session.header.utilities'),'no duplicate fullscreen in conversation header')
assert(!registrations.some(r=>r.def.name==='sidebar.right.pane.tab'),'no right-sidebar registrations')
preference='system';emitTheme();await new Promise(resolve=>queueMicrotask(resolve));assert.equal(preference,'dsh-ui-shell-starfield-leo')
const settings=registrations.find(r=>r.def.name==='settings.section')
const pick=id=>{const ui=settings.component();const label=ui.children.find(n=>n?.props?.['data-dsh-ui-shell-skin-option']===id);assert(label,id);label.children[0].props.onChange()}
pick('sunflowers');assert.equal(preference,'dsh-ui-shell-sunflowers');assert(nodes.some(n=>n.style.backgroundImage?.includes('data:image/webp')) || nodes.some(n=>n.style.cssText?.includes('data:image/webp')),'artwork embedded in bundle')
pick('ocean');assert.equal(preference,'dsh-ui-shell-ocean');assert.equal(store.get('dsh-ui-shell.skin'),'ocean')
media.matches=true;const before=rafCount;events.get('reduce')();assert.equal(rafCount,before,'reduced motion cancels animation');assert(cancelCount>0)
media.matches=false;document.hidden=true;events.get('visibilitychange')();const hidden=rafCount;assert.equal(rafCount,hidden);document.hidden=false;events.get('visibilitychange')();assert(rafCount>hidden)
pick('forest');assert.equal(preference,'dsh-ui-shell-forest');const still=rafCount;events.get('visibilitychange')();assert.equal(rafCount,still,'forest is static');
pick('iris-mist');assert.equal(preference,'dsh-ui-shell-iris-mist');assert(nodes.some(n=>n.attrs['data-dsh-skin-backdrop']==='iris-mist'&&n.style.cssText?.includes('data:image/webp')));
pick('none');assert.equal(preference,'system','latest durable host preference restored after multiple skins');assert(!attrs.has('data-dsh-ui-shell-skin'));assert.equal(store.get('dsh-ui-shell.skin'),'none')
for(const cleanup of effects.reverse())cleanup?.();assert.equal(themeListeners.size,0);assert.equal(themes.length,0,'unload unregisters palettes');assert(nodes.filter(n=>n.attrs['data-dsh-skin-backdrop']).every(n=>n.removed),'no leaked backdrop')
console.log('PASS: five skins, theme restoration, persistence, 低频插件入口下沉到菜单底部, reduced motion, visibility and disposal')
