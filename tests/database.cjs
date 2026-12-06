const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs'), assert = require('node:assert/strict');
(async()=>{
 const db = new PGlite();
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth; create table auth.users(id uuid primary key);
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 grant usage on schema auth to anon,authenticated,service_role;
 create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text); alter table storage.objects enable row level security;`);
 await db.exec(fs.readFileSync('supabase-schema.sql','utf8'));
 await db.exec(fs.readFileSync('migrations/20261205_reliable_newsroom.sql','utf8'));
 await db.exec(fs.readFileSync('migrations/20261205_reliable_newsroom.sql','utf8'));
 await db.exec(`grant usage on schema public to anon,authenticated,service_role; grant select,insert,update,delete on all tables in schema public to authenticated; grant select on all tables in schema public to anon;
 insert into public.team_roles(name,email,role) values('Editor','editor@example.invalid','Editor'),('Moderator','mod@example.invalid','Moderator');`);
 await db.exec(fs.readFileSync('migrations/20261206_live_content.sql','utf8'));
 await db.exec(fs.readFileSync('migrations/20261206_live_content.sql','utf8'));
 async function revision(){return (await db.query('select revision::int n from site_content_version')).rows[0].n;}
 async function role(email){await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({email})]);await db.exec('set role authenticated');}
 async function apply(operations){return db.query('select public.newsroom_apply_changes($1::jsonb)',[JSON.stringify(operations)]);}
 const article={id:'test-article',headline:'Test headline',author:'Test',date_label:'5 Dec 2026'};
 await role('admin@therisebd.com');
 const initialRevision=await revision();
 await apply([{table:'news_articles',method:'POST',conflict:'id',data:article}]);
 assert.ok(await revision()>initialRevision);
 const committedRevision=await revision();
 assert.equal((await db.query("select count(*)::int n from news_articles where id='test-article'")).rows[0].n,1);
 await assert.rejects(apply([{table:'news_articles',method:'DELETE',id:'test-article'},{table:'team_roles',method:'PATCH',id:'missing',data:{role:'Admin'}}]));
 assert.equal(await revision(),committedRevision,'failed transaction must not publish a new revision');
 assert.equal((await db.query("select count(*)::int n from news_articles where id='test-article'")).rows[0].n,1,'failed second operation must roll back the delete');
 await apply([{table:'news_articles',method:'DELETE',id:'test-article'},{table:'newsroom_settings',method:'POST',conflict:'key',data:{key:'recycleBin',value:[{kind:'article',item:article}]}}]);
 assert.equal((await db.query("select count(*)::int n from news_articles where id='test-article'")).rows[0].n,0);
 await apply([{table:'news_articles',method:'POST',conflict:'id',data:article}]);
 await role('mod@example.invalid');await assert.rejects(apply([{table:'news_articles',method:'DELETE',id:'test-article'}]));await assert.rejects(apply([{table:'news_articles',method:'POST',conflict:'id',data:{...article,id:'forbidden'}}]));
 await role('editor@example.invalid');await apply([{table:'news_articles',method:'PATCH',id:'test-article',data:{headline:'Edited'}}]);
 await assert.rejects(apply([{table:'ad_campaigns',method:'POST',conflict:'id',data:{id:crypto.randomUUID(),name:'Forbidden',advertiser:'x',title:'x',href:'https://example.invalid'}}]));
 await role('admin@therisebd.com');const admin=(await db.query("select id from team_roles where role='Admin'")).rows[0].id;
 await assert.rejects(apply([{table:'team_roles',method:'DELETE',id:admin}]));
 await db.exec('reset role; set role anon');
 assert.equal((await db.query('select * from newsroom_settings')).rows.length,0);
 assert.equal((await db.query("select * from site_settings where key='recycleBin'")).rows.length,0);
 await assert.rejects(apply([{table:'news_articles',method:'POST',conflict:'id',data:article}]));
 assert.ok(await revision()>0);
 await assert.rejects(db.query('update site_content_version set revision=99'));
 assert.equal((await db.query("select count(*)::int n from pg_publication_tables where pubname='supabase_realtime' and tablename='site_content_version'")).rows[0].n,1);
 console.log('PASS: public revision notifications, rollback safety, read-only access and realtime publication');
 await db.close();console.log('PASS: migration rerun, admin/editor/moderator/anonymous access, atomic rollback, delete/restore, private recycle bin, last-admin protection');
})().catch(err=>{console.error(err);process.exitCode=1});
