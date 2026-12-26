
import {it,expect} from 'vitest'
import {relevant,btcAnswer} from '../btcEvidence'
it('routes BTC desk requests, filters other assets and guards missing flow',async()=>{
 for(const q of ['Order Flow BTC','BTC top trader','Risk Manager BTC','Kiểm toán nhận định BTC','BTC onchain'])expect(relevant(q)).toBe(true)
 expect(relevant('order flow ETH')).toBe(false)
 const body=JSON.stringify({version:1,at:Date.now(),time:Date.now()-100,close:123,structure:'D1',momentum:'RSI',volume:'ATR',scenarios:'A',valuation:'B',derivatives:'C',test:'D',observed:'E',verdict:'F'})
 const db={prepare:()=>({first:async()=>({body})})} as unknown as D1Database
 expect((await btcAnswer(db,'Order Flow BTC',false,async()=>'')).text).toContain('Chưa nhận')
})