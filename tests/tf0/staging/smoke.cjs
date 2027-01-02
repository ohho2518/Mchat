const {chromium}=require('playwright'), assert=require('node:assert/strict')
const {PrismaClient}=require('@prisma/client')
assert.match(process.env.DATABASE_URL,/^postgresql:\/\/fixture:[a-f0-9]+@127\.0\.0\.1:\d+\/mchat$/)
const db=new PrismaClient()
const password=process.env.FIXPASS
async function login(p,url,email){
 await p.goto(url)
 await p.locator('input[type=email]').fill(email)
 await p.locator('input[type=password]').fill(password)
 await p.locator('form button[type=submit]').click()
}
async function mchat(p){
 const u='http://127.0.0.1:3197',email='qa@example.com'
 const req=p.request
 async function call(path,data,code=200){
  const res=await req.fetch(u+'/api/'+path,{method:data?'POST':'GET',data})
  console.log(path,res.status());assert.equal(res.status(),code)
  return res.json()
 }
 assert.equal((await req.get(u+'/logo.png',{maxRedirects:0})).status(),200)
 await call('auth/register',{name:'Fixture',email,password},201)
 await login(p,u+'/login',email)
 await p.waitForURL('**/chat')
 assert.equal((await call('user/quota')).plan,'free')
 await call('taxflow',null,403)
 assert.equal(await db.taxFlowConnection.count(),0)
 if(!process.env.STRIPE_SECRET_KEY) await call('stripe/checkout',{kind:'plan',months:1,plan:'pro'},503)
 const ids=[]
 for(const name of ['Bank A','Bank B']) ids.push((await call('accounts',{name,type:'bank'},201)).id)
 await call('accounts',{name:'Bank C',type:'cash'},403)
 const date=new Date().toISOString().slice(0,10)
 for(const type of ['income','expense'])await call('transactions',{type,amount:100,transactionDate:date},201)
 await call('transactions',{type:'transfer',amount:3000,transactionDate:date},400)
 assert.equal((await call('transactions')).pagination.total,2)
 await db.user.update({where:{email},data:{plan:'pro',ocrCredits:12}})
 await p.context().clearCookies()
 await login(p,u+'/login',email)
 await p.waitForURL('**/chat')
 const quota=await call('user/quota')
 assert.equal(quota.plan,'pro');assert.equal(quota.ocrCredits,12)
 await p.goto(u+'/settings')
 await p.getByRole('link',{name:'เอกสารและภาษี'}).click()
 const connect = p.getByRole('button',{name:'เชื่อมพื้นที่ภาษี',exact:true})
 const linked = p.getByText('เชื่อมต่อ TaxFlow แล้ว')
 await connect.waitFor()
 assert.equal((await req.post(u+'/api/taxflow')).status(),403)
 await connect.click()
 await linked.waitFor()
 const first = await db.taxFlowConnection.findFirstOrThrow()
 assert.ok(first.connectedAt && first.workspaceId && first.taxflowUserId)
 await p.reload()
 await linked.waitFor()
 assert.deepEqual(await call('taxflow'),{connected:true,documents:0,pending:0,held:0,syncing:false,review:0,excluded:0})
 await p.getByRole('button',{name:'ยกเลิกการเชื่อมต่อ'}).click()
 await p.getByRole('button',{name:'ยืนยันยกเลิก'}).click()
 await connect.waitFor()
 assert.deepEqual(await call('taxflow'),{connected:false})
 await connect.click()
 await linked.waitFor()
 assert.equal((await db.taxFlowConnection.findFirstOrThrow()).workspaceId,first.workspaceId)
 assert.equal(await db.taxFlowConnection.count(),1)
 await db.user.update({where:{email},data:{plan:'free'}})
 await call('taxflow',null,403)
 await db.user.update({where:{email},data:{plan:'pro'}})
 console.log('PASS TF1 opt-in, reload, disconnect, reconnect, plan enforcement')
 await p.getByRole('button',{name:'เปิดซิงก์รายการใหม่'}).click()
 await p.getByRole('button',{name:'พักการซิงก์'}).waitFor()
 assert.equal(await db.taxSyncOutbox.count(),0)
 await p.goto(u+'/chat')
 await p.locator('textarea').fill('โอนจากบัญชีร้านไปบัญชีสวน 3000')
 await p.locator('textarea').press('Enter')
 await p.getByRole('button',{name:'ยืนยัน',exact:true}).click()
 await p.locator('select').nth(0).selectOption(ids[0])
 await p.locator('select').nth(1).selectOption(ids[1])
 await p.getByRole('button',{name:'บันทึกการโอน'}).click()
 await p.getByText('บันทึกรายการแล้ว').first().waitFor()
 await p.goto(u+'/transfers');await p.reload()
 await p.getByText(/Bank A/).first().waitFor()
 const rows=await call('transfers')
 assert.equal(rows.length,1);assert.equal(Number(rows[0].amount),3000);assert.equal(await db.transfer.count(),1)
 assert.equal((await call('transactions')).pagination.total,3)
 console.log('PASS MChat')
 const sync = async (action) => {
  const r=await req.post(u+'/api/taxflow',{headers:{Origin:u,'X-MChat-Action':action}})
  assert.equal(r.status(),200)
 }
 const waitSent=async(id,revision)=>{
  for(let i=0;i<50;i++){
   const row=await db.taxSyncOutbox.findUnique({where:{sourceId:id}})
   if(row && row.revision===revision && !row.pending)return
   await new Promise(resolve=>setTimeout(resolve,150))
  }
  const stuck=await db.taxSyncOutbox.findUnique({where:{sourceId:id}})
  console.log('queue diagnostics',stuck?.revision,stuck?.pending,stuck?.attempts,stuck?.availableAt,new Date())
  throw new Error('queue did not drain: '+revision)
 }
 await waitSent(rows[0].transactionId,1)
 const inc=await call('transactions',{type:'income',amount:9700,transactionDate:date},201)
 await waitSent(inc.id,1)
 const expense=await call('transactions',{type:'expense',amount:105,transactionDate:date},201)
 await waitSent(expense.id,1)
 const state1=await call('taxflow')
 assert.equal(state1.review,2)
 assert.equal(state1.excluded,1)
 await sync('pause')
 const changed=await req.put(u+'/api/transactions/'+inc.id,{data:{amount:9700.50}})
 assert.equal(changed.status(),200)
 assert.equal((await req.delete(u+'/api/transactions/'+expense.id)).status(),200)
 await sync('retry')
 assert.equal((await call('taxflow')).pending,2)
 await sync('enable')
 await waitSent(inc.id,2)
 await waitSent(expense.id,2)
 assert.equal((await call('taxflow')).review,1)
 await db.taxSyncOutbox.update({where:{sourceId:inc.id},data:{pending:true,attempts:6}})
 assert.equal((await call('taxflow')).held,1)
 await req.get(u+'/api/cron/tax-sync',{headers:{Authorization:'Bearer '+process.env.CRON_SECRET}})
 assert.equal((await call('taxflow')).held,1)
 await sync('retry')
 await waitSent(inc.id,2)
 assert.equal((await call('taxflow')).held,0)
 const sendRevision=async(extra)=>{
  const data=JSON.stringify({issuer:'mchat',audience:'taxflow.entry.v1',issued:Math.floor(Date.now()/1000),
    subject:first.id,workspace:first.workspaceId,sourceId:expense.id,revision:2,date,
    type:'expense',amount:'105.00',status:'deleted',amountBasis:'unknown',currency:'THB',...extra})
  const signature=require('node:crypto').createHmac('sha256',process.env.TAXFLOW_SHARED_SECRET).update(data).digest('hex')
  return req.post('http://127.0.0.1:9900/api/v1/mchat/entry',{data,headers:{'Content-Type':'application/json','X-MChat-Signature':signature}})
 }
 assert.equal((await (await sendRevision({})).json()).result,'duplicate')
 assert.equal((await (await sendRevision({revision:1,status:'confirmed'})).json()).result,'stale')
 assert.equal((await sendRevision({amount:'200.00'})).status(),409)
 assert.equal((await sendRevision({workspace:require('node:crypto').randomUUID()})).status(),403)
 assert.equal((await req.get(u+'/api/cron/tax-sync')).status(),401)
 assert.equal((await req.get(u+'/api/cron/tax-sync',{headers:{Authorization:'Bearer '+process.env.CRON_SECRET}})).status(),200)
 console.log('PASS TF1.3 auto send, edit/delete, pause, replay, conflict, stale and cron')
 // TF2.1 in Chrome: the page's CSP must allow the direct upload and the 60 s link must open.
 const blocked=[]
 p.on('console',m=>{if(/Content Security Policy|CORS/i.test(m.text()))blocked.push(m.text())})
 await p.goto(u+'/tax')
 await p.getByRole('heading',{name:'เอกสารหลักฐาน'}).waitFor()
 await p.getByText('ยังไม่มีเอกสาร',{exact:true}).waitFor()
 const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),require('node:crypto').randomBytes(64)])
 await p.locator('input[type=file]').setInputFiles({name:'สลิปทดสอบ.png',mimeType:'image/png',buffer:png})
 await p.getByText('อัปโหลดแล้ว',{exact:true}).waitFor()
 await p.getByText(/สลิปทดสอบ\.png/).waitFor()
 const [tab]=await Promise.all([p.context().waitForEvent('page'),p.getByRole('button',{name:'เปิดดู'}).click()])
 const shown=await tab.waitForResponse(r=>r.url().startsWith('http://127.0.0.1:9900/api/v1/mchat/documents/'))
 assert.equal(shown.status(),200);assert.ok(Buffer.from(await shown.body()).equals(png))
 await tab.close()
 assert.deepEqual(blocked,[])
 console.log('PASS TF2.1 Chrome upload through CSP and open 60 s link')
 // TF2.2 in Chrome: OCR through the fake provider, then confirm one value.
 await p.getByRole('button',{name:/อ่านด้วย OCR/}).click()
 await p.getByText('อ่านแล้ว ตรวจและยืนยันค่าด้านล่างก่อนนำไปใช้').waitFor()
 const gross=p.getByLabel('ยอดก่อนหักภาษี')
 assert.equal(await gross.inputValue(),'10000.00')
 await gross.fill('10,000.00')
 await gross.locator('xpath=ancestor::form').getByRole('button',{name:'ยืนยัน',exact:true}).click()
 await gross.locator('xpath=ancestor::form').getByRole('button',{name:'ยืนยันแล้ว'}).waitFor()
 assert.equal(await gross.inputValue(),'10000.00')
 assert.equal((await db.taxOcrJob.findMany()).length,1)
 assert.deepEqual(blocked,[])
 console.log('PASS TF2.2 Chrome OCR, review shows 10000.00, one value confirmed')
 await p.getByRole('heading',{name:'จับคู่หลักฐานกับรายการ'}).waitFor()
 await p.getByText(/9,700\.50/).first().waitFor()
 console.log('PASS TF2.3 Chrome evidence section lists the synced 9,700.50 income')
 await p.getByRole('heading',{name:'ปิดเดือน'}).waitFor()
 await p.getByText('ยังไม่เคยปิดเดือน').waitFor()
 console.log('PASS TF2.4 Chrome month close section')
 await p.getByRole('heading',{name:'ภาษีรายปี (ประมาณการ)'}).waitFor()
 // The page opens on the current year, where today's income is. Only 2569 has a (draft) rule file;
 // any other year must say unsupported instead of borrowing those rules.
 const taxYear=p.getByLabel('ปีภาษี',{exact:true})
 const openedBE=Number(await taxYear.inputValue())+543
 if(openedBE===2569) await p.getByText(/กฎปี 2569 ยังรอผู้เชี่ยวชาญภาษีตรวจ/).waitFor()
 else await p.getByText(`ยังไม่รองรับปีภาษี ${openedBE} ระบบไม่ใช้กฎปีอื่นแทน`).waitFor()
 await p.getByText(/ยังไม่เลือกมาตรา 1 รายการ/).waitFor()
 assert.equal(await p.getByText('ประมาณการชำระเพิ่ม').count(),0)
 await taxYear.selectOption('2026')
 await p.getByText(/กฎปี 2569 ยังรอผู้เชี่ยวชาญภาษีตรวจ/).waitFor()
 assert.equal(await p.getByText('ประมาณการชำระเพิ่ม').count(),0)
 console.log('PASS TF3 Chrome annual section: draft rules locked, missing section listed, no figure')
 const second=await p.context().browser().newPage({serviceWorkers:'block'})
 try{
  const other='other@example.com'
  await call('auth/register',{name:'Other',email:other,password},201)
  await db.user.update({where:{email:other},data:{plan:'pro'}})
  second.setDefaultTimeout(9000)
  await login(second,u+'/login',other)
  await second.waitForURL('**/chat')
  await second.goto(u+'/tax')
  await second.getByRole('button',{name:'เชื่อมพื้นที่ภาษี',exact:true}).click()
  await second.getByText('เชื่อมต่อ TaxFlow แล้ว').waitFor()
  const links=await db.taxFlowConnection.findMany()
  assert.equal(new Set(links.map(x=>x.workspaceId)).size,2)
  assert.equal(new Set(links.map(x=>x.taxflowUserId)).size,2)
  const state=await (await second.request.get(u+'/api/taxflow')).json()
  assert.equal(state.review,0)
  assert.equal(state.excluded,0)
  console.log('PASS TF1 separate accounts')
 }finally{await second.context().close()}
 if(process.env.STRIPE_SECRET_KEY){
  assert.ok(process.env.STRIPE_SECRET_KEY.startsWith('sk_test_'))
  const stripe=new (require('stripe'))(process.env.STRIPE_SECRET_KEY,{maxNetworkRetries:0,timeout:15000})
  const user=await db.user.findUnique({where:{email}})
  const fixture=await db.payment.create({data:{userId:user.id,credits:100,months:0,amount:29,status:'pending',method:'stripe',stripeSessionId:'cs_test_fixture'}})
  const event=JSON.stringify({id:'evt_fixture',object:'event',type:'checkout.session.completed',livemode:false,data:{object:{id:fixture.stripeSessionId,mode:'payment',payment_status:'paid',metadata:{paymentId:fixture.id}}}})
  const sign=stripe.webhooks.generateTestHeaderString({payload:event,secret:process.env.STRIPE_WEBHOOK_SECRET})
  for(const sig of ['invalid',sign,sign]){
   const r=await req.post(u+'/api/webhooks/stripe',{headers:{'stripe-signature':sig,'content-type':'application/json'},data:event})
   assert.equal(r.status(),sig==='invalid'?401:200)
  }
  assert.equal((await call('user/quota')).ocrCredits,112)
  console.log('PASS simulated webhook signature + replay')
  if(!process.env.CHECKOUT_TEST)return
  const response=await req.post(u+'/api/stripe/checkout',{data:{kind:'credits',credits:100}})
  if(response.status()===503){
   assert.equal((await response.json()).error,'ไม่สามารถเริ่มชำระเงินได้ กรุณาลองใหม่ภายหลัง')
   assert.equal(await db.payment.count({where:{status:'failed',credits:100}}),1)
   console.log('PASS unavailable Checkout handling; BLOCKED Stripe Checkout')
   process.exitCode=2
   return
  }
  assert.equal(response.status(),200)
  const checkout=await response.json()
  assert.equal(new URL(checkout.url).hostname,'checkout.stripe.com')
  const pay=await db.payment.findFirst({where:{credits:100,status:'pending'}})
  assert.ok(pay.stripeSessionId.startsWith('cs_test_'))
  const session=await stripe.checkout.sessions.retrieve(pay.stripeSessionId)
  assert.equal(session.livemode,false)
  try{
   assert.equal(session.amount_total,Number(pay.amount)*100)
   console.log('PASS Stripe test Checkout creation')
  }finally{
   await stripe.checkout.sessions.expire(session.id)
   console.log('Expired test checkout')
  }
 }
}
async function tax(p){
 const u='http://127.0.0.1:9901'
 await login(p,u+'/start','alpha@example.com')
 await p.waitForURL('**/dashboard')
 await p.goto(u+'/tax')
 // The 2569 rules are an unsigned draft: the page stays locked, with no way to calculate.
 await p.getByRole('heading',{name:'ยังไม่เปิดให้คำนวณภาษีปี 2569'}).waitFor()
 await p.getByText(/ยังรอผู้เชี่ยวชาญตรวจและลงนาม/).waitFor()
 assert.equal(await p.getByRole('button',{name:/คำนวณประมาณการภาษี/}).count(),0)
 console.log('PASS TaxFlow browser: tax page locked until the rules are signed')
}
;(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true})
 try{
 for(const test of [mchat,tax]){
 const p=await b.newPage({serviceWorkers:'block'})
 await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
 p.setDefaultTimeout(7000)
 p.on('pageerror',e=>{process.exitCode=1;console.log('pageerror',e.message.slice(0,130))})
 p.on('response',r=>{if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname)})
 try{await test(p)}catch(e){process.exitCode=1;console.log(e.message.replace(/(?:sk|cs)_test_\S+/g,'REDACTED').slice(0,260),p.url(),(await p.locator('body').innerText()).slice(-280))}
 await p.close()
 }
 }finally{await b.close();await db.$disconnect()}
})()
