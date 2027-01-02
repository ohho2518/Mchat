import os,sys,subprocess as sp, tempfile, secrets, socket,time,shutil,asyncio,asyncpg,httpx,traceback
from pathlib import Path
v=Path(sys.prefix)
c=v/'mchat-check'
w=v/'tfweb'
bin=v/'node_modules/@embedded-postgres/windows-x64/native/bin'
node=shutil.which('node')
env={k:val for k,val in os.environ.items() if k.upper() in ('SYSTEMROOT','TEMP','TMP','USERPROFILE','PATH','LOCALAPPDATA','APPDATA','COMSPEC','WINDIR','PATHEXT','PROGRAMFILES','PROGRAMDATA','HOMEDRIVE','HOMEPATH')}
env.update(NEXT_TELEMETRY_DISABLED='1',NEXTAUTH_URL='http://127.0.0.1:3197',NEXTAUTH_SECRET=secrets.token_hex(32),SECRET_KEY=secrets.token_hex(32),ENVIRONMENT='development',DEBUG='false',FIXPASS=secrets.token_hex(11))
assert not list(c.glob('.env*')) and not list(w.glob('.env*'))
def log(*a): print(*a,flush=True)
def wait(url,p):
 for i in range(90):
  if p.poll()!=None: raise RuntimeError(url+' exited')
  try:
   if httpx.get(url,timeout=2,trust_env=False).status_code==200:return
  except httpx.HTTPError:pass
  time.sleep(.3)
 raise RuntimeError(url+' unavailable')
async def sql(db,query):
 con=await asyncpg.connect(base+db,ssl=False)
 try: return await con.execute(query)
 finally:await con.close()
def api():
 clients=[]
 for u in ('alpha','beta'):
  a=httpx.Client(base_url='http://127.0.0.1:9900/api/v1/',trust_env=False)
  r=a.post('auth/register',json=dict(email=u+'@example.com',password=env['FIXPASS'],display_name=u))
  log('Tax register',r.status_code)
  assert r.status_code==201
  a.headers['Authorization']='Bearer '+r.json()['access_token']
  ws=a.get('auth/workspaces').json()[0]['id']
  clients.append((a,'workspaces/'+ws))
 (a,x),(b,y)=clients
 assert b.get(x+'/documents').status_code==403
 ticket=a.post(x+'/documents/upload-tickets').raise_for_status().json()
 r=a.post('http://127.0.0.1:9900'+ticket['upload_url'],files={'file':('fixture.pdf',b'%PDF-1.4\n%%EOF','application/pdf')})
 log('upload',r.status_code)
 doc=r.raise_for_status().json()['id']
 # TF2.1: legacy upload path accepts UUID ids only, so a path cannot leave storage.
 assert a.post(x+'/documents/..%5C..%5Cescape/complete',files={'file':('x.pdf',b'%PDF-1.4','application/pdf')}).status_code in (404,422)
 path='/documents/'+doc+'/extractions'
 run=a.get(x+path).raise_for_status().json()[0]
 assert run['status']=='pending' and b.get(y+path).status_code==404
 import uuid
 rid=str(uuid.UUID(run['run_id']))
 asyncio.run(sql('tax',f"INSERT INTO extraction_fields(id,run_id,field_name,raw_value,review_state) VALUES ('fixture','{rid}','amount','9700','pending')"))
 confirm=path+'/'+rid+'/fields/fixture/confirm'
 assert b.post(y+confirm,json={'corrected_value':'999'}).status_code==404
 a.post(x+confirm,json={'corrected_value':'9700'}).raise_for_status()
 assert a.get(x+path).json()[0]['fields'][0]['corrected_value']=='9700'
 log('PASS JWT, document and field ownership')
 a.put(x+'/tax/profile',json={'tax_year':2026,'num_dependents':2}).raise_for_status()
 assert a.get(x+'/tax/profile?tax_year=2569').json()['num_dependents']==2
 results=[a.post(x+'/tax/calculate',json={'tax_year':i}).raise_for_status().json() for i in (2026,2569)]
 assert results[0]['inputs_hash']==results[1]['inputs_hash']
 # Unsigned 2569 rules: the endpoint answers, but never with a figure.
 assert all(r['rules']['status']=='awaiting_review' and not r['rules']['unlocked'] and r['calculation'] is None for r in results)
 log('PASS tax profile and year')
