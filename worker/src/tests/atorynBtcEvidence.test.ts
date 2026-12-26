import {expect,it,vi} from 'vitest'
import {relevant,readFrame,btcAnswer} from '../btcEvidence'
import {runTelegramQuantAiQuestion} from '../aiQuantAgent'
const data={time:Date.now()-40000,at:Date.now()-5000,version:1,close:45678,observed:'Trong biên',structure:'D1 H4 H1',momentum:'RSI 50',volume:'ATR',scenarios:'bác bỏ',valuation:'MVRV',derivatives:'Funding',test:'Brier',verdict:'Chưa đủ cơ sở',random:'HIDDEN'}
const db=(s:object)=>({prepare:()=>({first:async()=>({body:JSON.stringify(s)})})}) as unknown as D1Database
it('scopes natural language intent to BTC',()=>{
 for(const q of ['phân tích kỹ thuật BTC','BTC H4','Phân kỳ RSI','BTC hôm nay','BTC breakout'])expect(relevant(q)).toBe(true)
 for(const q of ['Phân tích kỹ thuật ETH','tin tức bitcoin','vị thế của tôi','xin chào'])expect(relevant(q)).toBe(false)
})
it('refuses future, stale and missing evidence',async()=>{
 for(const fields of [{at:Date.now()+30000},{time:Date.now()-15000000},{at:0},{test:null}]){
  expect(await readFrame(db({...data,...fields}))).toBeNull()
 }
})
it('keeps source facts when model fails or invents a price',async()=>{
 const pick=vi.fn(async()=> 'volume,scenarios, buy 123456789')
 const res=await btcAnswer(db(data),'RSI',true,pick)
 expect(JSON.stringify(pick.mock.calls)).not.toContain('HIDDEN')
 expect(res.text).not.toContain('123456789')
 expect(res.text).toContain('Khóa rủi ro')
 const fallback=await runTelegramQuantAiQuestion(undefined,'Phân tích BTC H4','vi',{},'simple',db(data))
 expect(fallback.text).toContain('Brier')
 expect(fallback.text).toContain('bác bỏ')
})
