import assert from 'node:assert/strict';
import {toggleBrowserFullscreen} from '../src/client/fullscreen.ts';
let entered=0,exited=0;const doc={fullscreenElement:null,fullscreenEnabled:true,documentElement:{requestFullscreen:async options=>{assert.deepEqual(options,{navigationUI:'hide'});entered++;doc.fullscreenElement=doc.documentElement}},exitFullscreen:async()=>{exited++;doc.fullscreenElement=null}};
assert.equal(await toggleBrowserFullscreen(doc),'');assert.equal(entered,1);
assert.equal(await toggleBrowserFullscreen(doc),'');assert.equal(exited,1);
doc.fullscreenEnabled=false;assert.match(await toggleBrowserFullscreen(doc),/不支持/);assert.equal(entered,1);
doc.fullscreenEnabled=true;doc.documentElement.requestFullscreen=async()=>{throw new Error('NotAllowedError')};assert.match(await toggleBrowserFullscreen(doc),/未允许/);
console.log('PASS shared fullscreen enter, exit, unsupported and denied results');
