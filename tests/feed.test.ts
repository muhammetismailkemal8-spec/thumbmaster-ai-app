import {test} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {LanguageProvider} from '../src/context/LanguageContext.js';
import {YouTubeHomepagePreview, USER_EXACT_COVERS} from '../src/components/YouTubeHomepagePreview.js';

const key='thumbmaster_exact_user_covers_v6';
function render(ownerUserId?:string){
  return renderToStaticMarkup(React.createElement(LanguageProvider, {children:
    React.createElement(YouTubeHomepagePreview,{thumbnailUrl:'/test.jpg',ownerUserId})}));
}
test('simulator survives corrupt local data and never deletes previous cover libraries on mount',t=>{
  const removed:string[]=[];
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  t.after(()=>{if(storage)Object.defineProperty(globalThis,'localStorage',storage);else Reflect.deleteProperty(globalThis,'localStorage')});
  let library:unknown[]=[null,{},USER_EXACT_COVERS[0]];
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:(k:string)=>k===key?JSON.stringify(library):null,
    removeItem:(k:string)=>removed.push(k)
  }});
  assert.match(render(),/Manage Covers \(1\)/);
  assert.deepEqual(removed,[]);
  library=[{...USER_EXACT_COVERS[0],title:'Private local cover'}];
  assert.match(render(),/Private local cover/);
  assert.doesNotMatch(render('other'),/Private local cover/);
  assert.doesNotMatch(render(''),/Private local cover/);
  library=[];
  const empty=render();
  assert.match(empty,/Manage Covers \(0\)/);
  assert.match(empty,/Your uploaded thumbnail/);
  assert.match(empty,/No covers found/);
});
