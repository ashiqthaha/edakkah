import test from 'node:test';
import assert from 'node:assert/strict';
import {nextCrateVideo} from '../youtube/rotation.js';

test('continuous rotation advances, wraps, and avoids the other loaded deck',()=>{
 const crate=['a','b','c','d'].map(id=>({id}));
 assert.equal(nextCrateVideo(crate,'a','d'),'b');
 assert.equal(nextCrateVideo(crate,'a','b'),'c');
 assert.equal(nextCrateVideo(crate,'d','a'),'b');
 assert.equal(nextCrateVideo(crate,'not-in-crate','a'),'b');
 assert.equal(nextCrateVideo([{id:'a'}],'a',''),'a');
 assert.equal(nextCrateVideo([{id:'a'}],'b','a'),null);
 assert.equal(nextCrateVideo([],'a','b'),null);
});
