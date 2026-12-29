import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {parseDeckApproval,sealDeck,openDeck,boundedBody,type DeckBinding} from "../src/lib/automation/privateDeck";
const bytes=Buffer.from("%PDF-synthetic approved bytes");
const digest=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
const binding:DeckBinding={id:"synthetic-object-001",version:"BrandSprk-V07-outbound",sha256:digest(bytes),bytes:bytes.length};
const secret="synthetic-only-key";
test("exact configured immutable object and retrieved bytes are required",()=>{
 assert.equal(parseDeckApproval(undefined),null);
 assert.equal(parseDeckApproval(JSON.stringify({...binding,id:""})),null);
 assert.equal(parseDeckApproval(JSON.stringify({...binding,sha256:"valid-looking-but-wrong"})),null);
 assert.deepEqual(parseDeckApproval(JSON.stringify(binding)),binding);
 const sealed=sealDeck(bytes,binding,secret);assert.ok(sealed);
 assert.deepEqual(openDeck(sealed,binding,binding,secret),bytes);
 assert.equal(openDeck(sealed,binding,{...binding,id:"synthetic-object-002"},secret),null);
 assert.equal(openDeck({...sealed,id:"synthetic-object-002"},binding,binding,secret),null);
 assert.equal(openDeck(sealed,binding,{...binding,sha256:"0".repeat(64)},secret),null);
 assert.equal(openDeck(sealed,binding,binding,"wrong-key"),null);
 assert.equal(openDeck({...sealed,ciphertext:sealed.ciphertext.slice(0,-8)},binding,binding,secret),null);
 assert.equal(openDeck(null,binding,binding,secret),null);
});
test("another PDF with the same V07 label cannot replace approved content",()=>{
 const other=Buffer.from(bytes);other[other.length-1]^=1;
 assert.equal(sealDeck(other,binding,secret),null);
 const alternative={...binding,sha256:digest(other)};
 const otherSealed=sealDeck(other,alternative,secret);assert.ok(otherSealed);
 assert.equal(openDeck(otherSealed,binding,binding,secret),null);
 assert.equal(openDeck({...otherSealed,sha256:binding.sha256},binding,binding,secret),null);
});
test("bounded body rejects overflow even without a declared Content-Length",async()=>{
 const body=(b:Buffer)=>new ReadableStream<Uint8Array>({start(c){c.enqueue(b);c.close();}});
 assert.deepEqual(await boundedBody(body(bytes),bytes.length),bytes);
 assert.equal(await boundedBody(body(bytes),bytes.length-1),null);
});
