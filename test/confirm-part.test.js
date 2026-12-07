import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmStoredPart} from '../lib/confirm-part.js';
const now=new Date('2026-12-07T00:00:00Z'),expires=new Date(now.getTime()+10000),active={_id:'synthetic',version:3,ready:false,uploadHash:'test-only',expiresAt:{$gt:now}},args={active,prefix:'fixture',index:3,writer:'writer-a',now,uploadExpiresAt:expires};
test('stored part confirmation is one atomic mutation with exact writer and active upload constraints',async()=>{let calls=0;const c={async updateOne(filter,mutation){calls++;assert.deepEqual(filter,{...active,prefix:'fixture',writers:{$elemMatch:{id:'writer-a',index:3,until:{$gt:now}}}});assert.deepEqual(mutation,{$addToSet:{received:3},$set:{uploadExpiresAt:expires},$pull:{writers:{id:'writer-a'}}});return {matchedCount:1}}};assert.equal(await confirmStoredPart(c,args),true);assert.equal(calls,1)});
test('confirmation cannot acknowledge a cancelled transfer, missing writer or expired lease',async()=>{const c={updateOne:async()=>({matchedCount:0})};assert.equal(await confirmStoredPart(c,args),false)});
test('storage confirmation database errors propagate, never return success',async()=>{await assert.rejects(confirmStoredPart({updateOne:async()=>{throw Error('db unavailable')}},args),/db unavailable/)});
