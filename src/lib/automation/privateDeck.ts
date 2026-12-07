import {createCipheriv,createDecipheriv,createHash,randomBytes,timingSafeEqual} from "node:crypto";

export const MAX_DECK_BYTES=2_000_000;
const VERSION="BrandSprk-V07-outbound" as const;
export type DeckBinding={id:string;version:typeof VERSION;sha256:string;bytes:number};
export type PrivateDeck=DeckBinding & {ciphertext:string};
const hash=(data:Uint8Array)=>createHash("sha256").update(data).digest("hex");
const exact=(a:DeckBinding,b:DeckBinding)=>a.id===b.id&&a.version===b.version&&a.sha256===b.sha256&&a.bytes===b.bytes;
export function parseDeckApproval(raw:string|undefined):DeckBinding|null{
  try{
    if(!raw||raw.length>1000)return null;
    const p=JSON.parse(raw);
    if(!p||Object.keys(p).length!==4||p.version!==VERSION||typeof p.id!=="string"||!/^[a-zA-Z0-9_-]{16,128}$/.test(p.id)||typeof p.sha256!=="string"||!/^[a-f0-9]{64}$/.test(p.sha256)||!Number.isSafeInteger(p.bytes)||p.bytes<8||p.bytes>MAX_DECK_BYTES)return null;
    return {id:p.id,version:VERSION,sha256:p.sha256,bytes:p.bytes};
  }catch{return null;}
}
export function verifyDeckBytes(bytes:Uint8Array,approval:DeckBinding){
  return bytes.length===approval.bytes&&Buffer.from(bytes.subarray(0,5)).toString("ascii")==="%PDF-"&&timingSafeEqual(Buffer.from(hash(bytes),"hex"),Buffer.from(approval.sha256,"hex"));
}
const key=(secret:string)=>createHash("sha256").update("arqone-private-deck-v1\0"+secret).digest();
const aad=(b:DeckBinding)=>Buffer.from(JSON.stringify([b.id,b.version,b.sha256,b.bytes]));
export function sealDeck(bytes:Uint8Array,approval:DeckBinding,secret:string):PrivateDeck|null{
  if(!secret||!verifyDeckBytes(bytes,approval))return null;
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key(secret),iv);
  cipher.setAAD(aad(approval));
  const encrypted=Buffer.concat([cipher.update(bytes),cipher.final()]);
  return {...approval,ciphertext:Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64url")};
}
// All three identities must match: server-pinned approval, reviewed binding, and immutable stored object.
// Verify decrypted bytes on every read; never resolve by a display label or fall back.
export function openDeck(record:PrivateDeck|null,approval:DeckBinding,reviewed:DeckBinding,secret:string):Buffer|null{
  if(!record||!secret||!exact(approval,reviewed)||!exact(approval,record)||record.ciphertext.length>Math.ceil((MAX_DECK_BYTES+28)*4/3)+4)return null;
  try{
    const data=Buffer.from(record.ciphertext,"base64url");
    if(data.length!==approval.bytes+28)return null;
    const decipher=createDecipheriv("aes-256-gcm",key(secret),data.subarray(0,12));
    decipher.setAAD(aad(approval));decipher.setAuthTag(data.subarray(12,28));
    const bytes=Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]);
    return verifyDeckBytes(bytes,approval)?bytes:null;
  }catch{return null;}
}
export async function boundedBody(body:ReadableStream<Uint8Array>|null,limit:number):Promise<Buffer|null>{
  if(!body)return null;
  const reader=body.getReader(),chunks:Uint8Array[]=[];
  let count=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      count+=value.byteLength;if(count>limit){await reader.cancel();return null;}chunks.push(value);}
    return Buffer.concat(chunks,count);
  }finally{reader.releaseLock();}
}
