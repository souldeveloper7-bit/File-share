import test from 'node:test';
import assert from 'node:assert/strict';
import {configuredLimits,validLimits,isAdmin,issueAdminSession,validUploadSize} from '../lib/admin-session.js';
import {transferExpiry,NEVER_EXPIRY} from '../lib/validation.js';
test('default upload limits unchanged',()=>assert.deepEqual(configuredLimits(),{publicUploadBytes:100000000,adminUploadBytes:500000000}));
test('valid custom limits persist and invalid limits rejected',()=>{assert.equal(validLimits(25000000,200000000),true);assert.equal(validLimits(200000000,25000000),false);assert.equal(validLimits(0,500000000),false);assert.equal(validLimits(1000000,501000000),false);assert.deepEqual(configuredLimits({publicUploadBytes:25000000,adminUploadBytes:200000000}),{publicUploadBytes:25000000,adminUploadBytes:200000000});assert.equal(validUploadSize(25020001,25000000),false)});
test('never expiry requires admin; finite expiry unchanged',()=>{assert.throws(()=>transferExpiry('never',false));assert.equal(transferExpiry('never',true).toISOString(),NEVER_EXPIRY);assert.equal(transferExpiry(3,false,0).getTime(),259200000);assert.throws(()=>transferExpiry(999999,true));});
test('admin session requires correct second factor version',()=>{const now=Date.now(),pw='test-password',cookie='fd_admin_v2='+issueAdminSession(pw,now,'factor');assert.equal(isAdmin({headers:{cookie}},pw,now,'factor'),true);assert.equal(isAdmin({headers:{cookie}},pw,now,'other'),false)});
