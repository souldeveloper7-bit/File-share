import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validCode,expiry,safeName} from '../lib/validation.js';
test('code validation',()=>{assert.equal(validCode('012345'),true);assert.equal(validCode('12345'),false);assert.equal(validCode(123456),false)});
test('expiry bounds',()=>{assert.equal(expiry(7,0).getTime(),604800000);assert.throws(()=>expiry(0));assert.throws(()=>expiry(8))});
test('filename',()=>assert.equal(safeName('a/b.txt'),'a_b.txt'));