with tempfile.TemporaryDirectory() as folder:
 root=Path(folder)
 for port in [9900,9901,3197,9911]:
  with socket.socket() as sock:sock.bind(('127.0.0.1',port))
 with socket.socket() as sock:
  sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
 pw=secrets.token_hex(24);(root/'pass').write_text(pw+'\n')
 base=f'postgresql://fixture:{pw}@127.0.0.1:{port}/'
 sp.run([bin/'initdb.exe','-U','fixture','-A','scram-sha-256','--pwfile',root/'pass','-D',root/'db','-E','UTF8','--no-locale'],check=True,stdout=sp.DEVNULL)
 ctl=[bin/'pg_ctl.exe','-D',root/'db','-w']
 sp.run(ctl+['-l',root/'pglog','-o',f'-h 127.0.0.1 -p {port}','start'],check=True)
 children=[]
 def start(cmd,cwd,name,**extra):
  with open(v/(name+'.log'),'w',encoding='utf8') as out:
   p=sp.Popen(cmd,cwd=cwd,env={**env,**extra},stdout=out,stderr=out)
  children.append(p);return p
 fail=False
 try:
  for db in ('tax','mchat'):asyncio.run(sql('postgres','CREATE DATABASE '+db))
  asyncio.run(sql('postgres','CREATE DATABASE rehearsal'))
  asyncio.run(sql('rehearsal',"CREATE TABLE tax_profiles (filing_status varchar(40)); INSERT INTO tax_profiles VALUES ('fixture')"))
  asyncio.run(sql('postgres','CREATE DATABASE baseline TEMPLATE rehearsal'))
  asyncio.run(sql('rehearsal',(v/'tf0_profile.sql').read_text(encoding='utf8')))
  asyncio.run(sql('rehearsal',"UPDATE tax_profiles SET profile_json='{}'"))
  asyncio.run(sql('postgres','CREATE DATABASE restored TEMPLATE baseline'))
  asyncio.run(sql('restored',"""DO $check$ BEGIN IF NOT EXISTS (SELECT 1 FROM tax_profiles WHERE filing_status='fixture') OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tax_profiles' AND column_name='profile_json') THEN RAISE EXCEPTION 'restore failed'; END IF; END $check$;"""))
  log('PASS PostgreSQL migration + full database copy restore')
  # Exercise the additive SQL on a separate database with a pre-existing user.
  asyncio.run(sql('postgres','CREATE DATABASE link_check'))
  asyncio.run(sql('link_check', '''CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
      INSERT INTO "User" VALUES ('existing');'''))
  asyncio.run(sql('postgres','CREATE DATABASE link_backup TEMPLATE link_check'))
  migration = c/'prisma/migrations/20261217000100_taxflow_connection/migration.sql'
  asyncio.run(sql('link_check',migration.read_text(encoding='utf8')))
  asyncio.run(sql('link_check', '''DO $check$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM "User" WHERE id='existing')
       OR NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='TaxFlowConnection' AND relrowsecurity)
    THEN RAISE EXCEPTION 'link migration failed'; END IF; END $check$;'''))
  log('PASS TF1 SQL migration, existing user and RLS flag')
  shutil.copytree(v/'tfapp',root/'app')
  bridge = dict(TAXFLOW_ENABLED='true', TAXFLOW_SYNC_ENABLED='true', TAXFLOW_ANNUAL_ENABLED='true', TAXFLOW_SHARED_SECRET=secrets.token_hex(32))
  from annual_check import test_rules, verify_annual
  test_rules(root/'app', root/'test-rules.json')   # TF3: test-only rules, never production
  # Own process, clean environment and cwd: TaxFlow settings must not read the runner's env.
  sp.run([sys.executable,str(v/'annual_check.py'),str(root)],cwd=root,env={**env,'PYTHONPATH':str(v)},check=True)
  def run_tax():
   return start([sys.executable,'-m','uvicorn','app.main:app','--host','127.0.0.1','--port','9900'],root,'tax',**bridge,DATABASE_URL=(base+'tax').replace('postgresql:','postgresql+asyncpg:'),
                TAXFLOW_DOCUMENTS_ENABLED='true',STORAGE_LOCAL_PATH=str(root/'files'),TAXFLOW_TEST_RULES_PATH=str(root/'test-rules.json'),
                ALLOWED_ORIGINS='["http://127.0.0.1:9901","http://127.0.0.1:3197"]')
  tf=run_tax()
  web=start([node,'node_modules/vite/bin/vite.js','--strictPort'],w,'web')
  mc=dict(DATABASE_URL=base+'mchat',DIRECT_URL=base+'mchat')
  sp.run([node,'node_modules/prisma/build/index.js','db','push','--skip-generate'],env={**env,**mc},cwd=c,check=True)
  trigger = c/'prisma/migrations/20261217000300_taxflow_trigger/migration.sql'
  outbox = c/'prisma/migrations/20261217000200_taxflow_outbox/migration.sql'
  asyncio.run(sql('link_check','''CREATE TABLE "Transaction" (id text primary key, "userId" text, "transactionDate" date, type text, amount numeric, status text);
      CREATE TABLE workspaces (id varchar(36) PRIMARY KEY);'''))
  asyncio.run(sql('link_check',outbox.read_text(encoding='utf8')))
  lease = c/'prisma/migrations/20261217000400_taxflow_lease/migration.sql'
  asyncio.run(sql('link_check',lease.read_text(encoding='utf8')))
  asyncio.run(sql('link_check',trigger.read_text(encoding='utf8')))
  asyncio.run(sql('link_check',(v/'tf1_sources.sql').read_text(encoding='utf8')))
  # TF2.3 additive SQL on top of tf1_sources, against a minimal documents table.
  asyncio.run(sql('link_check','''CREATE TABLE documents (id varchar(36) PRIMARY KEY);
      INSERT INTO workspaces VALUES ('w'); INSERT INTO documents VALUES ('d');
      INSERT INTO mchat_sources VALUES ('w','s',1,DATE '2026-12-17','income',9700,'review');'''))
  asyncio.run(sql('link_check',(v/'tf2_evidence.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''DO $check$ BEGIN
    IF (SELECT basis FROM mchat_sources WHERE source_id='s') <> 'unknown' THEN RAISE EXCEPTION 'basis default'; END IF;
    INSERT INTO mchat_source_evidence (workspace_id,document_id,source_id) VALUES ('w','d','s');
    BEGIN INSERT INTO mchat_source_evidence (workspace_id,document_id,source_id) VALUES ('w','d','s');
      RAISE EXCEPTION 'duplicate evidence accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
    END $check$;'''))
  log('PASS TF2.3 SQL: existing source kept, basis default, one source per document')
  asyncio.run(sql('link_check',(v/'tf2_month_close.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''DO $check$ BEGIN
    INSERT INTO mchat_month_closes (workspace_id,year,month,version,rules_version,snapshot_json,snapshot_hash,closed_by)
      VALUES ('w',2026,11,1,'r','{}','h','u');
    BEGIN INSERT INTO mchat_month_closes (workspace_id,year,month,version,rules_version,snapshot_json,snapshot_hash,closed_by)
      VALUES ('w',2026,11,1,'r','{}','h','u'); RAISE EXCEPTION 'duplicate version accepted';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN INSERT INTO mchat_month_closes (workspace_id,year,month,version,rules_version,snapshot_json,snapshot_hash,closed_by)
      VALUES ('w',2026,13,1,'r','{}','h','u'); RAISE EXCEPTION 'month 13 accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    END $check$;'''))
  log('PASS TF2.4 SQL: one row per version, month range checked')
  asyncio.run(sql('link_check',(v/'tf3_annual.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''DO $check$ BEGIN
    UPDATE mchat_sources SET basis='declared', income_section='40_2' WHERE source_id='s';
    BEGIN UPDATE mchat_sources SET income_section='40_9' WHERE source_id='s'; RAISE EXCEPTION 'section 40_9 accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE mchat_sources SET basis='guess' WHERE source_id='s'; RAISE EXCEPTION 'basis guess accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    END $check$;'''))
  log('PASS TF3 SQL: section and declared basis checked on the existing source')
  # TF4: OCR job table (TF2.2) then pilot table + token columns, over an existing job row.
  asyncio.run(sql('link_check',(c/'prisma/migrations/20261217000500_tax_ocr_job/migration.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''INSERT INTO "TaxOcrJob" (id,"userId","documentId",month,"updatedAt") VALUES ('old','existing','d1','2026-12',now())'''))
  asyncio.run(sql('link_check',(c/'prisma/migrations/20261217000600_tf4_pilot/migration.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''INSERT INTO "TaxPilot" ("userId","addedBy") VALUES ('existing','admin');
    DO $check$ BEGIN
    IF (SELECT "inputTokens"+"outputTokens" FROM "TaxOcrJob" WHERE id='old') <> 0
       OR NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='TaxPilot' AND relrowsecurity)
       OR (SELECT "removedAt" FROM "TaxPilot" WHERE "userId"='existing') IS NOT NULL
    THEN RAISE EXCEPTION 'TF4 migration failed'; END IF;
    BEGIN INSERT INTO "TaxPilot" ("userId","addedBy") VALUES ('ghost','admin'); RAISE EXCEPTION 'pilot without user accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    END $check$;'''))
  log('PASS TF4 SQL: existing OCR job keeps zero tokens, pilot table RLS on, unknown user refused')
  # TF4 providers: model + cost columns; an old job with tokens is priced as gpt-4o-mini.
  asyncio.run(sql('link_check','''INSERT INTO "TaxOcrJob" (id,"userId","documentId",month,"updatedAt","inputTokens","outputTokens")
    VALUES ('old-billed','existing','d2','2026-12',now(),1200,80)'''))
  asyncio.run(sql('link_check',(c/'prisma/migrations/20261218000000_tf4_ocr_providers/migration.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''DO $check$ BEGIN
    IF (SELECT "costMicros" FROM "TaxOcrJob" WHERE id='old-billed') <> 228
       OR (SELECT model FROM "TaxOcrJob" WHERE id='old-billed') <> 'gpt-4o-mini'
       OR (SELECT model FROM "TaxOcrJob" WHERE id='old') IS NOT NULL
       OR (SELECT "costMicros" FROM "TaxOcrJob" WHERE id='old') <> 0
    THEN RAISE EXCEPTION 'TF4 provider migration failed'; END IF;
    END $check$;'''))
  log('PASS TF4 SQL providers: old billed job priced as gpt-4o-mini (228 micro-USD), unbilled job left empty')
  # TF4 tax OCR quota: new counter starts at 0; slip usage this month stays where it is.
  asyncio.run(sql('link_check','''CREATE TABLE "UsageQuota" (id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, month TEXT NOT NULL,
    "ocrCount" INTEGER NOT NULL DEFAULT 0, "updatedAt" TIMESTAMP(3) NOT NULL);
    INSERT INTO "UsageQuota" VALUES ('q','existing','2026-12',37,now())'''))
  asyncio.run(sql('link_check',(c/'prisma/migrations/20261218000100_tf4_tax_ocr_quota/migration.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''DO $check$ BEGIN
    IF (SELECT "ocrCount" FROM "UsageQuota" WHERE id='q') <> 37 OR (SELECT "taxOcrCount" FROM "UsageQuota" WHERE id='q') <> 0
    THEN RAISE EXCEPTION 'TF4 tax OCR quota migration failed'; END IF;
    END $check$;'''))
  log('PASS TF4 SQL tax OCR quota: separate counter starts at 0, slip count kept')
  asyncio.run(sql('link_check',(c/'prisma/migrations/20261218000200_tf4_ocr_cost_unpriced/migration.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''DO $check$ BEGIN
    IF EXISTS (SELECT 1 FROM "TaxOcrJob" WHERE "costUnpriced") OR (SELECT count(*) FROM "TaxOcrJob") < 2
    THEN RAISE EXCEPTION 'TF4 cost flag migration failed'; END IF;
    END $check$;'''))
  log('PASS TF4 SQL cost flag: existing jobs kept, none marked incomplete')
  asyncio.run(sql('link_check',(c/'prisma/migrations/20261218000300_tf4_ocr_model_tracking/migration.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''DO $check$ BEGIN
    IF EXISTS (SELECT 1 FROM "TaxOcrJob" WHERE "modelAssumed" OR cardinality("unpricedModels") <> 0)
       OR (SELECT count(*) FROM "TaxOcrJob") < 2
    THEN RAISE EXCEPTION 'TF4 model tracking migration failed'; END IF;
    END $check$;'''))
  asyncio.run(sql('link_check',(c/'prisma/migrations/20261218000400_tf4_ocr_names_cap/migration.sql').read_text(encoding='utf8')))
  asyncio.run(sql('link_check','''DO $check$ BEGIN
    IF EXISTS (SELECT 1 FROM "TaxOcrJob" WHERE "unpricedModelsTruncated") OR (SELECT count(*) FROM "TaxOcrJob") < 2
    THEN RAISE EXCEPTION 'TF4 names cap migration failed'; END IF;
    END $check$;'''))
  log('PASS TF4 SQL model tracking + names cap: existing jobs kept, no names, not assumed, not truncated')
  asyncio.run(sql('mchat',trigger.read_text(encoding='utf8')))
  mc.update(CRON_SECRET=secrets.token_hex(32))
  mc.update(STRIPE_SECRET_KEY='sk_test_fixture',STRIPE_WEBHOOK_SECRET='whsec_'+secrets.token_hex(25))
  if os.environ.get('CHECKOUT_TEST')=='1':
   assert os.environ['STRIPE_SECRET_KEY'].startswith('sk_test_')
   mc.update(STRIPE_SECRET_KEY=os.environ['STRIPE_SECRET_KEY'],CHECKOUT_TEST='1')
  mc.update(bridge, TAXFLOW_URL='http://127.0.0.1:9900', TAXFLOW_PUBLIC_URL='http://127.0.0.1:9900', TAXFLOW_DOCUMENTS_ENABLED='true')
  # TF1–TF3 checks run without the pilot limit; pilot_check (TF4) restarts with it on.
  mc.update(TAXFLOW_PILOT_ONLY='false')
  # TF2.2: OCR goes to a loopback fake, never to the real provider.
  import fake_openai
  fake_server = fake_openai.start(9911)
  mc.update(OPENAI_BASE_URL='http://127.0.0.1:9911', OPENAI_API_KEY=fake_openai.KEY)
  nextp=start([node,'node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3197'],c,'next',**mc)
  try:
   wait('http://127.0.0.1:9900/health',tf)
   with httpx.Client(trust_env=False) as client:
    assert client.post('http://127.0.0.1:9900/api/v1/mchat/workspace',json={}).status_code==401
    import hashlib, hmac, json, uuid
    expired = json.dumps(dict(issuer='mchat',audience='taxflow.workspace.v1',
                              subject=str(uuid.uuid4()),action='connect',issued=int(time.time())-120)).encode()
    digest = hmac.new(bridge['TAXFLOW_SHARED_SECRET'].encode(),expired,hashlib.sha256).hexdigest()
    assert client.post('http://127.0.0.1:9900/api/v1/mchat/workspace',content=expired,
                       headers={'X-MChat-Signature':digest}).status_code==401
    log('PASS unsigned and expired requests denied')
   api()
  except Exception:traceback.print_exc();fail=True
  wait('http://127.0.0.1:3197/api/health',nextp)
  wait('http://127.0.0.1:9901/',web)
  res=sp.run([node,'smoke.cjs'],cwd=c,env={**env,**mc},timeout=155)
  fail=fail or bool(res.returncode)
  if not fail:
   asyncio.run(sql('tax', '''DO $check$ BEGIN
     IF (SELECT count(*) FROM users WHERE email LIKE '%@mchat.invalid') <> 2
        OR (SELECT count(*) FROM workspaces WHERE display_name='MChat') <> 2
        OR (SELECT count(*) FROM mchat_sources WHERE state='review' AND cash_amount=9700.50) <> 1
        OR (SELECT count(*) FROM mchat_sources WHERE state='deleted') <> 1
        OR (SELECT count(*) FROM mchat_sources WHERE state='excluded') <> 1
        OR (SELECT count(*) FROM mchat_sources) <> 3
        OR EXISTS (SELECT 1 FROM financial_entries)
     THEN RAISE EXCEPTION 'unexpected provisioning or sync'; END IF; END $check$;'''))
   log('PASS TF1 isolated sources, cash precision, tombstone, transfer exclusion, no tax posting')
   # Stop only the disposable backend launched above. Authenticate against the test app.
   with httpx.Client(base_url=env['NEXTAUTH_URL'],trust_env=False,timeout=12) as client:
    csrf=client.get('/api/auth/csrf').raise_for_status().json()['csrfToken']
    client.post('/api/auth/callback/credentials',data=dict(csrfToken=csrf,email='qa@example.com',
                 password=env['FIXPASS'],json='true')).raise_for_status()
    tf.terminate()
    tf.wait()
    txn=client.post('/api/transactions',json=dict(type='debt',transactionDate='2026-12-17',amount=83)).raise_for_status().json()
    source=str(uuid.UUID(txn['id']))
    async def queued():
     conn=await asyncpg.connect(base+'mchat',ssl=False)
     try:
      return await conn.fetchrow('SELECT attempts,pending FROM "TaxSyncOutbox" WHERE "sourceId"=$1',source)
     finally:
      await conn.close()
    for _ in range(35):
     row=asyncio.run(queued())
     if row and row['attempts']>0:break
     time.sleep(.2)
    assert row and row['pending'] and row['attempts']>0
    tf=run_tax()
    wait('http://127.0.0.1:9900/health',tf)
    client.post('/api/taxflow',headers={'Origin':env['NEXTAUTH_URL'],'X-MChat-Action':'retry'}).raise_for_status()
    assert not asyncio.run(queued())['pending']
    assert client.get('/api/taxflow').json()['excluded']==2
    log('PASS TaxFlow offline: MChat saved, retried after restart, debt excluded')
   from queue_stress import verify_queue
   asyncio.run(verify_queue(base,env['NEXTAUTH_URL'],mc['CRON_SECRET']))
   from documents_check import verify_documents
   asyncio.run(verify_documents(base,env['NEXTAUTH_URL'],bridge['TAXFLOW_SHARED_SECRET'],env['FIXPASS'],root/'files'))
   from ocr_check import verify_ocr
   asyncio.run(verify_ocr(base,env['NEXTAUTH_URL'],env['FIXPASS']))
   from evidence_check import verify_evidence
   asyncio.run(verify_evidence(base,env['NEXTAUTH_URL'],env['FIXPASS']))
   from month_check import verify_months
   asyncio.run(verify_months(base,env['NEXTAUTH_URL'],env['FIXPASS'],bridge['TAXFLOW_SHARED_SECRET']))
   asyncio.run(verify_annual(base,env['NEXTAUTH_URL'],env['FIXPASS']))
   # TF4: restart only the disposable MChat server with other flags (pilot, switch-off).
   from pilot_check import verify_pilot
   def restart(**extra):
    global nextp
    nextp.terminate();nextp.wait()
    nextp=start([node,'node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3197'],c,'next-tf4',**{**mc,**extra})
    wait('http://127.0.0.1:3197/api/health',nextp)
   asyncio.run(verify_pilot(base,env['NEXTAUTH_URL'],env['FIXPASS'],restart))
   # TF4: OCR report snapshot + id paging + legacy name lists, straight against the staging database.
   sp.run([node,'node_modules/tsx/dist/cli.mjs','tests/tf4/ocr_stats_db.test.ts'],cwd=c,check=True,
          env={**os.environ,**mc})
   log('PASS TF4 OCR report: one snapshot, rows moved at page edges 1000/2000 neither skipped nor half-counted; legacy lists fixed')
 finally:
  for p in children:
   if p.poll()==None:p.terminate()
   p.wait()
  sp.run(ctl+['-m','fast','stop'],check=True)
 sys.exit(int(fail))
